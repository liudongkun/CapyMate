import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import { createStore } from "../apps/server/src/db.ts";

let db: Awaited<ReturnType<typeof createStore>>;
let server: Awaited<ReturnType<typeof createApp>>;
let token: string;
const settings = {
  topics: ["model routing"],
  sources: ["github.com"],
  intervalHours: 24,
  enabled: false,
};
let failure = false;
let calls = 0;

before(async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "openfuse-feed-"));
  db = await createStore();
  server = await createApp(db, {
    mode: "sample",
    host: "127.0.0.1",
    port: 8787,
    publicUrl: "http://localhost:8787",
    dataDir,
    agentBackend: "sample",
    intelligenceApiKey: "fixture-key",
    allowedOrigins: [],
    googleRedirectUri: "http://localhost:8787/api/google/callback",
  });
  const response = await server.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  token = (await response.json()).token;
  server.agent.search.search = async (_owner, _conversation, input) => {
    calls++;
    if (failure) throw new Error("test outage");
    assert.match(input.search_queries[0], /model routing.*site:github.com/);
    return {
      provider: "parallel",
      warnings: [],
      truncated: false,
      results: [
        {
          title: "Router overview",
          url: "https://github.com/example/router?utm_source=feed",
          excerpts: ["An implementation of model routing."],
          publish_date: null,
        },
        {
          title: "Mirror name",
          url: "https://github.com/example/router#readme",
          excerpts: ["The same project."],
          publish_date: null,
        },
        {
          title: "Old release",
          url: "https://github.com/example/old",
          excerpts: ["An old release."],
          publish_date: "2020-01-01",
        },
        {
          title: "Unapproved source",
          url: "https://github.com.example.net/router",
          excerpts: ["A different source."],
          publish_date: null,
        },
      ],
    };
  };
});
after(async () => {
  await server?.agent.stop();
  await db?.close();
});

const request = (path = "", body?: unknown) =>
  server.app.request(`/api/feed${path}`, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });

test("authenticated feed refresh deduplicates and filters sources, preserves feedback, registers one action task", async () => {
  assert.equal((await server.app.request("/api/feed")).status, 401);
  assert.equal((await request("/settings", settings)).status, 200);
  const responses = await Promise.all([request("/refresh", {}), request("/refresh", {})]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [202, 202],
  );
  await server.agent.worker.tick();
  const first = await (await request()).json();
  assert.equal(calls, 1);
  assert.equal(first.lastRun.added, 1);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].url, "https://github.com/example/router");
  const id = first.items[0].id;
  const feedback = await Promise.all([
    request(`/${id}/feedback`, { field: "like", value: true }),
    request(`/${id}/feedback`, { field: "save", value: true }),
  ]);
  assert.deepEqual(
    feedback.map((r) => r.status),
    [200, 200],
  );
  await request("/refresh", {});
  await server.agent.worker.tick();
  const next = await (await request()).json();
  assert.equal(next.lastRun.added, 0);
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0].liked, true);
  assert.equal(next.items[0].saved, true);
  assert.equal((await server.agent.feed.status("another-owner")).items.length, 0);
  await assert.rejects(() => server.agent.feed.startAction("another-owner", id), /not found/);
});

test("scheduled discovery survives a provider failure and disabling stops future searches", async () => {
  failure = true;
  await request("/settings", { ...settings, enabled: true });
  await server.agent.feed.scheduleDue();
  await server.agent.worker.tick();
  const failed = await (await request()).json();
  assert.equal(failed.lastRun.outcome, "failed");
  assert.ok(Date.parse(failed.nextRunAt) > Date.now());
  assert.equal(failed.items.length, 1);
  await request("/settings", settings);
  const before = calls;
  await server.agent.feed.scheduleDue();
  await server.agent.worker.tick();
  assert.equal(calls, before);
});

test("starting the same recommendation concurrently opens one existing task", async () => {
  const { items } = await (await request()).json();
  const path = `/${items[0].id}/start`;
  const [first, second] = await Promise.all([request(path, {}), request(path, {})]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const a = await first.json();
  const b = await second.json();
  assert.equal(a.id, b.id);
  assert.equal(a.input.evidenceUrl, items[0].url);
});
