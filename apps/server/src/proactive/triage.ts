import { localDateTime } from "../../../../packages/domain/src/date-time.ts";
import type { CalendarEvent } from "../../../../packages/domain/src/index.ts";
import type { AgentMemory } from "../../../../packages/domain/src/memory.ts";
import type {
  ProactiveDecisionLevel,
  ProactiveEvent,
  ProactivePlannedAction,
  ProactiveTriageResult,
} from "../../../../packages/domain/src/proactive.ts";
import { buildMemoryContext } from "../memory/context-builder.ts";
import { resolveEffectivePreference } from "../memory/reconciler.ts";
import { lexicalSimilarity } from "../memory/tokens.ts";

const noiseMailPattern =
  /退订|促销|优惠券|广告|限时特惠|周报汇总|newsletter|unsubscribe|promotion|marketing|sale\s+ends|digest\s+roundup/i;
const urgentSignalPattern =
  /紧急|急|改期|取消|截止|冲突|deadline|urgent|reschedule|cancel|conflict/i;

function extractLocalHour(iso: string, timeZone?: string): number | null {
  if (!iso?.includes("T")) return null;
  if (timeZone) {
    try {
      const local = localDateTime(iso, timeZone);
      const hour = Number(local.time.slice(0, 2));
      if (Number.isFinite(hour)) return hour;
    } catch {
      // Fallback to ISO clock hour below.
    }
  }
  const match = /T(\d{2}):\d{2}/.exec(iso);
  return match ? Number(match[1]) : null;
}

function findOverlappingEvents(
  startIso: string | undefined,
  endIso: string | undefined,
  excludeEventId: string | undefined,
  currentEvents: readonly CalendarEvent[],
): CalendarEvent[] {
  if (!startIso || !endIso) return [];
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

  return currentEvents.filter((event) => {
    if (event.allDay) return false;
    if (excludeEventId && event.id === excludeEventId) return false;
    const eStart = Date.parse(event.start);
    const eEnd = Date.parse(event.end);
    if (!Number.isFinite(eStart) || !Number.isFinite(eEnd)) return false;
    return startMs < eEnd && eStart < endMs;
  });
}

function baseScoreForEvent(event: ProactiveEvent): { score: number; reason: string } {
  switch (event.type) {
    case "mail.interview_change": {
      const action = typeof event.payload.action === "string" ? event.payload.action : "";
      if (action === "cancel" || action === "reschedule")
        return { score: 0.84, reason: `面试${action === "cancel" ? "取消" : "改期"}高优变更` };
      return { score: 0.74, reason: "面试相关邮件事件" };
    }
    case "calendar.conflict":
      return { score: 0.88, reason: "检测到日程冲突事件" };
    case "calendar.deleted":
      return { score: 0.62, reason: "已有日程被移除" };
    case "calendar.updated":
      return { score: 0.58, reason: "日程时间或地点发生变更" };
    case "calendar.created":
      return { score: 0.52, reason: "新增日程事件" };
    case "monitor.changed":
      return { score: 0.68, reason: "监控页面触发变更条件" };
    case "feed.discovery":
      return { score: 0.34, reason: "订阅动态发现（默认低打扰）" };
    case "mail.received":
      return { score: 0.36, reason: "普通新邮件到达" };
  }
}

export interface TriageContext {
  memories: readonly AgentMemory[];
  currentEvents: readonly CalendarEvent[];
  now: number;
}

/**
 * Context-aware proactive triage engine:
 * Combines event priors, layered user memory relevance & preferences,
 * calendar conflict detection, and temporal urgency to classify every event into
 * `ignore | digest | notify | act_plan` with explainable reasons and safe planned actions.
 */
export function evaluateProactiveEvent(
  event: ProactiveEvent,
  context: TriageContext,
): ProactiveTriageResult {
  const { score: initial, reason: baseReason } = baseScoreForEvent(event);
  let score = initial;
  const reasons: string[] = [baseReason];
  const conflicts: string[] = [];

  const text = `${event.title} ${event.summary}`;

  // 1. Noise suppression for promotional / newsletter mail.
  if (event.type === "mail.received" && noiseMailPattern.test(text)) {
    score -= 0.24;
    reasons.push("命中营销/订阅摘要噪声特征，自动降噪");
  }

  // 2. Urgent keyword boost for non-noise events.
  if (urgentSignalPattern.test(text) && !noiseMailPattern.test(text)) {
    score += 0.08;
    reasons.push("包含紧急/改期/冲突等高信号词");
  }

  // 3. Layered memory recall (T2 integration): personalize importance via user profile & episodic context.
  const memoryBundle = buildMemoryContext(context.memories, {
    query: `${event.title} ${event.summary}`,
    entity: event.entity,
    maxTokens: 400,
    now: context.now,
  });
  const recalled = [...memoryBundle.profile, ...memoryBundle.episodic, ...memoryBundle.taskState];
  const strongMatches = recalled.filter((item) => item.relevance >= 0.18 || item.entityMatch);
  const matchedMemoryIds = strongMatches.slice(0, 4).map((item) => item.memory.id);

  if (strongMatches.length > 0) {
    const top = strongMatches[0];
    if (event.type === "feed.discovery") {
      // Measure both query->memory relevance and memory->article interest coverage.
      const effectiveRel = Math.max(top.relevance, lexicalSimilarity(top.memory.text, text));
      const boost = effectiveRel >= 0.32 ? 0.48 : 0.28;
      score += boost;
      reasons.push(`高匹配用户长期关注画像（relevance=${effectiveRel.toFixed(2)}）`);
    } else if (top.entityMatch) {
      score += 0.14;
      reasons.push("命中已跟踪的实体记忆上下文");
    } else {
      score += 0.1;
      reasons.push("关联用户历史偏好与上下文");
    }
  }

  // Feed explicit user signals (liked/saved).
  if (event.type === "feed.discovery" && (event.payload.liked || event.payload.saved)) {
    score += 0.2;
    reasons.push("用户曾主动点赞或收藏同类来源");
  }

  // 4. Calendar conflict & structured profile constraint checks (e.g. "no meeting before 10:00").
  const startIso = typeof event.payload.start === "string" ? event.payload.start : undefined;
  const endIso = typeof event.payload.end === "string" ? event.payload.end : undefined;
  const timeZone = typeof event.payload.timeZone === "string" ? event.payload.timeZone : undefined;
  const eventId = typeof event.payload.eventId === "string" ? event.payload.eventId : undefined;

  if (
    startIso &&
    (event.source === "calendar" ||
      (event.type === "mail.interview_change" && event.payload.action !== "cancel"))
  ) {
    const overlaps = findOverlappingEvents(startIso, endIso, eventId, context.currentEvents);
    for (const conflict of overlaps) {
      conflicts.push(`与已有日程「${conflict.title}」(${conflict.start}) 时间重叠`);
    }
    if (overlaps.length > 0) {
      score = Math.max(score + 0.3, 0.92);
      reasons.push(`检测到 ${overlaps.length} 项日程时间冲突`);
    }

    // Check user profile preference: schedule.no_meeting_before_hour
    const noMeetingBefore = resolveEffectivePreference(
      context.memories,
      "schedule.no_meeting_before_hour",
      event.entity,
      context.now,
    );
    if (typeof noMeetingBefore?.value === "number") {
      const hour = extractLocalHour(startIso, timeZone);
      if (hour !== null && hour < noMeetingBefore.value) {
        conflicts.push(
          `违反长期偏好「${noMeetingBefore.sourceText}」（日程开始于 ${String(hour).padStart(2, "0")}:00）`,
        );
        score = Math.max(score + 0.3, 0.86);
        reasons.push(`触发用户早间免排会约束（< ${noMeetingBefore.value}:00）`);
        if (!matchedMemoryIds.includes(noMeetingBefore.memoryId)) {
          matchedMemoryIds.push(noMeetingBefore.memoryId);
        }
      }
    }

    // 5. Temporal urgency boost when event starts within 24h / 4h.
    const msUntilStart = Date.parse(startIso) - context.now;
    if (Number.isFinite(msUntilStart) && msUntilStart > 0) {
      if (msUntilStart <= 4 * 3600_000) {
        score += 0.2;
        reasons.push("距离开始不足 4 小时（高紧迫）");
      } else if (msUntilStart <= 24 * 3600_000) {
        score += 0.12;
        reasons.push("24 小时内即将开始");
      }
    }
  }

  // Include effective interview reminder preference in reasoning when relevant.
  if (event.type === "mail.interview_change") {
    const leadPref = resolveEffectivePreference(
      context.memories,
      "interview.reminder_lead_minutes",
      event.entity,
      context.now,
    );
    if (leadPref) {
      reasons.push(`已匹配有效提醒偏好：提前 ${String(leadPref.value)} 分钟（${leadPref.scope}）`);
      if (!matchedMemoryIds.includes(leadPref.memoryId)) {
        matchedMemoryIds.push(leadPref.memoryId);
      }
    }
  }

  const importance = Number(Math.max(0, Math.min(1, score)).toFixed(3));
  const decision: ProactiveDecisionLevel =
    importance >= 0.8
      ? "act_plan"
      : importance >= 0.6
        ? "notify"
        : importance >= 0.35
          ? "digest"
          : "ignore";

  const plannedAction = planAction(event, decision, conflicts);
  return {
    eventId: event.id,
    importance,
    decision,
    reasons,
    matchedMemoryIds,
    conflicts,
    plannedAction,
  };
}

function planAction(
  event: ProactiveEvent,
  decision: ProactiveDecisionLevel,
  conflicts: readonly string[],
): ProactivePlannedAction {
  if (decision === "ignore") return { kind: "none" };
  if (decision === "digest") return { kind: "digest" };
  if (decision === "notify") {
    return { kind: "notify", title: event.title };
  }

  // decision === "act_plan"
  // Case A: Explicit interview invitation/reschedule with concrete slot & no conflict ->
  // prepare a T3-governed calendar proposal (requires explicit user approval, NEVER direct write!).
  const start = typeof event.payload.start === "string" ? event.payload.start : undefined;
  const end = typeof event.payload.end === "string" ? event.payload.end : undefined;
  const timeZone =
    typeof event.payload.timeZone === "string" ? event.payload.timeZone : "Asia/Shanghai";
  const action = typeof event.payload.action === "string" ? event.payload.action : undefined;

  if (
    event.type === "mail.interview_change" &&
    (action === "invite" || action === "reschedule") &&
    start &&
    end &&
    conflicts.length === 0
  ) {
    const ref = typeof event.payload.reference === "string" ? event.payload.reference : "";
    const company = typeof event.payload.company === "string" ? event.payload.company : "";
    const round = typeof event.payload.round === "string" ? event.payload.round : "";
    const title = [company, round, ref].filter(Boolean).join(" ") || event.title;
    return {
      kind: "prepare_action",
      title: `为「${title}」准备日历审批提案`,
      actionProposal: {
        kind: "calendar.create",
        data: {
          calendarId: "primary",
          title,
          start,
          end,
          allDay: false,
          timeZone,
          location: typeof event.payload.location === "string" ? event.payload.location : "",
          description: `由 Proactive Agent 根据邮件事件自动准备（待用户确认）。${event.summary}`,
          attendees: [],
        },
      },
    };
  }

  // Case B: Calendar conflict or preference violation -> delegate coordination/reschedule planning task.
  if (conflicts.length > 0) {
    return {
      kind: "delegate_task",
      taskKind: "agent",
      title: `处理日程冲突：${event.title}`,
      prompt: `主动感知到日程冲突或偏好违背：${conflicts.join("；")}。事件详情：${event.title}（${event.summary}）。请核对我的日历空闲时段，给出改期或调整建议，并在需要发邮件/改日历前准备待审批提案。`,
    };
  }

  // Case C: High-relevance discovery / media update -> delegate bounded research task.
  if (event.type === "feed.discovery") {
    return {
      kind: "delegate_task",
      taskKind: "feed",
      title: `主动研读：${event.title}`,
      prompt: `根据用户长期关注画像主动触发深度研读：${event.title}。请基于来源摘要整理核心要点与可执行建议。`,
    };
  }

  // Case D: Cancelled interview or high-priority mail/change -> delegate follow-up task.
  return {
    kind: "delegate_task",
    taskKind: "agent",
    title: `主动跟进：${event.title}`,
    prompt: `主动感知到高优事件「${event.title}」：${event.summary}。请检查相关日程、提醒与待办事项，整理下一步行动建议。`,
  };
}
