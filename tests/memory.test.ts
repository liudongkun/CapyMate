import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import { buildMemoryContext, computeTimeDecay } from "../apps/server/src/memory/context-builder.ts";
import {
  extractMemories,
  extractMemoryDeterministic,
  normalizeMemoryRecord,
  parseReminderLeadMinutes,
} from "../apps/server/src/memory/extractor.ts";
import {
  reconcileMemory,
  resolveEffectivePreference,
} from "../apps/server/src/memory/reconciler.ts";
import { MemoryService } from "../apps/server/src/memory/service.ts";
import type { AgentMemory } from "../packages/domain/src/memory.ts";
import { modelFixture } from "./helpers/model.ts";

const baseNow = Date.parse("2026-11-23T12:00:00+08:00");

function testConfig(dir: string, overrides: Partial<Config> = {}): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "sample",
    intelligenceApiKey: "test-project-key-never-sent",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
    ...overrides,
  };
}

test("deterministic parser handles Chinese, Arabic, half-hour and English reminder durations", () => {
  assert.equal(parseReminderLeadMinutes("以后所有面试都提前两小时提醒我"), 120);
  assert.equal(parseReminderLeadMinutes("默认提前一天提醒"), 1440);
  assert.equal(parseReminderLeadMinutes("提前半小时提醒我"), 30);
  assert.equal(parseReminderLeadMinutes("提前一个半小时提醒"), 90);
  assert.equal(parseReminderLeadMinutes("提前1小时30分钟提醒"), 90);
  assert.equal(parseReminderLeadMinutes("提前45分钟提醒"), 45);
  assert.equal(parseReminderLeadMinutes("Remind me 2 hours before interviews"), 120);
  assert.equal(parseReminderLeadMinutes("Alert me 30 mins prior"), 30);
});

test("deterministic extractor separates global profile defaults from entity-scoped exceptions", () => {
  const globalDefault = extractMemoryDeterministic("以后所有面试都提前一天提醒我。");
  assert.equal(globalDefault.layer, "profile");
  assert.equal(globalDefault.scope, "global");
  assert.deepEqual(globalDefault.preference, {
    key: "interview.reminder_lead_minutes",
    value: 1440,
    unit: "minutes",
  });

  const scopedException = extractMemoryDeterministic(
    "只有星河科技一面XH-2026-001这场提前两小时提醒，其他面试仍提前一天。",
  );
  assert.equal(scopedException.layer, "episodic");
  assert.equal(scopedException.scope, "entity");
  assert.equal(scopedException.preference?.value, 120);
  assert.equal(scopedException.entity?.kind, "interview");
  assert.equal(scopedException.entity?.reference, "XH-2026-001");
  assert.equal(scopedException.entity?.company, "星河科技");
  assert.equal(scopedException.entity?.round, "一面");
});

test("LLM extractor parses multi-candidate structured JSON and falls back cleanly on error", async () => {
  const extracted = await extractMemories("以后面试默认提前3小时，只有这次星河二面提前30分钟", {
    useModel: true,
    complete: async () =>
      JSON.stringify([
        {
          text: "以后面试默认提前3小时提醒",
          layer: "profile",
          scope: "global",
          importance: 0.9,
          confidence: 0.95,
          preference: { key: "interview.reminder_lead_minutes", value: 180, unit: "minutes" },
          tags: ["interview", "reminder"],
        },
        {
          text: "星河科技二面提前30分钟提醒",
          layer: "episodic",
          scope: "entity",
          importance: 0.9,
          confidence: 0.9,
          preference: { key: "interview.reminder_lead_minutes", value: 30, unit: "minutes" },
          entity: { kind: "interview", company: "星河科技", round: "二面" },
          tags: ["interview", "exception"],
        },
      ]),
  });
  assert.equal(extracted.method, "llm");
  assert.equal(extracted.candidates.length, 2);
  assert.equal(extracted.candidates[0].layer, "profile");
  assert.equal(extracted.candidates[1].layer, "episodic");
  assert.equal(extracted.candidates[1].entity?.round, "二面");

  const fallback = await extractMemories("以后所有面试都提前两小时提醒我", {
    useModel: true,
    complete: async () => {
      throw new Error("simulated model outage");
    },
  });
  assert.equal(fallback.method, "deterministic");
  assert.equal(fallback.candidates[0].preference?.value, 120);
});

test("conflict reconciliation supersedes same-scope defaults while preserving entity exceptions", () => {
  const first = reconcileMemory([], extractMemoryDeterministic("以后所有面试都提前一天提醒我"), {
    id: "m-global-24h",
    source: "You",
    now: baseNow,
  });
  assert.equal(first.action, "insert");

  // Add entity exception: must NOT supersede global default.
  const exception = reconcileMemory(
    [first.record],
    extractMemoryDeterministic("只有星河科技一面XH-2026-001这场提前两小时提醒"),
    {
      id: "m-exc-2h",
      source: "You",
      now: baseNow + 60_000,
    },
  );
  assert.equal(exception.action, "insert");
  assert.equal(exception.superseded.length, 0);

  // Update global default to 3 hours: supersedes m-global-24h, leaves m-exc-2h active!
  const updatedGlobal = reconcileMemory(
    [first.record, exception.record],
    extractMemoryDeterministic("以后所有面试都提前3小时提醒"),
    {
      id: "m-global-3h",
      source: "You",
      now: baseNow + 120_000,
    },
  );
  assert.equal(updatedGlobal.action, "supersede");
  assert.deepEqual(
    updatedGlobal.superseded.map((m) => m.id),
    ["m-global-24h"],
  );
  assert.equal(updatedGlobal.superseded[0].status, "superseded");
  assert.equal(updatedGlobal.superseded[0].supersededBy, "m-global-3h");
  assert.deepEqual(updatedGlobal.record.supersedes, ["m-global-24h"]);

  const store = [updatedGlobal.superseded[0], exception.record, updatedGlobal.record];
  const round1 = resolveEffectivePreference(
    store,
    "interview.reminder_lead_minutes",
    { kind: "interview", company: "星河科技", round: "一面", reference: "XH-2026-001" },
    baseNow + 180_000,
  );
  assert.equal(round1?.value, 120);
  assert.equal(round1?.scope, "entity");

  const round2 = resolveEffectivePreference(
    store,
    "interview.reminder_lead_minutes",
    { kind: "interview", company: "星河科技", round: "二面", reference: "XH-2026-002" },
    baseNow + 180_000,
  );
  assert.equal(round2?.value, 180);
  assert.equal(round2?.scope, "global");

  // Repeating an identical preference reinforces instead of duplicating.
  const reinforced = reconcileMemory(
    store,
    extractMemoryDeterministic("以后所有面试都提前3小时提醒"),
    { source: "You", now: baseNow + 240_000 },
  );
  assert.equal(reinforced.action, "reinforce");
  assert.equal(reinforced.record.id, "m-global-3h");
  assert.equal(reinforced.record.reinforcementCount, 2);
});

test("hybrid recall combines vector similarity, per-layer time decay, and strict token budget", () => {
  const dayMs = 86_400_000;
  // Profile decays much slower than episodic over 45 days.
  assert.ok(
    computeTimeDecay(new Date(baseNow - 45 * dayMs).toISOString(), baseNow, "profile") >
      computeTimeDecay(new Date(baseNow - 45 * dayMs).toISOString(), baseNow, "episodic") * 4,
  );

  const memories: AgentMemory[] = [
    // Superseded record must be skipped completely.
    {
      ...normalizeMemoryRecord({
        id: "old-superseded",
        text: "以后所有面试都提前一天提醒",
        source: "You",
        createdAt: new Date(baseNow - 10 * dayMs).toISOString(),
      }),
      status: "superseded",
      supersededBy: "active-profile",
    },
    // Semantically aligned via vector even with minimal lexical overlap.
    {
      ...normalizeMemoryRecord({
        id: "semantic-vec",
        text: "Keep weekday mornings free for deep focus work before 10:00",
        source: "You",
        createdAt: new Date(baseNow - 2 * dayMs).toISOString(),
      }),
      layer: "profile",
      scope: "global",
      embedding: [0.98, 0.15, 0.05],
    },
    // Distractor with orthogonal vector and old episodic timestamp.
    {
      ...normalizeMemoryRecord({
        id: "stale-noise",
        text: "Bought coffee beans at the corner roastery last month",
        source: "You",
        createdAt: new Date(baseNow - 60 * dayMs).toISOString(),
      }),
      layer: "episodic",
      scope: "session",
      embedding: [0.0, 0.0, 1.0],
    },
    // Active entity-matched exception.
    {
      ...normalizeMemoryRecord({
        id: "entity-exc",
        text: "只有星河科技一面XH-2026-001这场提前两小时提醒",
        source: "You",
        createdAt: new Date(baseNow - 5 * dayMs).toISOString(),
      }),
      embedding: [0.6, 0.7, 0.1],
    },
    // Extra noise records to force token budget truncation.
    ...Array.from({ length: 25 }, (_, i) => ({
      id: `filler-${i}`,
      text: `Background episodic observation number ${i} about miscellaneous weekend errands and shopping lists.`,
      source: "You",
      createdAt: new Date(baseNow - (i + 10) * dayMs).toISOString(),
      layer: "episodic" as const,
      scope: "session" as const,
      status: "active" as const,
      importance: 0.4,
      embedding: [0.05, 0.05, 0.99],
    })),
  ];

  const bundle = buildMemoryContext(memories, {
    query: "上午安排星河科技一面日程",
    queryEmbedding: [0.95, 0.2, 0.05],
    entity: { kind: "interview", reference: "XH-2026-001", company: "星河科技", round: "一面" },
    maxTokens: 200,
    now: baseNow,
  });

  assert.equal(bundle.trace.retrievalMode, "hybrid");
  assert.equal(bundle.trace.supersededSkipped, 1);
  assert.ok(bundle.trace.usedTokens <= 200, `usedTokens=${bundle.trace.usedTokens} exceeded 200`);
  assert.ok(
    bundle.trace.droppedCount > 0,
    "should drop lower-priority memories under tight budget",
  );
  assert.ok(
    bundle.profile.some((item) => item.memory.id === "semantic-vec"),
    "semantic vector profile memory should be recalled",
  );
  assert.ok(
    bundle.episodic.some((item) => item.memory.id === "entity-exc"),
    "entity-matched exception should be prioritized",
  );
  assert.ok(
    !bundle.promptBlock.includes("old-superseded") &&
      !bundle.profile.some((item) => item.memory.id === "old-superseded"),
  );
});

test("interview tracking applies global default, preserves entity exception on reschedule, and isolates owners", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-memory-interview-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));
  try {
    await server.agent.memory.remember(
      "alice",
      {
        text: "以后所有面试都提前一天提醒我。",
        source: "You",
      },
      { now: baseNow, useModel: false },
    );
    await server.agent.memory.remember(
      "alice",
      {
        text: "只有星河科技一面XH-2026-001这场提前两小时提醒，其他面试仍提前一天。",
        source: "You",
      },
      { now: baseNow + 1000, useModel: false },
    );

    // Bob has a different global preference and must not leak into Alice.
    await server.agent.memory.remember(
      "bob",
      {
        text: "以后所有面试都提前30分钟提醒我。",
        source: "You",
      },
      { now: baseNow, useModel: false },
    );

    const invited = await server.agent.interviews.ingest(
      "alice",
      "sample-google",
      [interviewDemoMail("invite")],
      baseNow,
    );
    const leadHours = (start?: string, at?: string) =>
      start && at ? (Date.parse(start) - Date.parse(at)) / 3600000 : null;
    assert.equal(leadHours(invited.items[0].start, invited.items[0].reminder?.at), 2);

    const rescheduled = await server.agent.interviews.ingest(
      "alice",
      "sample-google",
      [interviewDemoMail("reschedule"), interviewDemoMail("second_round")],
      baseNow + 2000,
    );
    assert.equal(leadHours(rescheduled.items[0].start, rescheduled.items[0].reminder?.at), 2);
    assert.equal(leadHours(rescheduled.items[1].start, rescheduled.items[1].reminder?.at), 24);

    // Updating Alice's global default to 3 hours updates round 2 on next sync while keeping round 1 at 2 hours.
    const override = await server.agent.memory.remember(
      "alice",
      {
        text: "以后所有面试都提前3小时提醒我。",
        source: "You",
      },
      { now: baseNow + 3000, useModel: false },
    );
    assert.deepEqual(override.actions, ["supersede"]);

    const synced = await server.agent.interviews.ingest(
      "alice",
      "sample-google",
      [],
      baseNow + 4000,
    );
    assert.equal(leadHours(synced.items[0].start, synced.items[0].reminder?.at), 2);
    assert.equal(leadHours(synced.items[1].start, synced.items[1].reminder?.at), 3);

    const bobBook = await server.agent.interviews.ingest(
      "bob",
      "sample-google",
      [interviewDemoMail("invite")],
      baseNow,
    );
    assert.equal(leadHours(bobBook.items[0].start, bobBook.items[0].reminder?.at), 0.5);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("memory API endpoints expose layered listing, context traces, and background task injection", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-memory-api-"));
  const db = await createStore();
  const { requests } = await modelFixture(t, (index) =>
    index === 0
      ? { name: "finish_task", arguments: { summary: "Reviewed memories and completed task." } }
      : undefined,
  );
  const server = await createApp(
    db,
    testConfig(dir, { agentBackend: "model", model: "openai/fixture" }),
  );
  try {
    const session = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(session.status, 200);
    const { token } = (await session.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Use MemoryService with useModel: false for deterministic seeding, then test HTTP endpoints.
    const memoryService = new MemoryService(db, testConfig(dir));
    await memoryService.remember(
      "local-user",
      { text: "以后所有面试都提前一天提醒我。", source: "You" },
      { now: baseNow, useModel: false },
    );
    await memoryService.remember(
      "local-user",
      { text: "以后所有面试都提前两小时提醒我。", source: "You" },
      { now: baseNow + 1000, useModel: false },
    );
    await memoryService.remember(
      "local-user",
      { text: "只有星河科技一面XH-2026-001这场提前30分钟提醒。", source: "You" },
      { now: baseNow + 2000, useModel: false },
    );

    const activeRes = await server.app.request("/api/agent/memories", { headers });
    assert.equal(activeRes.status, 200);
    const active = (await activeRes.json()) as AgentMemory[];
    assert.equal(active.length, 2, "superseded global default is excluded from active list");

    const allRes = await server.app.request("/api/agent/memories?includeSuperseded=true", {
      headers,
    });
    const all = (await allRes.json()) as AgentMemory[];
    assert.equal(all.length, 3);
    assert.equal(all.filter((m) => m.status === "superseded").length, 1);

    const ctxRes = await server.app.request(
      `/api/agent/memories/context?q=${encodeURIComponent("星河科技面试提醒")}&maxTokens=300`,
      { headers },
    );
    assert.equal(ctxRes.status, 200);
    const ctx = await ctxRes.json();
    assert.equal(ctx.trace.supersededSkipped, 1);
    assert.ok(ctx.trace.usedTokens <= 300);
    assert.ok(ctx.profile.length >= 1);
    assert.ok(ctx.episodic.length >= 1);

    // Background model task receives budgeted layered context, NOT the superseded 24h record.
    const task = await server.agent.createTask("local-user", {
      prompt: "整理星河科技一面XH-2026-001的面试提醒安排",
    });
    await server.agent.worker.tick();
    const done = await server.agent.getTask("local-user", task.id);
    assert.equal(done.status, "succeeded", done.error ?? done.question);
    assert.ok(requests.length >= 1);
    const systemPrompt = requests[0].body;
    assert.ok(systemPrompt.includes("memoryProfile"));
    assert.ok(systemPrompt.includes("memoryEpisodic"));
    assert.ok(systemPrompt.includes("XH-2026-001"));
    assert.ok(
      !systemPrompt.includes("提前一天提醒"),
      "superseded preference must not leak into prompt",
    );
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
