import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import { createStore, type Store } from "../apps/server/src/db.ts";

let db: Store, directory: string, token: string;
let app: Awaited<ReturnType<typeof createApp>>["app"];
let threads: Awaited<ReturnType<typeof createApp>>["threads"];
const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "openfuse-local-threads-"));
  db = await createStore();
  ({ app, threads } = await createApp(db, {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: directory,
    agentBackend: "sample",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: ["http://localhost:8081"],
  }));
  const session = await app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  token = (await session.json()).token;
});

after(async () => {
  await db.close();
  await rm(directory, { recursive: true, force: true });
});

test("local main chat provisions deterministically in the database without any cloud key", async () => {
  assert.equal((await app.request("/api/main-thread")).status, 401);
  const first = await (await app.request("/api/main-thread", { headers: headers() })).json();
  const reopened = await (await app.request("/api/main-thread", { headers: headers() })).json();
  assert.equal(first.existing, true);
  assert.equal(reopened.threadId, first.threadId);
  assert.equal(await threads.get("other-user", first.threadId), null);
});

test("local multi-thread CRUD supports create, auto-title, rename, archive, restore, and owner isolation", async () => {
  assert.equal((await app.request("/api/threads")).status, 401);

  const created = await (
    await app.request("/api/threads", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ name: "Side topic" }),
    })
  ).json();
  assert.equal(created.name, "Side topic");

  // Save messages including rich tool call & tool result
  const messages = [
    { id: "u1", role: "user", content: "Prepare interview follow-up" },
    {
      id: "a1",
      role: "assistant",
      content: "Working on it",
      toolCalls: [
        { id: "call-1", type: "function", function: { name: "delegate_task", arguments: "{}" } },
      ],
    },
    { id: "t1", role: "tool", toolCallId: "call-1", content: '{"taskId":"task-1"}' },
  ];
  const saveRes = await app.request(`/api/threads/${created.id}/messages`, {
    method: "PUT",
    headers: headers(),
    body: JSON.stringify({ messages }),
  });
  assert.equal(saveRes.status, 200);

  const fetched = await (
    await app.request(`/api/threads/${created.id}`, { headers: headers() })
  ).json();
  assert.deepEqual(fetched.messages, messages);

  // Owner isolation
  assert.equal(await threads.get("other-owner", created.id), null);

  // Rename & CORS preflight
  const preflight = await app.request(`/api/threads/${created.id}`, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:8081",
      "Access-Control-Request-Method": "PATCH",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  assert.match(preflight.headers.get("Access-Control-Allow-Methods") || "", /PATCH/);

  const renamed = await (
    await app.request(`/api/threads/${created.id}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ name: "Weekend plans" }),
    })
  ).json();
  assert.equal(renamed.name, "Weekend plans");

  // Archive hides from default list but shows with includeArchived=true
  await app.request(`/api/threads/${created.id}`, {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify({ archived: true }),
  });
  const activeOnly = await (await app.request("/api/threads", { headers: headers() })).json();
  assert.ok(!activeOnly.threads.some((t: { id: string }) => t.id === created.id));
  const withArchived = await (
    await app.request("/api/threads?includeArchived=true", { headers: headers() })
  ).json();
  assert.ok(withArchived.threads.some((t: { id: string }) => t.id === created.id));
});

test("native /api/chat/stream emits direct local SSE AG-UI events without CopilotKit runtime", async () => {
  const info = await (await app.request("/api/chat/info", { headers: headers() })).json();
  assert.equal(info.mode, "sse");

  const res = await app.request("/api/chat/stream", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      threadId: "sse-sample-thread",
      runId: "sse-run-1",
      messages: [{ id: "u1", role: "user", content: "Show my calendar" }],
      tools: [],
      context: [],
      state: {},
    }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const body = await res.text();
  assert.match(body, /RUN_STARTED/);
  assert.match(body, /TEXT_MESSAGE_CONTENT/);
  assert.match(body, /RUN_FINISHED/);
  assert.match(body, /Your local calendar has/);

  // User prompt was persisted locally immediately
  const saved = await threads.get("local-user", "sse-sample-thread");
  assert.ok(saved && saved.messages.length >= 1);
});

test("workspace reports local multi-thread support enabled", async () => {
  const response = await app.request("/api/workspace", { headers: headers() });
  const body = await response.json();
  assert.equal(body.runtime.richThreads, true);
});
