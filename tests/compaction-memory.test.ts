import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lastValueFrom, toArray } from "rxjs";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import {
  compactConversationMessages,
  offloadOldToolResults,
  readOffloadedToolOutput,
} from "../apps/server/src/engine/compaction.ts";
import { ConversationAgent } from "../apps/server/src/engine/conversation.ts";
import { convertMessagesToTanStack } from "../apps/server/src/engine/tanstack-agent.ts";
import { measurePrefixCacheRatio } from "../apps/server/src/engine/temporal.ts";
import { assertToolPermission } from "../apps/server/src/governance/policy.ts";
import { hasImplicitMemoryCue } from "../apps/server/src/memory/implicit.ts";
import { MemoryService } from "../apps/server/src/memory/service.ts";
import {
  alignCutToToolBoundary,
  type Message,
  normalizeMessagesForModel,
  type RunAgentInput,
} from "../packages/domain/src/chat.ts";
import { modelFixture } from "./helpers/model.ts";

const baseNow = Date.parse("2026-12-21T19:00:00+08:00");

function testConfig(dir: string, overrides: Partial<Config> = {}): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "model",
    model: "openai/fixture",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
    ...overrides,
  };
}

test("offloadOldToolResults clears oversized older tool outputs into reversible owner-scoped pointers", async () => {
  const db = await createStore();
  try {
    const bigPayload = "RAW_EMAIL_BODY_CONTENT ".repeat(600); // ~13.8KB
    const recentPayload = "RECENT_WEB_PAGE_CONTENT ".repeat(200);
    const messages: Message[] = [
      { id: "u1", role: "user", content: "读一下星河的邮件线程" },
      { id: "t1", role: "tool", toolCallId: "tc-1", content: bigPayload },
      { id: "a1", role: "assistant", content: "已读完星河邮件。" },
      { id: "u2", role: "user", content: "再看一下网页" },
      { id: "t2", role: "tool", toolCallId: "tc-2", content: recentPayload },
      { id: "a2", role: "assistant", content: "已看完网页。" },
    ];

    const res = await offloadOldToolResults(messages, {
      owner: "alice",
      threadId: "th-1",
      db,
      keepRecentMessages: 3,
      thresholdChars: 1200,
      now: baseNow,
    });

    assert.equal(res.clearedCount, 1);
    assert.ok(res.tokensSaved > 2000);
    assert.ok(String(res.messages[1].content).startsWith("[Cleared tool output: ref=offload-"));
    // Recent tool message within keepRecentMessages stays verbatim!
    assert.equal(res.messages[4].content, recentPayload);

    // Owner can dereference exact verbatim content; another owner cannot.
    const ref = res.offloadedIds[0];
    const aliceSaved = await readOffloadedToolOutput(db, "alice", ref);
    assert.equal(aliceSaved?.content, bigPayload);
    const bobSaved = await readOffloadedToolOutput(db, "bob", ref);
    assert.equal(bobSaved, null);
  } finally {
    await db.close();
  }
});

test("Pre-Compaction Memory Flush preserves early preferences and reuses cached anchor across turns", async () => {
  const db = await createStore();
  const dir = await mkdtemp(join(tmpdir(), "openfuse-compact-flush-"));
  try {
    const memoryService = new MemoryService(db, testConfig(dir));
    const history: Message[] = [
      { id: "u1", role: "user", content: "以后所有面试都提前两小时提醒我。" },
      { id: "a1", role: "assistant", content: "收到，已记下您的面试提前提醒偏好。" },
      { id: "u2", role: "user", content: "工作日早上10点前不要安排会议。" },
      { id: "a2", role: "assistant", content: "明白，工作日早上 10 点前保留专注时段。" },
      {
        id: "u3",
        role: "user",
        content: "只有星河科技一面XH-2026-001这场提前30分钟提醒，其他面试保持默认。",
      },
      { id: "a3", role: "assistant", content: "已为星河一面 XH-2026-001 设置 30 分钟例外。" },
      ...Array.from({ length: 10 }, (_, i) => [
        {
          id: `u-pad-${i}`,
          role: "user" as const,
          content: `第 ${i + 4} 轮常规项目讨论：核对前端构建日志、依赖版本、接口字段命名与回归测试进度详情说明。`,
        },
        {
          id: `a-pad-${i}`,
          role: "assistant" as const,
          content: `第 ${i + 4} 轮回复：已检查构建日志与回归测试结果，当前所有测试均为通过状态，无额外阻塞项。`,
        },
      ]).flat(),
    ];

    const first = await compactConversationMessages(history, {
      owner: "alice",
      threadId: "th-long",
      db,
      maxHistoryTokens: 550,
      keepRecentMessages: 4,
      useModel: false,
      onPreCompactFlush: (slice) =>
        memoryService.flushBeforeCompaction("alice", slice, {
          threadId: "th-long",
          now: baseNow,
          useModel: false,
        }),
      now: baseNow,
    });

    assert.equal(first.trace.triggered, true);
    assert.equal(first.trace.method, "deterministic");
    assert.ok(first.trace.flushedMemoryCount >= 3, "should flush all 3 early user preferences");
    assert.ok(first.trace.tokensAfter < first.trace.tokensBefore);

    // Verify flushed durable memories resolve correctly even though raw turns 1-3 were compacted!
    const globalPref = await memoryService.resolvePreference(
      "alice",
      "interview.reminder_lead_minutes",
      undefined,
      baseNow,
    );
    assert.equal(globalPref?.value, 120);
    const entityPref = await memoryService.resolvePreference(
      "alice",
      "interview.reminder_lead_minutes",
      { kind: "interview", reference: "XH-2026-001", company: "星河科技", round: "一面" },
      baseNow,
    );
    assert.equal(entityPref?.value, 30);
    const noMorning = await memoryService.resolvePreference(
      "alice",
      "schedule.no_meeting_before_hour",
      undefined,
      baseNow,
    );
    assert.equal(noMorning?.value, 10);

    // Next turn appends 2 short messages while still under maxHistoryTokens -> MUST reuse cached anchor!
    const nextHistory: Message[] = [
      ...history,
      { id: "u-next", role: "user", content: "谢谢，明天继续。" },
    ];
    const second = await compactConversationMessages(nextHistory, {
      owner: "alice",
      threadId: "th-long",
      db,
      maxHistoryTokens: 900,
      keepRecentMessages: 4,
      useModel: false,
      now: baseNow + 60_000,
    });
    assert.equal(second.trace.method, "cached_anchor");
    assert.equal(second.messages[0].content, first.messages[0].content);

    const overlap = measurePrefixCacheRatio(
      JSON.stringify(first.messages),
      JSON.stringify(second.messages),
    );
    assert.ok(overlap.prefixHitRatioOfPrevious > 0.95);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("implicit memory cue gate distinguishes durable preferences from chitchat and is idempotent", async () => {
  assert.equal(hasImplicitMemoryCue("你好"), false);
  assert.equal(hasImplicitMemoryCue("谢谢"), false);
  assert.equal(hasImplicitMemoryCue("星河科技一面几点开始？"), false);
  assert.equal(hasImplicitMemoryCue("以后所有面试提前3小时提醒我。"), true);
  assert.equal(hasImplicitMemoryCue("工作日早上10点前不要安排会议。"), true);
  assert.equal(hasImplicitMemoryCue("只有星河科技一面XH-2026-001这场提前半小时提醒。"), true);

  const db = await createStore();
  const dir = await mkdtemp(join(tmpdir(), "openfuse-implicit-mem-"));
  try {
    const memoryService = new MemoryService(db, testConfig(dir));
    const skip = await memoryService.extractImplicitFromTurn("u1", "你好，帮我查一下今天日程？", {
      turnKey: "th:m1",
      now: baseNow,
      useModel: false,
    });
    assert.equal(skip.extracted, false);
    assert.equal((await memoryService.list("u1")).length, 0);

    const mined = await memoryService.extractImplicitFromTurn(
      "u1",
      "以后所有面试默认提前3小时提醒我。",
      { turnKey: "th:m2", now: baseNow, useModel: false },
    );
    assert.equal(mined.extracted, true);
    assert.equal(mined.memoryIds.length, 1);

    // Replaying the same turnKey is a no-op (no duplicate extraction).
    const replay = await memoryService.extractImplicitFromTurn(
      "u1",
      "以后所有面试默认提前3小时提醒我。",
      { turnKey: "th:m2", now: baseNow + 1000, useModel: false },
    );
    assert.equal(replay.extracted, false);
    assert.equal((await memoryService.list("u1")).length, 1);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ConversationAgent integrates tool-clearing, post-turn implicit mining, and Letta self-edit tools", async (t) => {
  // New tools are properly classified in T3 governance policy.
  assert.equal(assertToolPermission("update_memory", { surface: "chat" }).tier, "local_write");
  assert.equal(assertToolPermission("forget_memory", { surface: "chat" }).tier, "local_write");
  assert.equal(
    assertToolPermission("read_offloaded_output", { surface: "chat" }).tier,
    "read_only",
  );

  const dir = await mkdtemp(join(tmpdir(), "openfuse-c2-e2e-"));
  const db = await createStore();
  const seededMemId = "mem-to-edit-1";
  const obsoleteMemId = "mem-to-forget-1";
  const calls: Array<{ name: string; arguments: object } | undefined> = [
    {
      name: "update_memory",
      arguments: { id: seededMemId, text: "以后所有面试都提前1小时提醒我。" },
    },
    {
      name: "forget_memory",
      arguments: { id: obsoleteMemId, reason: "用户已取消旧订阅" },
    },
    undefined,
  ];
  const { requests } = await modelFixture(t, (index) => calls[index]);
  const server = await createApp(db, testConfig(dir));

  try {
    const owner = "local-user";
    const threadId = "th-c2-e2e";
    await server.agent.memory.remember(
      owner,
      { text: "以后所有面试都提前一天提醒我。", source: "You" },
      { id: seededMemId, now: baseNow - 60_000, useModel: false },
    );
    await server.agent.memory.remember(
      owner,
      { text: "每周提醒我检查旧版周报模板。", source: "You" },
      { id: obsoleteMemId, now: baseNow - 50_000, useModel: false },
    );

    const agent = new ConversationAgent(testConfig(dir), server.agent, owner, undefined);
    const hugeToolText = "OLD_MAIL_THREAD_RAW_DUMP ".repeat(400); // ~10KB
    // Put old tool output strictly before the 10-message preserved tail window.
    const messages: Message[] = [
      { id: "u1", role: "user", content: "读一下邮件" },
      {
        id: "a1-call",
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "tc-old",
            type: "function",
            function: { name: "read_email", arguments: "{}" },
          },
        ],
      },
      { id: "t1", role: "tool", toolCallId: "tc-old", content: hugeToolText },
      { id: "a1", role: "assistant", content: "读完了。" },
      { id: "u2", role: "user", content: "好的，帮我记一下重点" },
      { id: "a2", role: "assistant", content: "已记录重点。" },
      { id: "u3", role: "user", content: "另外看一下周四安排" },
      { id: "a3", role: "assistant", content: "周四下午有星河一面。" },
      { id: "u4", role: "user", content: "明白" },
      { id: "a4", role: "assistant", content: "还有什么需要？" },
      { id: "u4b", role: "user", content: "确认一下周五" },
      { id: "a4b", role: "assistant", content: "周五暂时空闲。" },
      { id: "u4c", role: "user", content: "好的" },
      { id: "a4c", role: "assistant", content: "随时吩咐。" },
      {
        id: "u5",
        role: "user",
        content: "帮我更新那条旧记录并忘掉旧周报，另外工作日早上10点前不要安排会议。",
      },
    ];

    const input: RunAgentInput = {
      threadId,
      runId: "run-c2-1",
      messages,
      state: {},
      tools: [],
      context: [],
      forwardedProps: {},
    };
    await lastValueFrom(agent.run(input).pipe(toArray()));
    // Wait a tick for best-effort post-turn implicit extraction promise to settle.
    await new Promise((r) => setTimeout(r, 80));

    // 1. Old 10KB tool output was cleared BEFORE reaching the LLM!
    assert.ok(requests.length >= 1);
    assert.ok(
      !requests[0].body.includes(
        "OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP OLD_MAIL_THREAD_RAW_DUMP",
      ),
    );
    assert.ok(requests[0].body.includes("[Cleared tool output: ref=offload-"));

    // 2. Agent self-edited `mem-to-edit-1` via `update_memory` AND archived `mem-to-forget-1` via `forget_memory`!
    const updatedLead = await server.agent.memory.resolvePreference(
      owner,
      "interview.reminder_lead_minutes",
      undefined,
      baseNow,
    );
    assert.equal(updatedLead?.value, 60);
    const allMemories = await server.agent.memory.list(owner, { includeSuperseded: true });
    assert.equal(
      allMemories.some((m) => m.id === obsoleteMemId),
      false,
    );

    // 3. Post-turn implicit mining automatically captured the morning constraint on RUN_FINISHED!
    const morningPref = await server.agent.memory.resolvePreference(
      owner,
      "schedule.no_meeting_before_hour",
      undefined,
      baseNow,
    );
    assert.equal(morningPref?.value, 10);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function assertOpenAiToolInvariant(
  messages: readonly { role: string; toolCalls?: { id: string }[]; toolCallId?: string }[],
) {
  const pending = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === "tool") {
      assert.ok(
        msg.toolCallId && pending.has(msg.toolCallId),
        `Orphan or out-of-order tool message at index ${i}: ${msg.toolCallId}`,
      );
      pending.delete(msg.toolCallId);
      continue;
    }
    assert.equal(
      pending.size,
      0,
      `Unanswered toolCalls ${[...pending].join(",")} before role=${msg.role} at index ${i}`,
    );
    if (msg.role === "assistant" && msg.toolCalls?.length) {
      for (const tc of msg.toolCalls) pending.add(tc.id);
    }
  }
  assert.equal(pending.size, 0, `Dangling unanswered toolCalls at end: ${[...pending].join(",")}`);
}

test("compaction never splits assistant(toolCalls) + tool result pairs and self-heals stale poisoned anchors", async () => {
  const db = await createStore();
  try {
    const bigSearchDump = "WEB_SEARCH_RESULT_SNIPPET ".repeat(320); // ~8.3KB
    const history: Message[] = [
      { id: "u1", role: "user", content: "先聊聊 OpenFuse 的定位" },
      { id: "a1", role: "assistant", content: "OpenFuse 是可自托管的个人管家。" },
      { id: "u2", role: "user", content: "CopilotKit 怎么收费？" },
      {
        id: "a2-call",
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "call_web_1",
            type: "function",
            function: { name: "web_search", arguments: '{"query":"CopilotKit pricing"}' },
          },
        ],
      },
      { id: "t2-res", role: "tool", toolCallId: "call_web_1", content: bigSearchDump },
      { id: "a2-final", role: "assistant", content: "CopilotKit 按量付费 $49/月起。" },
      { id: "u3", role: "user", content: "你什么情况会用 web_search？" },
    ];

    // Cut index 4 would land right on `t2-res` (role=tool); alignCutToToolBoundary must walk back to index 3!
    assert.equal(alignCutToToolBoundary(history, 4), 3);

    // keepRecentMessages=3 forces rawAnchorCut=4 (directly inside the web_search pair!).
    const compacted = await compactConversationMessages(history, {
      owner: "alice",
      threadId: "th-tool-cut",
      db,
      maxHistoryTokens: 500,
      keepRecentMessages: 3,
      useModel: false,
      now: baseNow,
    });
    assertOpenAiToolInvariant(convertMessagesToTanStack(compacted.messages));

    // Simulate a legacy poisoned anchor saved right between `a2-call` and `t2-res`.
    await db.put("alice", "thread-compactions", {
      id: "th-tool-cut",
      compactedThroughMessageId: "a2-call",
      summaryText: "- stale summary",
      compactedMessageCount: 4,
      flushedMemoryIds: [],
      updatedAt: new Date(baseNow).toISOString(),
    });
    const healed = await compactConversationMessages(history, {
      owner: "alice",
      threadId: "th-tool-cut",
      db,
      maxHistoryTokens: 500,
      keepRecentMessages: 3,
      useModel: false,
      now: baseNow + 1000,
    });
    assertOpenAiToolInvariant(convertMessagesToTanStack(healed.messages));
    assert.ok(healed.anchor?.compactedThroughMessageId !== "a2-call");
  } finally {
    await db.close();
  }
});

test("normalizeMessagesForModel & alignCutToToolBoundary hold OpenAI tool invariants across 500 fuzzed transcripts", () => {
  // Deterministic LCG PRNG so CI is 100% reproducible.
  let seed = 0x51a7f00d;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];

  for (let trial = 0; trial < 500; trial++) {
    const length = 1 + Math.floor(rand() * 18);
    const messages: Message[] = [];
    const recentCallIds: string[] = [];
    for (let i = 0; i < length; i++) {
      const kind = pick(["user", "assistant", "assistant_tools", "tool", "orphan_tool"] as const);
      if (kind === "user") {
        messages.push({ id: `m-${trial}-${i}`, role: "user", content: `u${i}` });
      } else if (kind === "assistant") {
        messages.push({
          id: `m-${trial}-${i}`,
          role: "assistant",
          content: rand() < 0.2 ? "" : `a${i}`,
        });
      } else if (kind === "assistant_tools") {
        const count = 1 + Math.floor(rand() * 3);
        const toolCalls = Array.from({ length: count }, (_, k) => {
          const id = `tc-${trial}-${i}-${k}`;
          recentCallIds.push(id);
          return {
            id,
            type: "function" as const,
            function: { name: "web_search", arguments: "{}" },
          };
        });
        messages.push({
          id: `m-${trial}-${i}`,
          role: "assistant",
          content: rand() < 0.5 ? "" : `calling ${i}`,
          toolCalls,
        });
      } else if (kind === "tool" && recentCallIds.length > 0) {
        const toolCallId = pick(recentCallIds);
        messages.push({ id: `m-${trial}-${i}`, role: "tool", toolCallId, content: `res-${i}` });
      } else {
        messages.push({
          id: `m-${trial}-${i}`,
          role: "tool",
          toolCallId: `orphan-${trial}-${i}`,
          content: "orphan",
        });
      }
    }

    // Full sanitizer must ALWAYS yield a protocol-valid transcript.
    const normalized = normalizeMessagesForModel(messages);
    assertOpenAiToolInvariant(convertMessagesToTanStack(normalized.messages));

    // Every aligned cut index across the entire transcript must never land on a tool message
    // and prepending a synthetic summary assistant before the sanitized tail must remain valid.
    for (let cut = 0; cut <= messages.length; cut++) {
      const aligned = alignCutToToolBoundary(messages, cut);
      if (aligned > 0 && aligned < messages.length) {
        assert.notEqual(messages[aligned].role, "tool");
      }
      const tail = normalizeMessagesForModel(messages.slice(aligned)).messages;
      const withSummary: Message[] = [
        { id: "summary", role: "assistant", content: "summary" },
        ...tail,
      ];
      assertOpenAiToolInvariant(convertMessagesToTanStack(withSummary));
    }
  }
});
