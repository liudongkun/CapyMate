import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { parse } from "parse5";
import { spaceDocument } from "../apps/mobile/src/space-document.ts";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore, type Store } from "../apps/server/src/db.ts";
import { spaceTools } from "../apps/server/src/spaces/tools.ts";

let db: Store;
let directory: string;
let server: Awaited<ReturnType<typeof createApp>>;
let token: string;
let config: Config;
const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "openfuse-spaces-"));
  db = await createStore({ dataDir: join(directory, "db") });
  config = {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: directory,
    agentBackend: "sample",
    intelligenceApiKey: "local-fixture-never-sent",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
  };
  server = await createApp(db, config);
  const response = await server.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  token = (await response.json()).token;
});
after(async () => {
  await server?.agent.stop();
  await db?.close();
  if (
    directory &&
    dirname(resolve(directory)) === resolve(tmpdir()) &&
    basename(directory).startsWith("openfuse-spaces-")
  )
    await rm(directory, { recursive: true, force: true });
});
async function request(path: string, body?: unknown) {
  return server.app.request(`/api/spaces${path}`, {
    headers: headers(),
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
}
const input = { title: "个人清单", description: "我的小应用", html: "<h1>我的空间</h1>" };

test("spaces use authenticated API routes and validate template names", async () => {
  assert.equal((await server.app.request("/api/spaces")).status, 401);
  assert.equal((await request("", { title: "", template: "blank" })).status, 422);
  assert.equal((await request("", { title: "x", template: "remote" })).status, 422);
});
test("templates create distinct spaces and lists return metadata without source", async () => {
  for (const template of ["blank", "daily"]) {
    const response = await request("", { title: template, template });
    assert.equal(response.status, 201);
    const space = await response.json();
    assert.equal(space.revision, 1);
    assert.match(space.html, /window.openfuseSpace/);
    assert.equal((await request(`/${space.id}`)).status, 200);
  }
  const list = await (await request("")).json();
  assert.equal(list.length, 2);
  assert.ok(list.every((item: object) => !("html" in item)));
});
test("space reads, state and writes are isolated by owner", async () => {
  const space = await server.agent.spaces.create("owner-a", input);
  assert.equal((await server.agent.spaces.list("owner-b")).length, 0);
  await assert.rejects(() => server.agent.spaces.get("owner-b", space.id), /not found/);
  await assert.rejects(
    () => server.agent.spaces.saveState("owner-b", space.id, 0, {}),
    /not found/,
  );
});
test("creation with a stable key never overwrites an existing space", async () => {
  const a = await server.agent.spaces.create("stable", input, "stable-id");
  const b = await server.agent.spaces.create(
    "stable",
    { ...input, html: "<h1>retry</h1>" },
    "stable-id",
  );
  assert.deepEqual(b, a);
});
test("concurrent code edits accept one revision and report a conflict", async () => {
  const service = server.agent.spaces;
  const space = await service.create("code-race", input);
  const results = await Promise.allSettled([
    service.update("code-race", space.id, 1, { ...input, title: "A" }),
    service.update("code-race", space.id, 1, { ...input, title: "B" }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await service.get("code-race", space.id)).revision, 2);
});
test("code edits preserve application data and app data does not change HTML revisions", async () => {
  const service = server.agent.spaces;
  const space = await service.create("data", input);
  await service.saveState("data", space.id, 0, { tasks: [{ title: "准备面试", done: false }] });
  await service.update("data", space.id, 1, { ...input, title: "新名字", html: "<h1>新样式</h1>" });
  assert.deepEqual((await service.state("data", space.id)).value.tasks, [
    { title: "准备面试", done: false },
  ]);
  await service.saveState("data", space.id, 1, { note: "保留的笔记" });
  assert.equal((await service.get("data", space.id)).revision, 2);
});
test("stale application state cannot overwrite a second window", async () => {
  const service = server.agent.spaces;
  const space = await service.create("state-race", input);
  const results = await Promise.allSettled([
    service.saveState("state-race", space.id, 0, { note: "A" }),
    service.saveState("state-race", space.id, 0, { note: "B" }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  await assert.rejects(() => service.saveState("state-race", space.id, 0, {}), /another window/);
  await assert.rejects(
    () => service.saveState("state-race", space.id, 1, { text: "x".repeat(100001) }),
    /too large/,
  );
});
test("state API validates revisions and a missing space returns 404", async () => {
  const created = await request("", { title: "API", template: "blank" });
  const space = await created.json();
  assert.equal(
    (await request(`/${space.id}/data`, { revision: 0, value: { note: "通过 API 保存" } })).status,
    200,
  );
  assert.equal((await request(`/${space.id}/data`, { revision: 0, value: {} })).status, 409);
  assert.equal((await request(`/${space.id}/data`, { revision: -1, value: {} })).status, 422);
  assert.equal((await request("/missing")).status, 404);
});
test("chat tools create, read and update the same space while respecting the task guard", async () => {
  const tools = spaceTools(server.agent.spaces, "tools", "turn-1");
  const invoke = (name: string, args: unknown) => {
    const tool = tools.find((tool) => tool.name === name);
    assert.ok(tool);
    return (tool.execute as (args: unknown) => Promise<unknown>)(args);
  };
  const created = (await invoke("create_space", input)) as { id: string; revision: number };
  const repeated = (await invoke("create_space", input)) as { id: string };
  assert.equal(created.id, repeated.id);
  const snapshot = (await invoke("read_space", { id: created.id })) as { space: typeof input };
  assert.equal(snapshot.space.html, input.html);
  await invoke("update_space", { ...input, title: "修改后", id: created.id, revision: 1 });
  assert.equal((await server.agent.spaces.get("tools", created.id)).title, "修改后");
  const guarded = spaceTools(server.agent.spaces, "blocked", "turn-1", async () => {
    throw new Error("Task cancelled");
  });
  const guardedCreate = guarded.find((tool) => tool.name === "create_space");
  assert.ok(guardedCreate);
  await assert.rejects(
    () => (guardedCreate.execute as (args: unknown) => Promise<unknown>)(input),
    /cancelled/,
  );
  assert.equal((await server.agent.spaces.list("blocked")).length, 0);
});
test("preview policy precedes generated markup and embedded state cannot break out of its script", () => {
  const document = spaceDocument(
    "<h1>Preview</h1>",
    { note: "</script><script>throw 1</script>" },
    "test-channel",
  );
  assert.ok(document.indexOf("Content-Security-Policy") < document.indexOf("<h1>"));
  assert.match(document, /connect-src 'none'/);
  assert.match(document, /form-action 'none'/);
  assert.ok(!document.includes('"note":"</script>'));
  const tree = parse(document);
  const head = tree.childNodes.find((node) => node.nodeName === "html");
  assert.ok(head);
});
test("spaces and their application data survive closing and reopening the database", async () => {
  const space = await server.agent.spaces.create("restart", input);
  await server.agent.spaces.saveState("restart", space.id, 0, { note: "重启后继续使用" });
  await server.agent.stop();
  await db.close();
  db = await createStore({ dataDir: join(directory, "db") });
  server = await createApp(db, config);
  assert.equal((await server.agent.spaces.get("restart", space.id)).html, input.html);
  assert.equal((await server.agent.spaces.state("restart", space.id)).value.note, "重启后继续使用");
});
