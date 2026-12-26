import { z } from "zod";
import type { AgentTask } from "../../../../../packages/domain/src/agent.ts";
import type { ScheduleSpec } from "./types.ts";

export const scheduleReminderSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(2000),
    delayMinutes: z.number().int().min(1).max(43_200).optional(),
    intervalMinutes: z.number().int().min(1).max(10_080).optional(),
    maxRuns: z.number().int().min(1).max(100).optional(),
    autoDeleteOnComplete: z.boolean().default(true),
    runWithModel: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.delayMinutes && !v.intervalMinutes) {
      ctx.addIssue({
        code: "custom",
        message: "Provide either delayMinutes (one-shot) or intervalMinutes (recurring).",
      });
    }
  });

export type ScheduleReminderInput = z.infer<typeof scheduleReminderSchema>;

export function buildScheduleSpec(
  raw: ScheduleReminderInput,
  id: string,
  now = Date.now(),
): ScheduleSpec {
  const input = scheduleReminderSchema.parse(raw);
  const mode = input.intervalMinutes ? "interval" : "once";
  const firstDelayMs = (input.delayMinutes ?? input.intervalMinutes ?? 1) * 60_000;
  return {
    id,
    title: input.title,
    prompt: input.prompt,
    mode,
    ...(input.intervalMinutes ? { intervalMinutes: input.intervalMinutes } : {}),
    maxRuns: mode === "once" ? 1 : (input.maxRuns ?? 12),
    runsCompleted: 0,
    autoDeleteOnComplete: input.autoDeleteOnComplete,
    nextRunAt: new Date(now + firstDelayMs).toISOString(),
  };
}

/**
 * Compute the next durable task state after one Layer-3 schedule tick fires.
 * One-shot or exhausted recurring schedules auto-complete cleanly (and trigger handoff).
 */
export function settleScheduleRun(
  task: AgentTask,
  summary: string,
  now = Date.now(),
): Partial<AgentTask> {
  const raw = (task.input?.schedule ?? {}) as Partial<ScheduleSpec>;
  const runsCompleted = (typeof raw.runsCompleted === "number" ? raw.runsCompleted : 0) + 1;
  const maxRuns = typeof raw.maxRuns === "number" ? raw.maxRuns : 1;
  const isDone = raw.mode !== "interval" || runsCompleted >= maxRuns;
  const intervalMs =
    typeof raw.intervalMinutes === "number" && raw.intervalMinutes > 0
      ? raw.intervalMinutes * 60_000
      : 60_000;

  if (isDone) {
    return {
      status: "succeeded",
      result: summary,
      input: {
        ...task.input,
        schedule: { ...raw, runsCompleted },
      },
      state: {
        ...task.state,
        scheduleCompleted: true,
        autoDeleted: raw.autoDeleteOnComplete !== false,
      },
      plan: task.plan.map((s) => ({ ...s, status: "succeeded" })),
    };
  }
  return {
    status: "scheduled",
    nextRunAt: new Date(now + intervalMs).toISOString(),
    result: summary,
    input: {
      ...task.input,
      schedule: { ...raw, runsCompleted },
    },
    state: {
      ...task.state,
      notice: {
        title: task.title,
        body: `${summary} (${runsCompleted}/${maxRuns})`,
        key: `schedule:${task.id}:${runsCompleted}`,
      },
    },
  };
}

/** Format local calendar date key (YYYY-MM-DD) and hour (0-23) in an IANA time zone. */
export function localDateAndHour(
  nowMs: number,
  timeZone = "Asia/Shanghai",
): { dateKey: string; hour: number } {
  const safeTz = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      return timeZone;
    } catch {
      return "Asia/Shanghai";
    }
  })();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const rawHour = Number(get("hour"));
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    hour: rawHour === 24 ? 0 : rawHour,
  };
}
