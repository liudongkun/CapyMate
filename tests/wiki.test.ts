import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { assertToolPermission } from "../apps/server/src/governance/policy.ts";
import {
  assertSafeWikiPath,
  slugifyWikiName,
  WikiService,
} from "../apps/server/src/wiki/service.ts";

function testConfig(dir: string): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "sample",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
  };
}

test("assertSafeWikiPath rejects traversal, absolute paths, backslashes, and non-markdown files", () => {
  assert.equal(assertSafeWikiPath("SCHEMA.md"), "SCHEMA.md");
  assert.equal(assertSafeWikiPath("wiki/index.md"), "wiki/index.md");
  assert.equal(assertSafeWikiPath("raw/kv-cache-note.md"), "raw/kv-cache-note.md");

  for (const bad of [
    "../secret.md",
    "wiki/../../etc/passwd.md",
    "wiki/a\\b.md",
    "C:/Windows/win.md",
    "wiki/notes.txt",
    ".env",
    "other/file.md",
    "",
  ]) {
    assert.throws(() => assertSafeWikiPath(bad), `Expected rejection for: ${bad}`);
  }
  assert.ok(slugifyWikiName("KV-Cache 优化笔记!").includes("kv-cache"));
});

test("WikiService creates Obsidian 3-layer layout, deduplicates raw sources, detects conflicts & broken links, and isolates owners", async () => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-wiki-"));
  const db = await createStore();
  try {
    const wiki = new WikiService(db, testConfig(dir));

    // Plugin defaults to disabled.
    assert.equal(await wiki.isEnabled("alice"), false);
    const enabled = await wiki.setEnabled("alice", true);
    assert.equal(enabled.enabled, true);

    const aliceRoot = wiki.rootDir("alice");
    assert.ok(existsSync(join(aliceRoot, "SCHEMA.md")));
    assert.ok(existsSync(join(aliceRoot, "wiki", "index.md")));
    assert.ok(existsSync(join(aliceRoot, "wiki", "log.md")));

    // First ingest compiles into wiki/topics/* and updates index.md + log.md.
    const first = await wiki.ingest("alice", {
      title: "KV-Cache 优化",
      content:
        "通过静态 System Prompt 和冻结时间戳，将缓存命中率提升至 77.6%。参考 [[不存在的页面]]。",
      tags: ["kv-cache", "llm"],
      useModel: false,
    });
    assert.equal(first.deduplicated, false);
    assert.equal(first.method, "deterministic");
    assert.equal(first.updatedPages.length, 1);
    assert.ok(existsSync(join(aliceRoot, ...first.rawSource.relativePath.split("/"))));

    // Re-ingesting identical content is idempotent (SHA-256 dedup).
    const dup = await wiki.ingest("alice", {
      title: "KV-Cache 优化（重复投递）",
      content:
        "通过静态 System Prompt 和冻结时间戳，将缓存命中率提升至 77.6%。参考 [[不存在的页面]]。",
      useModel: false,
    });
    assert.equal(dup.deduplicated, true);
    assert.equal(dup.method, "cached");

    // Ingesting a revising note for the same topic appends a conflict warning instead of silently erasing history.
    const revised = await wiki.ingest("alice", {
      title: "KV-Cache 优化",
      content: "最新压测显示该指标已更新为 85.5%，请确认旧记录 77.6%。",
      useModel: false,
    });
    assert.equal(revised.deduplicated, false);
    const pageDetail = await wiki.readPage("alice", first.updatedPages[0].path);
    assert.ok(pageDetail.content.includes("77.6%"));
    assert.ok(pageDetail.content.includes("[!warning] 冲突待确认"));

    // Lint catches both the broken [[不存在的页面]] link and the conflict marker.
    const lint = await wiki.lint("alice");
    assert.ok(lint.brokenLinks.some((b) => b.target === "不存在的页面"));
    assert.ok(lint.conflicts.length >= 1);

    // Search locates the compiled topic page and index.md is regenerated.
    const hits = await wiki.search("alice", "KV-Cache");
    assert.ok(hits.some((h) => h.path === first.updatedPages[0].path));
    const indexMd = await readFile(join(aliceRoot, "wiki", "index.md"), "utf8");
    assert.ok(indexMd.includes("[[KV-Cache 优化]]"));

    // Cross-owner isolation: bob cannot read alice's wiki pages or raw sources.
    assert.equal(await wiki.isEnabled("bob"), false);
    const bobOverview = await wiki.overview("bob");
    assert.equal(bobOverview.totalRaw, 0);
    assert.equal(bobOverview.totalPages, 0);

    // Manual stray orphan markdown file with no links/sources shows up in orphanPages.
    await writeFile(
      join(aliceRoot, "wiki", "topics", "stray.md"),
      "# Stray\n\norphan note\n",
      "utf8",
    );
    const lintAfter = await wiki.lint("alice");
    assert.ok(lintAfter.orphanPages.includes("wiki/topics/stray.md"));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("LLM Wiki tools register in T3 governance and HTTP API routes work end-to-end", async () => {
  assert.equal(assertToolPermission("wiki_search", { surface: "chat" }).tier, "read_only");
  assert.equal(assertToolPermission("wiki_read", { surface: "chat" }).tier, "read_only");
  assert.equal(assertToolPermission("wiki_lint", { surface: "chat" }).tier, "read_only");
  assert.equal(assertToolPermission("wiki_ingest", { surface: "chat" }).tier, "local_write");

  const dir = await mkdtemp(join(tmpdir(), "capymate-wiki-api-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));
  try {
    const sessRes = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(sessRes.status, 200);
    const { token } = (await sessRes.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const toggleRes = await server.app.request("/api/wiki/toggle", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(toggleRes.status, 200);

    const ingestRes = await server.app.request("/api/wiki/ingest", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "ReScore 论文笔记",
        content: "基于 DINOv3 的遥感变化描述方法，结合 [[GeoAgent]] 形成闭环解释。",
        tags: ["paper", "remote-sensing"],
        useModel: false,
      }),
    });
    assert.equal(ingestRes.status, 201);

    const searchRes = await server.app.request("/api/wiki/search?q=ReScore", { headers: auth });
    assert.equal(searchRes.status, 200);
    const { hits } = (await searchRes.json()) as { hits: Array<{ path: string; title: string }> };
    assert.ok(hits.some((h) => h.title.includes("ReScore")));

    const badPathRes = await server.app.request("/api/wiki/page?path=../secret.md", {
      headers: auth,
    });
    assert.equal(badPathRes.status, 400);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("multi-step wiki compile weaves bidirectional backlinks, creates stub entities, and syncs external vault", async () => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-wiki-w3-"));
  const extDir = await mkdtemp(join(tmpdir(), "capymate-ext-vault-"));
  const db = await createStore();
  const prevEnv = process.env.WIKI_EXTERNAL_VAULT_DIR;
  try {
    const wiki = new WikiService(db, testConfig(dir));
    await wiki.setEnabled("alice", true);

    // Seed Page A first.
    const pageA = await wiki.ingest("alice", {
      title: "Proactive Loop",
      content: "双触发事件驱动循环，连接邮件和日程。",
      tags: ["agent"],
      useModel: false,
    });
    const pageAPath = pageA.updatedPages[0].path;

    // Seed Page B referencing [[Proactive Loop]] AND an unresolved [[Feishu Webhook]].
    const pageB = await wiki.ingest("alice", {
      title: "Webhook 推送",
      content: "结合 [[Proactive Loop]] 实现 [[Feishu Webhook]] HMAC 签名卡片通知。",
      tags: ["agent", "webhook"],
      useModel: false,
      createStubEntities: true,
    });
    assert.ok((pageB.compileStats?.relatedPagesRead ?? 0) >= 1);
    assert.ok((pageB.compileStats?.backlinksAdded ?? 0) >= 1);
    assert.ok((pageB.compileStats?.stubsCreated ?? 0) >= 1);

    // Verify bidirectional backlink was woven back into Page A.
    const updatedA = await wiki.readPage("alice", pageAPath);
    assert.ok(updatedA.content.includes("## 反向关联"));
    assert.ok(updatedA.content.includes("[[Webhook 推送]]"));

    // Auto-created stub entity resolved broken link [[Feishu Webhook]] cleanly.
    assert.equal(
      pageB.lint.brokenLinks.some((b) => b.target === "Feishu Webhook"),
      false,
    );

    // External nvk/llm-wiki-style vault sync via env allowlist.
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(extDir, "raw"), { recursive: true });
    await mkdir(join(extDir, "wiki", "topics"), { recursive: true });
    await writeFile(
      join(extDir, "raw", "research.md"),
      "---\ntitle: Research Seed\n---\n\nImported from nvk/llm-wiki vault.\n",
      "utf8",
    );
    await writeFile(
      join(extDir, "wiki", "topics", "external-topic.md"),
      "---\ntitle: External Topic\nkind: topic\n---\n\n# External Topic\n\nCompiled outside CapyMate.\n",
      "utf8",
    );
    process.env.WIKI_EXTERNAL_VAULT_DIR = extDir;
    const syncRes = await wiki.syncExternalVault("alice");
    assert.equal(syncRes.configured, true);
    assert.equal(syncRes.importedCount, 1);
    assert.equal(syncRes.pagesSynced, 1);
    const hits = await wiki.search("alice", "External Topic");
    assert.ok(hits.some((h) => h.title === "External Topic"));
  } finally {
    if (prevEnv === undefined) delete process.env.WIKI_EXTERNAL_VAULT_DIR;
    else process.env.WIKI_EXTERNAL_VAULT_DIR = prevEnv;
    await db.close();
    await rm(dir, { recursive: true, force: true });
    await rm(extDir, { recursive: true, force: true });
  }
});
