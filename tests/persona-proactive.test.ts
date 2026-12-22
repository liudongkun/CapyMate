import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { PersonaService, selectMemoryPromptBlock } from "../apps/server/src/persona/service.ts";
import { ThreadService } from "../apps/server/src/threads.ts";

function sampleConfig(dataDir: string): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir,
    agentBackend: "sample",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: ["http://localhost:8081"],
  };
}

test("selectMemoryPromptBlock keeps 13.7k MEMORY.md intact and ranks oversized files", () => {
  const medium = `MEMORY.md\nFacts\n${"喜欢简洁直接的中文回复。".repeat(1200)}`;
  assert.ok(medium.length > 13_000 && medium.length < 20_000);
  assert.equal(selectMemoryPromptBlock(medium, "任意问题", 20_000), medium);

  const oversized = [
    "MEMORY.md\nFacts\n核心长期事实。",
    `Preferences\n${"默认偏好上午处理深度任务。".repeat(180)}`,
    `Notes\n${"普通历史流水记录。".repeat(900)}`,
    "Notes\n特别约定：新加坡 NTU 访学项目总结。",
  ].join("\n\n");
  const picked = selectMemoryPromptBlock(oversized, "新加坡 NTU 总结", 3_500);
  assert.ok(picked.includes("核心长期事实"));
  assert.ok(picked.includes("新加坡 NTU 访学项目总结"));
  assert.ok(picked.includes("omitted"));
});

test("PersonaService proposes, deduplicates, applies, and mirrors MEMORY.md updates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-persona-"));
  const db = await createStore({ dataDir: dir });
  try {
    const config = sampleConfig(dir);
    const persona = new PersonaService(db, config);
    await persona.save(
      "owner-1",
      "memory",
      "MEMORY.md\nFacts\n- 基础事实\n\nPreferences\n- 默认中文",
    );

    const p1 = await persona.proposeMemoryAppend("owner-1", {
      text: "以后早上不要安排会议",
      source: "chat_auto_draft",
      turnKey: "turn-1",
    });
    assert.ok(p1);
    assert.equal(p1.section, "Preferences");

    // Same turnKey + text deduplicates cleanly
    const dup = await persona.proposeMemoryAppend("owner-1", {
      text: "以后早上不要安排会议",
      source: "chat_auto_draft",
      turnKey: "turn-1",
    });
    assert.equal(dup?.id, p1.id);

    const applied = await persona.decideProposal("owner-1", p1.id, "apply");
    assert.equal(applied.proposal.status, "applied");
    assert.ok(applied.memory?.content.includes("- 以后早上不要安排会议"));

    const files = await persona.snapshot("owner-1");
    assert.equal(files.proposals.length, 0);
    assert.ok(files.memory.content.includes("以后早上不要安排会议"));

    const mirrored = await readFile(
      join(
        dir,
        "persona",
        (await import("node:crypto"))
          .createHash("sha256")
          .update("owner-1")
          .digest("hex")
          .slice(0, 16),
        "MEMORY.md",
      ),
      "utf8",
    );
    assert.ok(mirrored.includes("以后早上不要安排会议"));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ThreadService.appendToMainChat is idempotent and proactive daily briefing posts to main chat", async () => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-briefing-"));
  const db = await createStore({ dataDir: dir });
  try {
    const threads = new ThreadService(db);
    const first = await threads.appendToMainChat("owner-1", {
      id: "proactive-test-1",
      content: "午间简报测试",
    });
    const second = await threads.appendToMainChat("owner-1", {
      id: "proactive-test-1",
      content: "重复消息",
    });
    assert.equal(first.appended, true);
    assert.equal(second.appended, false);

    const config = sampleConfig(dir);
    const { app } = await createApp(db, config);
    const sessRes = await app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(sessRes.status, 200);
    const { token } = (await sessRes.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const mainRes = await app.request("/api/main-thread", { headers });
    const { threadId } = (await mainRes.json()) as { threadId: string };

    const briefRes = await app.request("/api/proactive/briefing/send", {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(briefRes.status, 200);
    const brief = (await briefRes.json()) as { appended: boolean; content: string };
    assert.equal(brief.appended, true);
    assert.ok(brief.content.includes("简报"));

    // Second same-day call without force is safely deduped
    const briefDup = await app.request("/api/proactive/briefing/send", {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(((await briefDup.json()) as { appended: boolean }).appended, false);

    const threadRes = await app.request(`/api/threads/${encodeURIComponent(threadId)}`, {
      headers,
    });
    const thread = (await threadRes.json()) as {
      messages: Array<{ name?: string; content: string }>;
    };
    assert.ok(thread.messages.some((m) => m.name === "proactive" && m.content.includes("简报")));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
