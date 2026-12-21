import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createApp } from "../../apps/server/src/app.ts";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import { interviewDemoMail } from "../../apps/server/src/interviews/demo.ts";
import type { ActionProposal, CalendarEvent } from "../../packages/domain/src/index.ts";
import type { PushProactiveEventInput } from "../../packages/domain/src/proactive.ts";

/**
 * Reproducible offline evaluation for Proactive Agent Loop:
 * Compares Naive Static Notify-All Polling vs Unified Event+Schedule Memory-Aware Proactive Loop.
 */
const now = Date.parse("2026-11-23T12:00:00+08:00");
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: join(tmpdir(), "openfuse-proactive-eval"),
  agentBackend: "sample",
  intelligenceApiKey: "eval-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const server = await createApp(db, config);

try {
  const owner = "eval-proactive";
  // Seed user profile memories (T2) + existing calendar event + tracked interview (T1/T3).
  await server.agent.memory.remember(
    owner,
    { text: "工作日早上10点前不要安排会议。", source: "You" },
    { now, useModel: false },
  );
  await server.agent.memory.remember(
    owner,
    { text: "以后所有面试都提前两小时提醒我。", source: "You" },
    { now, useModel: false },
  );
  await server.agent.memory.remember(
    owner,
    { text: "我日常关注 LLM Agent、上下文工程和分布式系统方向的技术动态。", source: "You" },
    { now, useModel: false },
  );
  await db.put(owner, "events", {
    id: "evt-base-meeting",
    calendarId: "primary",
    title: "架构设计评审",
    start: "2026-11-25T15:00:00+08:00",
    end: "2026-11-25T16:00:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "会议室A",
    description: "",
    attendees: [],
  });
  await server.agent.interviews.ingest(
    owner,
    "sample-google",
    [interviewDemoMail("invite"), interviewDemoMail("reschedule")],
    now,
  );

  // Realistic 14-event mixed stream (mail + feed + calendar) with expected critical vs low-priority labels.
  const stream: Array<{
    id: string;
    expectedHighPriority: boolean;
    input: PushProactiveEventInput;
  }> = [
    // 5 Critical events (must trigger notify or act_plan)
    {
      id: "E1",
      expectedHighPriority: true,
      input: {
        source: "mail",
        type: "mail.interview_change",
        title: "星河科技一面改期确认",
        summary: "星河科技一面 XH-2026-001 调整为周四 16:00-17:00",
        fingerprint: "eval-e1",
        entity: { kind: "interview", company: "星河科技", round: "一面", reference: "XH-2026-001" },
        payload: {
          action: "reschedule",
          company: "星河科技",
          round: "一面",
          reference: "XH-2026-001",
          start: "2026-11-26T16:00:00+08:00",
          end: "2026-11-26T17:00:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      },
    },
    {
      id: "E2",
      expectedHighPriority: true,
      input: {
        source: "calendar",
        type: "calendar.created",
        title: "新日程：跨部门同步会",
        summary: "2026-11-25T15:30:00+08:00 ~ 2026-11-25T16:30:00+08:00",
        fingerprint: "eval-e2",
        payload: {
          eventId: "evt-conflict-1",
          start: "2026-11-25T15:30:00+08:00",
          end: "2026-11-25T16:30:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      },
    },
    {
      id: "E3",
      expectedHighPriority: true,
      input: {
        source: "calendar",
        type: "calendar.created",
        title: "新日程：早间站会",
        summary: "2026-11-26T08:30:00+08:00 ~ 2026-11-26T09:00:00+08:00",
        fingerprint: "eval-e3",
        payload: {
          eventId: "evt-early-1",
          start: "2026-11-26T08:30:00+08:00",
          end: "2026-11-26T09:00:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      },
    },
    {
      id: "E4",
      expectedHighPriority: true,
      input: {
        source: "feed",
        type: "feed.discovery",
        title: "LLM Agent 上下文工程与分布式系统最新基准评测",
        summary: "深度解析 LLM Agent 上下文工程、长期记忆与分布式系统实战",
        fingerprint: "eval-e4",
        payload: { feedItemId: "feed-hl-1", topic: "LLM Agent", url: "https://example.com/llm" },
      },
    },
    {
      id: "E5",
      expectedHighPriority: true,
      input: {
        source: "calendar",
        type: "calendar.deleted",
        title: "日程已取消：客户方案沟通",
        summary: "原定明天的客户方案沟通已取消",
        fingerprint: "eval-e5",
        payload: { eventId: "evt-del-1" },
      },
    },
    // 9 Low-priority / noise events (should be ignored or digested, NOT interrupt immediately)
    ...[
      {
        id: "E6",
        source: "mail" as const,
        type: "mail.received" as const,
        title: "双十二限时特惠促销优惠券（退订）",
        summary: "全场满减促销 newsletter unsubscribe",
      },
      {
        id: "E7",
        source: "mail" as const,
        type: "mail.received" as const,
        title: "Weekly Marketing Digest Roundup",
        summary: "Top deals and promotion sale ends tonight",
      },
      {
        id: "E8",
        source: "mail" as const,
        type: "mail.received" as const,
        title: "品牌会员日广告推送",
        summary: "限时特惠积分兑换可退订",
      },
      {
        id: "E9",
        source: "mail" as const,
        type: "mail.received" as const,
        title: "写字楼周末空调检修通知",
        summary: "周日凌晨例行维护",
      },
      {
        id: "E10",
        source: "feed" as const,
        type: "feed.discovery" as const,
        title: "秋季露营装备选购攻略",
        summary: "帐篷与睡袋入门对比",
      },
      {
        id: "E11",
        source: "feed" as const,
        type: "feed.discovery" as const,
        title: "家庭手冲咖啡豆风味指南",
        summary: "浅烘与中深烘冲煮水温建议",
      },
      {
        id: "E12",
        source: "feed" as const,
        type: "feed.discovery" as const,
        title: "周末城市徒步路线推荐",
        summary: "五条适合新手的近郊步道",
      },
      {
        id: "E13",
        source: "feed" as const,
        type: "feed.discovery" as const,
        title: "经典电影原声音乐盘点",
        summary: "十张值得收藏的电影配乐专辑",
      },
      {
        id: "E14",
        source: "mail" as const,
        type: "mail.received" as const,
        title: "社区健身房营业时间微调",
        summary: "下月起晚间延长半小时开放",
      },
    ].map((item) => ({
      id: item.id,
      expectedHighPriority: false,
      input: {
        source: item.source,
        type: item.type,
        title: item.title,
        summary: item.summary,
        fingerprint: `eval-${item.id.toLowerCase()}`,
        payload: {},
      },
    })),
  ];

  const t0 = performance.now();
  const dispatches = await server.agent.proactive.pushEvents(
    owner,
    stream.map((s) => s.input),
    now,
  );
  const pushDurationMs = Number((performance.now() - t0).toFixed(2));

  // Replay duplicates of all 5 critical events to verify 0 duplicate dispatches/tasks/proposals.
  const beforeActions = (await db.list<ActionProposal>(owner, "actions")).length;
  await server.agent.proactive.pushEvents(
    owner,
    stream.slice(0, 5).map((s) => s.input),
    now + 1000,
  );
  const afterActions = (await db.list<ActionProposal>(owner, "actions")).length;

  const criticalCases = stream.filter((s) => s.expectedHighPriority);
  const lowCases = stream.filter((s) => !s.expectedHighPriority);
  const byFp = new Map(dispatches.map((d) => [d.event.fingerprint, d]));

  const criticalCaught = criticalCases.filter((c) => {
    const d = byFp.get(c.input.fingerprint as string);
    return d && (d.triage.decision === "notify" || d.triage.decision === "act_plan");
  }).length;

  const lowSuppressed = lowCases.filter((c) => {
    const d = byFp.get(c.input.fingerprint as string);
    return d && (d.triage.decision === "ignore" || d.triage.decision === "digest");
  }).length;

  const immediateInterrupts = dispatches.filter(
    (d) => d.triage.decision === "notify" || d.triage.decision === "act_plan",
  ).length;

  const directExternalWrites = (await db.list<CalendarEvent>(owner, "events")).filter(
    (e) => e.id !== "evt-base-meeting",
  ).length;
  const governedProposals = (await db.list<ActionProposal>(owner, "actions")).filter(
    (a) => a.status === "awaiting_review" && a.policyTier === "external_write",
  ).length;

  const report = {
    evaluation: "Proactive Agent Loop 离线多源事件流对照评测",
    clock: new Date(now).toISOString(),
    streamSize: stream.length,
    eventPushBatchLatencyMs: pushDurationMs,
    avgEventPushLatencyMs: Number((pushDurationMs / stream.length).toFixed(2)),
    naiveBaseline: {
      immediateInterrupts: stream.length,
      noiseSuppressedPct: 0,
    },
    proactiveLoop: {
      immediateInterrupts,
      interruptReductionPct: Number(
        (((stream.length - immediateInterrupts) / stream.length) * 100).toFixed(1),
      ),
      criticalRecall: `${criticalCaught}/${criticalCases.length}`,
      criticalRecallPct: Number(((criticalCaught / criticalCases.length) * 100).toFixed(1)),
      lowPrioritySuppressed: `${lowSuppressed}/${lowCases.length}`,
      noiseSuppressedPct: Number(((lowSuppressed / lowCases.length) * 100).toFixed(1)),
      duplicateActionsCreated: afterActions - beforeActions,
      directExternalWritesBypassingApproval: directExternalWrites,
      governedProposalsCreated: governedProposals,
    },
    breakdown: dispatches.map((d, idx) => ({
      id: stream[idx].id,
      source: d.event.source,
      type: d.event.type,
      importance: d.triage.importance,
      decision: d.triage.decision,
      status: d.status,
      conflicts: d.triage.conflicts.length,
      matchedMemories: d.triage.matchedMemoryIds.length,
    })),
  };

  console.log(JSON.stringify(report, null, 2));
} finally {
  await server.agent.stop();
  await db.close();
}
