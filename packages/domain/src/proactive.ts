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
