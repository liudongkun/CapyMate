import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import {
  attachTurnContext,
  createLoopGuard,
  wrapToolsWithGuard,
} from "../apps/server/src/engine/loop/core.ts";
import { localDateAndHour, settleScheduleRun } from "../apps/server/src/engine/loop/schedules.ts";
import {
  assertSubagentDepth,
  chatSubagentProfiles,
  formatHandoffCard,
  getSubagentRole,
  resolveSubagentProfile,
  SUBAGENT_ROLES,
  selectSubagentTools,
} from "../apps/server/src/engine/loop/subagents.ts";
import { assertToolPermission } from "../apps/server/src/governance/policy.ts";
import type { AgentTask } from "../packages/domain/src/agent.ts";
import { defineTool } from "../packages/domain/src/chat.ts";

function makeConfig(dataDir: string): Config {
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

test("Layer 1: attachTurnContext isolates volatile context, LoopGuard trips on duplicates, and tools serialize writes", async () => {
  const msgs = [{ id: "u1", role: "user" as const, content: "Hello" }];
  const withCtx = attachTurnContext(msgs, 'section="mail"');
  assert.equal(msgs[0].content, "Hello");
  assert.match(String(withCtx[0].content), /<turn_context data_only="true">/);
  assert.match(String(withCtx[0].content), /section="mail"/);

  const guard = createLoopGuard({ maxRepeat: 2, maxBlocks: 2 });
  assert.equal(guard.check("search_mail", { q: "x" }).allowed, true);
  assert.equal(guard.check("search_mail", { q: "x" }).allowed, true);
  const blocked1 = guard.check("search_mail", { q: "x" });
  assert.equal(blocked1.allowed, false);
  assert.equal(guard.canContinue(), true);
  const blocked2 = guard.check("search_mail", { q: "x" });
  assert.equal(blocked2.allowed, false);
  assert.equal(guard.canContinue(), false);
  assert.deepEqual(guard.stats(), { totalCalls: 4, blockedCalls: 2 });

  const order: string[] = [];
  const tools = wrapToolsWithGuard(
    [
      defineTool({
        name: "read_a",
        description: "r",
        parameters: z.object({}),
        execute: async () => {
          order.push("r-start");
          await new Promise((r) => setTimeout(r, 25));
          order.push("r-end");
          return "r";
        },
      }),
      defineTool({
        name: "write_a",
        description: "w",
        parameters: z.object({ n: z.number() }),
        execute: async ({ n }) => {
          order.push(`w${n}-start`);
          await new Promise((r) => setTimeout(r, 20));
          order.push(`w${n}-end`);
          return n;
        },
      }),
    ],
    createLoopGuard(),
    new Set(["read_a"]),
  );
  await Promise.all([tools[1].execute({ n: 1 }), tools[1].execute({ n: 2 }), tools[0].execute({})]);
  assert.ok(order.indexOf("w1-end") < order.indexOf("w2-start"));
});

test("Layer 2: subagent role isolation, depth<=2 limit, and stale/idempotent handoff cards", async (t) => {
  const sampleTools = [
    "set_plan",
    "read_workspace",
    "read_interviews",
    "search_web",
    "browse_web",
    "create_space",
    "prepare_email",
    "delegate_subtask",
    "save_artifact",
    "finish_task",
  ].map((name) =>
    defineTool({
      name,
      description: name,
      parameters: z.object({}),
      execute: async () => ({ ok: true }),
    }),
  );
  // Declarative registry holds all 7 grounded roles; Layer-3 roles stay hidden from chat.
  assert.deepEqual(Object.keys(SUBAGENT_ROLES).sort(), [
    "browser",
    "coordinator",
    "general",
    "proactive",
    "researcher",
    "schedule",
    "space_builder",
  ]);
  assert.deepEqual(chatSubagentProfiles().sort(), [
    "browser",
    "coordinator",
    "general",
    "researcher",
    "space_builder",
  ]);
  assert.equal(getSubagentRole("proactive").maxSteps, 8);
  assert.equal(getSubagentRole("schedule").layer, 3);
  assert.equal(resolveSubagentProfile("general", { schedule: true }), "schedule");

  const researcher = selectSubagentTools(sampleTools, "researcher").map((x) => x.name);
  assert.deepEqual(researcher, [
    "set_plan",
    "search_web",
    "browse_web",
    "save_artifact",
    "finish_task",
  ]);
  assert.equal(researcher.includes("prepare_email"), false);
  assert.equal(researcher.includes("delegate_subtask"), false);

  // Even `general` (allowedTools: null) must not receive `delegate_subtask`.
  const general = selectSubagentTools(sampleTools, "general").map((x) => x.name);
  assert.equal(general.includes("delegate_subtask"), false);
  assert.equal(general.includes("prepare_email"), true);

  // Only `coordinator` receives `delegate_subtask`, and cannot directly send mail.
  const coordinator = selectSubagentTools(sampleTools, "coordinator").map((x) => x.name);
  assert.equal(coordinator.includes("delegate_subtask"), true);
  assert.equal(coordinator.includes("prepare_email"), false);

  // Layer-3 roles stay strictly read-only.
  const proactive = selectSubagentTools(sampleTools, "proactive").map((x) => x.name);
  assert.equal(proactive.includes("prepare_email"), false);
  assert.equal(proactive.includes("delegate_subtask"), false);
  assert.equal(proactive.includes("read_workspace"), true);

  const builder = selectSubagentTools(sampleTools, "space_builder").map((x) => x.name);
  assert.deepEqual(builder, ["set_plan", "create_space", "save_artifact", "finish_task"]);

  assert.equal(assertSubagentDepth(0), 1);
  assert.equal(assertSubagentDepth(1), 2);
  assert.throws(() => assertSubagentDepth(2), /max depth 2/);

  const baseTask: AgentTask = {
    id: "abcdef12-0000-0000-0000-000000000000",
    title: "Check flights",
    prompt: "Find fares",
    kind: "agent",
    status: "succeeded",
    plan: [],
    evidence: [],
    input: { profile: "researcher" },
    state: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attempts: 1,
    result: "Found 2 options.",
    artifactIds: [],
  };
  const okCard = formatHandoffCard(baseTask);
  assert.ok(okCard?.text.includes("[已完成] 子任务回执 · researcher #abcdef12"));
  const staleCard = formatHandoffCard(baseTask, { superseded: true });
  assert.equal(staleCard?.stale, true);
  assert.ok(staleCard?.text.includes("[已过期·仅供参考]"));

  // Integration: publishOutcome appends handoff card idempotently into main chat.
  const dir = await mkdtemp(join(tmpdir(), "capymate-handoff-"));
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const server = await createApp(db, makeConfig(dir));
  const task = await server.agent.createTask("local-user", {
    title: "Research AI news",
    prompt: "Summarize updates",
    input: { profile: "researcher" },
  });
  await db.compareAndSwap(
    "local-user",
    "tasks",
    task.id,
    { status: "queued" },
    {
      status: "succeeded",
      result: "Summary ready.",
    },
  );
  await server.agent.worker.tick();
  const main = await server.threads.ensureMainThread("local-user");
  // Trigger publishOutcome directly via private method? Instead run a real schedule_reminder flow below;
  // here verify appendToMainChat idempotency using formatHandoffCard dedupeKey.
  const finished = await server.agent.getTask("local-user", task.id);
  const card = formatHandoffCard(finished);
  assert.ok(card);
  const first = await server.threads.appendToMainChat("local-user", {
    id: card.dedupeKey,
    content: card.text,
    name: "handoff",
  });
  const second = await server.threads.appendToMainChat("local-user", {
    id: card.dedupeKey,
    content: card.text,
    name: "handoff",
  });
  assert.equal(first.appended, true);
  assert.equal(second.appended, false);
  const reloaded = await server.threads.getOrCreate("local-user", main.threadId, "Main chat");
  assert.equal(
    reloaded.messages.filter((m) => m.role === "assistant" && m.name === "handoff").length,
    1,
  );
});

test("Layer 3: schedule_reminder auto-completes once/maxRuns, injects handoff, and respects IANA timezone", async (t) => {
  assert.equal(assertToolPermission("schedule_reminder", { surface: "chat" }).tier, "local_write");

  const shanghai = localDateAndHour(Date.parse("2026-12-26T00:30:00Z"), "Asia/Shanghai");
  assert.deepEqual(shanghai, { dateKey: "2026-12-26", hour: 8 });
  const ny = localDateAndHour(Date.parse("2026-12-26T00:30:00Z"), "America/New_York");
  assert.deepEqual(ny, { dateKey: "2026-12-25", hour: 19 });

  const recurringTask: AgentTask = {
    id: "sched-1",
    title: "Ping",
    prompt: "Check status",
    kind: "agent",
    status: "running",
    plan: [{ id: "0", title: "Step", status: "pending" }],
    evidence: [],
    input: {
      schedule: {
        mode: "interval",
        intervalMinutes: 10,
        maxRuns: 2,
        runsCompleted: 0,
        autoDeleteOnComplete: true,
      },
    },
    state: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attempts: 1,
    artifactIds: [],
  };
  const r1 = settleScheduleRun(recurringTask, "Checked once", 1000);
  assert.equal(r1.status, "scheduled");
  const r2 = settleScheduleRun(
    { ...recurringTask, input: r1.input as Record<string, unknown> },
    "Checked twice",
    2000,
  );
  assert.equal(r2.status, "succeeded");
  assert.equal((r2.state as { scheduleCompleted?: boolean }).scheduleCompleted, true);

  // Full end-to-end: one-shot schedule runs via TaskWorker and posts handoff into main chat.
  const dir = await mkdtemp(join(tmpdir(), "capymate-sched-"));
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const server = await createApp(db, makeConfig(dir));
  const scheduled = await server.agent.createSchedule("local-user", {
    title: "Drink water",
    prompt: "Stand up and stretch",
    delayMinutes: 1,
    autoDeleteOnComplete: true,
    runWithModel: false,
  });
  // Force due immediately.
  await db.compareAndSwap(
    "local-user",
    "tasks",
    scheduled.id,
    { status: "scheduled" },
    { nextRunAt: new Date(Date.now() - 1000).toISOString() },
  );
  await server.agent.worker.tick();
  const done = await server.agent.getTask("local-user", scheduled.id);
  assert.equal(done.status, "succeeded");
  assert.equal(done.input.profile, "schedule");
  const main = await server.threads.ensureMainThread("local-user");
  const thread = await server.threads.getOrCreate("local-user", main.threadId, "Main chat");
  assert.ok(
    thread.messages.some(
      (m) =>
        m.role === "assistant" &&
        m.name === "handoff" &&
        typeof m.content === "string" &&
        m.content.includes("Drink water"),
    ),
  );
});
