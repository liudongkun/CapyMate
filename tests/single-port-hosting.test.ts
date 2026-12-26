import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import { createAuth } from "../apps/server/src/auth.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";

function makeConfig(dataDir: string, extra: Partial<Config> = {}): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir,
    agentBackend: "sample",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: ["http://localhost:8081"],
    ...extra,
  };
}

test("WEB_DIST_DIR serves static SPA, hashed bundles, blocks traversal, and keeps /api intact", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "capymate-dist-"));
  const dataDir = join(root, "data");
  const distDir = join(root, "web");
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(root, { recursive: true, force: true });
  });

  await mkdir(join(distDir, "_expo", "static"), { recursive: true });
  await writeFile(join(root, "secret.txt"), "top-secret");
  await writeFile(join(distDir, "index.html"), "<!doctype html><html><body>CapyMate</body></html>");
  await writeFile(join(distDir, "_expo", "static", "app.js"), "console.log('ok')");

  const { app } = await createApp(db, makeConfig(dataDir, { webDistDir: distDir }));

  const home = await app.request("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type") ?? "", /text\/html/);
  assert.equal(home.headers.get("cache-control"), "no-store");
  assert.match(await home.text(), /CapyMate/);

  const asset = await app.request("/_expo/static/app.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /javascript/);
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);

  const spa = await app.request("/settings");
  assert.equal(spa.status, 200);
  assert.match(await spa.text(), /CapyMate/);

  const traversal = await app.request("/%2e%2e/secret.txt");
  assert.ok(traversal.status === 403 || traversal.status === 404);
  assert.doesNotMatch(await traversal.text(), /top-secret/);

  const nestedTraversal = await app.request("/assets/%2e%2e/%2e%2e/secret.txt");
  assert.ok(nestedTraversal.status === 403 || nestedTraversal.status === 404);
  assert.doesNotMatch(await nestedTraversal.text(), /top-secret/);

  const health = await app.request("/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const apiUnknown = await app.request("/api/does-not-exist");
  assert.equal(apiUnknown.status, 401);
});

test("SESSION_SIGNING_KEY keeps signed URLs valid across auth instances without key file", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-sign-"));
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const cfg = makeConfig(dir, { sessionSigningKey: "stable-signing-secret-for-test-123456" });
  const a1 = await createAuth(db, cfg);
  const signed = a1.sign("user:alice", "/api/files/f1/content");
  assert.equal(existsSync(join(dir, "session-signing-key")), false);

  const a2 = await createAuth(db, cfg);
  assert.equal(a2.verify(new URL(signed)), "user:alice");
});
