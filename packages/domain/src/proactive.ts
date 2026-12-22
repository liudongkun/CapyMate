import { z } from "zod";
import { type MemoryEntityRef, memoryEntityRefSchema } from "./memory.ts";

export const proactiveEventSourceSchema = z.enum(["mail", "feed", "calendar", "monitor"]);
export type ProactiveEventSource = z.infer<typeof proactiveEventSourceSchema>;

export const proactiveTriggerSchema = z.enum(["event_push", "scheduled_poll"]);
export type ProactiveTrigger = z.infer<typeof proactiveTriggerSchema>;

export const proactiveEventTypeSchema = z.enum([
  "mail.received",
  "mail.interview_change",
  "feed.discovery",
  "calendar.created",
  "calendar.updated",
  "calendar.deleted",
  "calendar.conflict",
  "monitor.changed",
]);
export type ProactiveEventType = z.infer<typeof proactiveEventTypeSchema>;

export const proactiveDecisionLevelSchema = z.enum(["ignore", "digest", "notify", "act_plan"]);
export type ProactiveDecisionLevel = z.infer<typeof proactiveDecisionLevelSchema>;

export interface ProactiveEvent {
  id: string;
  source: ProactiveEventSource;
  type: ProactiveEventType;
  trigger: ProactiveTrigger;
  fingerprint: string;
  title: string;
  summary: string;
  occurredAt: string;
  receivedAt: string;
  entity?: MemoryEntityRef;
  payload: Record<string, unknown>;
}

export interface ProactivePlannedAction {
  kind: "none" | "digest" | "notify" | "delegate_task" | "prepare_action";
  title?: string;
  prompt?: string;
  taskKind?: "agent" | "interview" | "feed" | "plan";
  actionProposal?: {
    kind: "calendar.create" | "calendar.update" | "email.send";
    data: Record<string, unknown>;
  };
}

export interface ProactiveTriageResult {
  eventId: string;
  importance: number;
  decision: ProactiveDecisionLevel;
  reasons: string[];
  matchedMemoryIds: string[];
  conflicts: string[];
  plannedAction: ProactivePlannedAction;
}

export interface ProactiveDispatchRecord {
  id: string;
  event: ProactiveEvent;
  triage: ProactiveTriageResult;
  status: "ignored" | "digested" | "notified" | "planned" | "proposed";
  notificationId?: string;
  taskId?: string;
  actionId?: string;
  processedAt: string;
}

export interface ProactiveDigestItem {
  eventId: string;
  fingerprint: string;
  source: ProactiveEventSource;
  title: string;
  summary: string;
  importance: number;
  occurredAt: string;
}

export interface CalendarSnapshotEntry {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string;
  version: string;
}

export interface ProactiveLoopState {
  id: string;
  revision: number;
  enabled: boolean;
  intervalMinutes: number;
  lastRunAt?: string;
  lastBriefingDate?: string;
  nextRunAt?: string | null;
  seenFingerprints: string[];
  mailCursorIds: string[];
  feedCursorIds: string[];
  calendarSnapshot: Record<string, CalendarSnapshotEntry>;
  digestQueue: ProactiveDigestItem[];
}

export const pushProactiveEventSchema = z.object({
  source: proactiveEventSourceSchema,
  type: proactiveEventTypeSchema,
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(2000).default(""),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  fingerprint: z.string().trim().min(1).max(200).optional(),
  entity: memoryEntityRefSchema.optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type PushProactiveEventInput = z.infer<typeof pushProactiveEventSchema>;

export const proactiveScheduleSchema = z.object({
  enabled: z.boolean(),
  intervalMinutes: z.number().int().min(1).max(1440).default(5),
});
export type ProactiveScheduleInput = z.infer<typeof proactiveScheduleSchema>;

export const proactiveWebhookProviderSchema = z.enum(["feishu", "wecom", "dingtalk", "generic"]);
export type ProactiveWebhookProvider = z.infer<typeof proactiveWebhookProviderSchema>;

export const proactiveMinLevelSchema = z.enum(["digest", "notify", "act_plan"]);
export type ProactiveMinLevel = z.infer<typeof proactiveMinLevelSchema>;

export const proactiveQuietHoursSchema = z.object({
  enabled: z.boolean().default(true),
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(0).max(23),
  timeZone: z.string().trim().min(1).max(80).default("Asia/Shanghai"),
  allowCriticalBreakthrough: z.boolean().default(true),
});
export type ProactiveQuietHours = z.infer<typeof proactiveQuietHoursSchema>;

export const proactiveChannelInputSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(120),
  provider: proactiveWebhookProviderSchema,
  webhookUrl: z.url({ protocol: /^https?$/ }).max(2048),
  secret: z.string().trim().max(512).optional(),
  enabled: z.boolean().default(true),
  minLevel: proactiveMinLevelSchema.default("notify"),
  quietHours: proactiveQuietHoursSchema.optional(),
});
export type ProactiveChannelInput = z.infer<typeof proactiveChannelInputSchema>;

export interface ProactiveChannelSummary {
  id: string;
  name: string;
  provider: ProactiveWebhookProvider;
  webhookHost: string;
  webhookUrlMasked: string;
  hasSecret: boolean;
  enabled: boolean;
  minLevel: ProactiveMinLevel;
  quietHours?: ProactiveQuietHours;
  createdAt: string;
  updatedAt: string;
}

export interface ProactiveDeliveryRecord {
  id: string;
  dedupKey: string;
  channelId: string;
  channelName: string;
  provider: ProactiveWebhookProvider;
  title: string;
  decision: ProactiveDecisionLevel;
  importance: number;
  status: "sent" | "failed" | "suppressed_quiet_hours" | "skipped_level";
  httpStatus?: number;
  error?: string;
  sentAt: string;
}
