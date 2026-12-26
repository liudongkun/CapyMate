import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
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
  buildForkSnapshot,
  buildHandoffReviewPrompt,
  chatSubagentProfiles,
  evaluateCompletionGate,
  formatHandoffCard,
  getSubagentRole,
  resolveSubagentProfile,
  SUBAGENT_ROLES,
  selectSubagentTools,
  summarizeSiblingProgress,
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

test("Muse-style fork snapshot, runtime role gate, completion gate, steering, and main-brain handoff review", async (t) => {
  // 1. Runtime permission gate keeps tool schemas intact while blocking disallowed execution.
  let emailCalled = false;
  const guarded = wrapToolsWithGuard(
    [
      defineTool({
        name: "prepare_email",
        description: "send mail",
        parameters: z.object({}),
        execute: async () => {
          emailCalled = true;
          return { sent: true };
        },
      }),
      defineTool({
        name: "search_web",
        description: "search",
        parameters: z.object({}),
        execute: async () => ({ ok: true }),
      }),
    ],
    createLoopGuard(),
    { allowedTools: new Set(["search_web"]), roleLabel: "researcher" },
  );
  const denied = (await guarded[0].execute({})) as {
    intercepted?: boolean;
    permissionDenied?: boolean;
  };
  assert.equal(emailCalled, false);
  assert.equal(denied.intercepted, true);
  assert.equal(denied.permissionDenied, true);
  assert.deepEqual(await guarded[1].execute({}), { ok: true });

  // 2. Dynamic fork snapshot mirrors active conversation without artificial 40-msg cap.
  const chatHistory = Array.from({ length: 50 }, (_, i) => ({
    id: `m-${i}`,
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `turn ${i} short message`,
  }));
  const fullFork = buildForkSnapshot({
    threadId: "main-chat",
    messages: chatHistory,
    compactionAnchorId: "anchor-1",
  });
  assert.equal(fullFork.pointer.messageCount, 50);
  assert.equal(fullFork.pointer.truncated, false);
  assert.equal(fullFork.pointer.compacted, true);

  const trimmedFork = buildForkSnapshot({
    threadId: "main-chat",
    messages: chatHistory,
    maxTokens: 60,
  });
  assert.equal(trimmedFork.pointer.truncated, true);
  assert.ok(trimmedFork.pointer.messageCount < 50);
  assert.equal(trimmedFork.snapshot.messages.at(-1)?.content, "turn 49 short message");

  // 3. Completion Gate blocks missing evidence or unresolved items.
  assert.equal(evaluateCompletionGate({ profile: "researcher", summary: "Done." }).ok, false);
  assert.equal(
    evaluateCompletionGate({
      profile: "general",
      summary: "Done.",
      unresolved: ["Need budget confirmation"],
    }).ok,
    false,
  );
  const passed = evaluateCompletionGate({
    profile: "researcher",
    summary: "Found official docs.",
    evidence: ["https://example.com/spec"],
    doneCriteria: ["Cite official URL"],
  });
  assert.equal(passed.ok, true);

  // 4. Structured handoff card surfaces evidence & unresolved counts concisely.
  const enrichedCard = formatHandoffCard({
    id: "12345678-0000-0000-0000-000000000000",
    title: "Compare SDKs",
    prompt: "Compare",
    kind: "agent",
    status: "succeeded",
    plan: [],
    evidence: [{ id: "e1", kind: "web", title: "Spec", excerpt: "text", url: "https://ex.com" }],
    input: { profile: "researcher", brief: { doneCriteria: ["Cite official URL"] } },
    state: { report: { summary: "Done", evidence: ["https://ex.com"], unresolved: ["Price TBD"] } },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attempts: 1,
    result: "Comparison ready.",
    artifactIds: [],
  });
  assert.ok(enrichedCard?.text.includes("证据 2 条"));
  assert.ok(enrichedCard?.text.includes("未解决 1 项"));

  assert.ok(enrichedCard);
  const reviewPrompt = buildHandoffReviewPrompt({
    task: {
      id: "12345678-0000-0000-0000-000000000000",
      title: "Compare SDKs",
      prompt: "Compare",
      kind: "agent",
      status: "succeeded",
      plan: [],
      evidence: [],
      input: { profile: "researcher", brief: { doneCriteria: ["Cite official URL"] } },
      state: { report: { summary: "Done", evidence: ["https://ex.com"], unresolved: [] } },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 1,
      result: "Comparison ready.",
      artifactIds: [],
    },
    card: enrichedCard,
    recentMessages: [{ role: "user", content: "预算不要超过 3000" }],
    latestTasks: [],
  });
  assert.ok(reviewPrompt.includes("Cite official URL"));
  assert.ok(reviewPrompt.includes("预算不要超过 3000"));

  // 5. Steering (`steerTask`) resumes paused tasks with guidance & rejects running tasks.
  const dir = await mkdtemp(join(tmpdir(), "capymate-muse-loop-"));
  const db = await createStore();
  let reviewCalls = 0;
  let shouldFailReview = false;
  let lastReviewBody = "";
  const mockServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    lastReviewBody = Buffer.concat(chunks).toString("utf8");
    reviewCalls++;
    if (shouldFailReview) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "mock outage" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const payload = {
      id: "chatcmpl-review",
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model: "mock-model",
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            content: "已核对证据（https://ex.com），与你当前要求一致，调研已完成。",
          },
          finish_reason: "stop",
        },
      ],
    };
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address() as { port: number };
  const prevBase = process.env.OPENAI_BASE_URL;
  const prevKey = process.env.OPENAI_API_KEY;
  const prevCompat = process.env.OPENAI_CHAT_COMPLETIONS;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${addr.port}/v1`;
  process.env.OPENAI_API_KEY = "test-key";
  process.env.OPENAI_CHAT_COMPLETIONS = "true";

  t.after(async () => {
    process.env.OPENAI_BASE_URL = prevBase;
    process.env.OPENAI_API_KEY = prevKey;
    process.env.OPENAI_CHAT_COMPLETIONS = prevCompat;
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const server = await createApp(db, {
    ...makeConfig(dir),
    agentBackend: "model",
    model: "openai/mock-model",
  });

  const steerTarget = await server.agent.createTask("local-user", {
    title: "Deploy app",
    prompt: "Deploy to server",
    brief: { constraints: ["No paid ports"], doneCriteria: ["Health check 200"] },
    input: { profile: "general" },
  });
  assert.deepEqual((steerTarget.input.brief as { constraints: string[] }).constraints, [
    "No paid ports",
  ]);
  await server.agent.control("local-user", steerTarget.id, "pause");
  const resumed = await server.agent.steerTask(
    "local-user",
    steerTarget.id,
    "改用后台 nohup 脚本部署",
  );
  assert.equal(resumed.status, "queued");
  assert.ok(JSON.stringify(resumed.state.answers).includes("改用后台 nohup 脚本部署"));

  await db.compareAndSwap(
    "local-user",
    "tasks",
    steerTarget.id,
    { status: "queued" },
    { status: "running" },
  );
  await assert.rejects(
    () => server.agent.steerTask("local-user", steerTarget.id, "wait"),
    /Pause it first/,
  );

  // 6. Main-brain read-only handoff review posts verified reply, skips duplicates & pure reminders,
  //    and falls back to deterministic HandoffCard if the reviewer errors.
  const reviewedTask = await server.agent.createTask("local-user", {
    title: "Check framework docs",
    prompt: "Research SDKs",
    brief: { doneCriteria: ["Cite official URL"] },
    input: { profile: "researcher" },
  });
  const finished = {
    ...reviewedTask,
    status: "succeeded" as const,
    result: "Found official spec.",
    attempts: 1,
    state: {
      ...reviewedTask.state,
      report: { summary: "Found official spec.", evidence: ["https://ex.com"], unresolved: [] },
    },
  };
  await db.put("local-user", "tasks", finished);
  await (
    server.agent as unknown as {
      publishOutcome: (owner: string, task: AgentTask) => Promise<void>;
    }
  ).publishOutcome("local-user", finished);
  assert.equal(reviewCalls, 1);
  assert.ok(lastReviewBody.includes("Cite official URL"));

  // Idempotent second call must not invoke reviewer LLM again.
  await (
    server.agent as unknown as {
      publishOutcome: (owner: string, task: AgentTask) => Promise<void>;
    }
  ).publishOutcome("local-user", finished);
  assert.equal(reviewCalls, 1);

  const main = await server.threads.ensureMainThread("local-user");
  let thread = await server.threads.getOrCreate("local-user", main.threadId, "Main chat");
  assert.ok(
    thread.messages.some(
      (m) =>
        m.role === "assistant" &&
        m.name === "handoff" &&
        typeof m.content === "string" &&
        m.content.includes("已核对证据（https://ex.com）"),
    ),
  );

  // Pure reminder (`runWithModel: false`) skips reviewer LLM (0 Token).
  const reminderTask = await server.agent.createSchedule("local-user", {
    title: "Stand up",
    prompt: "Stretch",
    delayMinutes: 1,
    autoDeleteOnComplete: true,
    runWithModel: false,
  });
  const reminderDone = { ...reminderTask, status: "succeeded" as const, result: "Stretch" };
  await db.put("local-user", "tasks", reminderDone);
  await (
    server.agent as unknown as {
      publishOutcome: (owner: string, task: AgentTask) => Promise<void>;
    }
  ).publishOutcome("local-user", reminderDone);
  assert.equal(reviewCalls, 1);

  // Reviewer outage gracefully falls back to deterministic HandoffCard.
  shouldFailReview = true;
  const fallbackTask = await server.agent.createTask("local-user", {
    title: "Outage fallback check",
    prompt: "Check fallback",
    input: { profile: "researcher" },
  });
  const fallbackDone = {
    ...fallbackTask,
    status: "succeeded" as const,
    result: "Fallback summary.",
    attempts: 1,
  };
  await db.put("local-user", "tasks", fallbackDone);
  await (
    server.agent as unknown as {
      publishOutcome: (owner: string, task: AgentTask) => Promise<void>;
    }
  ).publishOutcome("local-user", fallbackDone);
  assert.ok(reviewCalls >= 2);
  thread = await server.threads.getOrCreate("local-user", main.threadId, "Main chat");
  assert.ok(
    thread.messages.some(
      (m) =>
        m.role === "assistant" &&
        m.name === "handoff" &&
        typeof m.content === "string" &&
        m.content.includes("[已完成] 子任务回执 · researcher"),
    ),
  );
});

test("Streaming fan-in tracks partial vs complete sibling groups for coordinator and direct turn fan-out", () => {
  const now = new Date().toISOString();
  const makeSibling = (
    id: string,
    status: AgentTask["status"],
    extra: Record<string, unknown>,
    result?: string,
  ): AgentTask => ({
    id,
    title: `Task ${id}`,
    prompt: "Do work",
    kind: "agent",
    status,
    plan: [],
    evidence: [],
    input: { profile: "researcher", ...extra },
    state: {},
    createdAt: now,
    updatedAt: now,
    attempts: 1,
    ...(result ? { result } : {}),
    artifactIds: [],
  });

  // Coordinator fan-out: 1/2 settled -> partial progress, NOT final synthesis yet.
  const parent = makeSibling("parent-coord", "succeeded", { profile: "coordinator" }, "Queued 2");
  const sibA = makeSibling("sib-a-0001", "succeeded", { parentTaskId: "parent-coord" }, "A ok");
  const sibB = makeSibling("sib-b-0002", "running", { parentTaskId: "parent-coord" });
  const partial = summarizeSiblingProgress(sibA, [parent, sibA, sibB]);
  assert.ok(partial);
  assert.equal(partial.groupKind, "coordinator");
  assert.equal(partial.total, 2);
  assert.equal(partial.settled, 1);
  assert.equal(partial.allSettled, false);
  const partialCard = formatHandoffCard(sibA, { siblingProgress: partial });
  assert.ok(partialCard?.text.includes("进度 1/2（剩余 1 项进行中）"));
  assert.ok(partialCard);
  const partialPrompt = buildHandoffReviewPrompt({
    task: sibA,
    card: partialCard,
    recentMessages: [],
    latestTasks: [parent, sibA, sibB],
    siblingProgress: partial,
  });
  assert.ok(partialPrompt.includes("NOT all sibling tasks are settled yet"));

  // Second sibling settles: 2/2 settled -> prompts ONE consolidated synthesis.
  const sibBDone = { ...sibB, status: "succeeded" as const, result: "B ok" };
  const complete = summarizeSiblingProgress(sibBDone, [parent, sibA, sibBDone]);
  assert.ok(complete?.allSettled);
  const doneCard = formatHandoffCard(sibBDone, { siblingProgress: complete });
  assert.ok(doneCard?.text.includes("进度 2/2（全部已齐，可汇总）"));
  assert.ok(doneCard);
  const donePrompt = buildHandoffReviewPrompt({
    task: sibBDone,
    card: doneCard,
    recentMessages: [],
    latestTasks: [parent, sibA, sibBDone],
    siblingProgress: complete,
  });
  assert.ok(donePrompt.includes("ALL sibling tasks have settled!"));
  assert.ok(donePrompt.includes("A ok"));
  assert.ok(donePrompt.includes("B ok"));

  // Direct turn fan-out works via `fanoutGroupId`.
  const turnA = makeSibling("turn-a-1", "succeeded", { fanoutGroupId: "req-42" }, "Flights ok");
  const turnB = makeSibling("turn-b-2", "queued", { fanoutGroupId: "req-42" });
  const turnProgress = summarizeSiblingProgress(turnA, [turnA, turnB]);
  assert.equal(turnProgress?.groupKind, "turn");
  assert.equal(turnProgress?.pending, 1);

  // Standalone task returns null (no fan-in noise).
  assert.equal(summarizeSiblingProgress(makeSibling("solo-1", "succeeded", {}), []), null);
});
