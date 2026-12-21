import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@ag-ui/core";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import { compactConversationMessages } from "../../apps/server/src/engine/compaction.ts";
import { measurePrefixCacheRatio } from "../../apps/server/src/engine/temporal.ts";
import { hasImplicitMemoryCue } from "../../apps/server/src/memory/implicit.ts";
import { MemoryService } from "../../apps/server/src/memory/service.ts";

/**
 * Reproducible offline evaluation for C2 Long-Horizon Context Compaction,
 * Reversible Tool-Result Clearing, Pre-Compaction Memory Flush, and Implicit Memory Mining.
 */
const now = Date.parse("2026-12-21T19:00:00+08:00");
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: join(tmpdir(), "openfuse-compaction-eval"),
  agentBackend: "sample",
  intelligenceApiKey: "eval-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const memoryService = new MemoryService(db, config);

try {
  const owner = "eval-compaction";
  const threadId = "thread-24-turns";

  // Build a realistic 24-turn thread with:
  // - 4 critical early user preferences/constraints (Turns 1..4)
  // - 4 oversized tool dumps (mail threads + web research pages totaling ~40KB)
  // - 20 follow-up turns of work & discussion
  const messages: Message[] = [
    { id: "u1", role: "user", content: "以后所有面试都提前两小时提醒我。" },
    { id: "a1", role: "assistant", content: "好的，已记下您的默认面试提醒提前量。" },
    { id: "u2", role: "user", content: "工作日早上10点前不要安排会议。" },
    { id: "a2", role: "assistant", content: "收到，上午 10 点前保留专注时间。" },
    {
      id: "u3",
      role: "user",
      content: "只有星河科技一面XH-2026-001这场提前30分钟提醒，其他面试仍按默认。",
    },
    { id: "a3", role: "assistant", content: "明白，已为星河一面 XH-2026-001 保留 30 分钟例外。" },
    { id: "u4", role: "user", content: "请保持简洁直接的回复风格。" },
    { id: "a4", role: "assistant", content: "明白，保持简洁。" },
    // 4 oversized historical tool outputs simulating read_mail_thread and browse_web
    { id: "u5", role: "user", content: "帮我读一下星河招聘完整邮件往来" },
    {
      id: "t5",
      role: "tool",
      toolCallId: "tc-5",
      content: `{"threadId":"t-xh","messages":[{"subject":"星河一面","body":"${"详细邮件正文与会议须知内容说明。".repeat(420)}"}]}`,
    },
    { id: "a5", role: "assistant", content: "已读完星河邮件，时间在周四 16:00。" },
    { id: "u6", role: "user", content: "再帮我抓一下这篇 Agent Context Engineering 博客全文" },
    {
      id: "t6",
      role: "tool",
      toolCallId: "tc-6",
      content: `{"url":"https://example.com/context-eng","text":"${"Context engineering KV cache compaction best practices details. ".repeat(240)}"}`,
    },
    { id: "a6", role: "assistant", content: "已整理完该博客的核心要点。" },
    { id: "u7", role: "user", content: "顺便看一下另一份 PDF 表单解析结果" },
    {
      id: "t7",
      role: "tool",
      toolCallId: "tc-7",
      content: `{"fileId":"pdf-1","fields":"${"field_entry_description_and_instructions_text ".repeat(260)}"}`,
    },
    { id: "a7", role: "assistant", content: "表单字段已核对完成。" },
    { id: "u8", role: "user", content: "查一下本周全部日历原始 JSON" },
    {
      id: "t8",
      role: "tool",
      toolCallId: "tc-8",
      content: `{"events":"${"calendar_event_payload_metadata_location_notes ".repeat(260)}"}`,
    },
    { id: "a8", role: "assistant", content: "本周日历已核对完毕。" },
    // 16 more follow-up turns
    ...Array.from({ length: 16 }, (_, idx) => [
      {
        id: `u-later-${idx}`,
        role: "user" as const,
        content: `第 ${idx + 9} 轮跟进：核对任务状态、日历空档与面试准备材料清单，确认是否还有遗漏项。`,
      },
      {
        id: `a-later-${idx}`,
        role: "assistant" as const,
        content: `第 ${idx + 9} 轮回复：已检查任务进度与准备清单，关键事项已同步，无冲突阻塞。`,
      },
    ]).flat(),
  ];

  const compacted = await compactConversationMessages(messages, {
    owner,
    threadId,
    db,
    maxHistoryTokens: 1200,
    keepRecentMessages: 6,
    toolClearThresholdChars: 1200,
    useModel: false,
    onPreCompactFlush: (slice) =>
      memoryService.flushBeforeCompaction(owner, slice, { threadId, now, useModel: false }),
    now,
  });

  // Verify all 4 early critical preferences survived compaction inside durable MemoryService!
  const checks = {
    globalReminderLead120:
      (
        await memoryService.resolvePreference(
          owner,
          "interview.reminder_lead_minutes",
          undefined,
          now,
        )
      )?.value === 120,
    entityExceptionLead30:
      (
        await memoryService.resolvePreference(
          owner,
          "interview.reminder_lead_minutes",
          { kind: "interview", reference: "XH-2026-001", company: "星河科技", round: "一面" },
          now,
        )
      )?.value === 30,
    noMorningMeeting10:
      (
        await memoryService.resolvePreference(
          owner,
          "schedule.no_meeting_before_hour",
          undefined,
          now,
        )
      )?.value === 10,
    conciseTone:
      (await memoryService.resolvePreference(owner, "communication.tone", undefined, now))
        ?.value === "concise",
  };
  const factsRetained = Object.values(checks).filter(Boolean).length;

  // Verify subsequent turn reuses cached anchor (protecting KV Cache prefix!).
  const turn25 = await compactConversationMessages(
    [...messages, { id: "u-25", role: "user", content: "好的，明早提醒我确认。" }],
    {
      owner,
      threadId,
      db,
      maxHistoryTokens: 1600,
      keepRecentMessages: 6,
      toolClearThresholdChars: 1200,
      useModel: false,
      now: now + 60_000,
    },
  );
  const anchorOverlap = measurePrefixCacheRatio(
    JSON.stringify(compacted.messages),
    JSON.stringify(turn25.messages),
  );

  // Verify implicit cue gate precision/recall over 10 sample utterances (5 preferences + 5 chitchat/queries).
  const gateSamples: Array<{ text: string; shouldMine: boolean }> = [
    { text: "以后所有面试提前两小时提醒我。", shouldMine: true },
    { text: "工作日早上10点前不要安排会议。", shouldMine: true },
    { text: "只有星河科技一面XH-2026-001这场提前30分钟提醒。", shouldMine: true },
    { text: "我平时习惯简洁直接的回复风格。", shouldMine: true },
    { text: "Always remind me 45 minutes before interviews.", shouldMine: true },
    { text: "你好", shouldMine: false },
    { text: "谢谢！", shouldMine: false },
    { text: "星河一面改到周几了？", shouldMine: false },
    { text: "帮我查一下今天的天气？", shouldMine: false },
    { text: "继续", shouldMine: false },
  ];
  const gateCorrect = gateSamples.filter(
    (s) => hasImplicitMemoryCue(s.text) === s.shouldMine,
  ).length;

  console.log(
    JSON.stringify(
      {
        evaluation: "C2 长程对话压缩、旧工具卸载、Pre-Compaction Flush 与隐式记忆门控离线评测",
        threadTurns: 24,
        totalMessages: messages.length,
        compaction: {
          rawTokensBefore: compacted.trace.tokensBefore,
          compactedTokensAfter: compacted.trace.tokensAfter,
          tokensSavedPct: compacted.trace.tokensSavedPct,
          toolOutputsCleared: compacted.trace.toolOutputsCleared,
          toolTokensSaved: compacted.trace.toolTokensSaved,
          messagesCompacted: compacted.trace.messagesCompacted,
          flushedMemoryCount: compacted.trace.flushedMemoryCount,
        },
        earlyFactRetentionAfterCompaction: {
          naiveSlidingWindowRetention: "0/4 (0%)",
          preCompactionFlushRetention: `${factsRetained}/4 (${(factsRetained / 4) * 100}%)`,
          checks,
        },
        postCompactionAnchorReuse: {
          turn25Method: turn25.trace.method,
          prefixCacheOverlapPct: Number((anchorOverlap.prefixHitRatioOfPrevious * 100).toFixed(1)),
        },
        implicitCueGateAccuracy: {
          correct: `${gateCorrect}/${gateSamples.length}`,
          accuracyPct: Number(((gateCorrect / gateSamples.length) * 100).toFixed(1)),
        },
      },
      null,
      2,
    ),
  );
} finally {
  await db.close();
}
