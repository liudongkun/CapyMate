import type { Message, ToolDefinition } from "../../../../../packages/domain/src/chat.ts";

/** Supported isolated roles for Layer-2 delegated subagent loops. */
export type SubagentProfile = "general" | "researcher" | "space_builder" | "browser";

/** Hard recursion ceiling preventing unbounded subagent spawning. */
export const MAX_SUBAGENT_DEPTH = 2;

export interface LoopGuardOptions {
  /** Number of identical (tool, args) calls allowed before intercepting. */
  maxRepeat?: number;
  /** Consecutive intercepted calls before forcing the loop to stop. */
  maxBlocks?: number;
}

export interface LoopGuard {
  /** Check whether a tool call may run; returns a block reason when intercepted. */
  check(toolName: string, args: unknown): { allowed: true } | { allowed: false; reason: string };
  /** Called by agentLoopStrategy between turns to stop runaway loops. */
  canContinue(): boolean;
  /** Snapshot stats for logging/evals. */
  stats(): { totalCalls: number; blockedCalls: number };
}

export interface HandoffCard {
  taskId: string;
  shortId: string;
  profile: SubagentProfile | "schedule";
  title: string;
  status: "succeeded" | "failed" | "waiting_input" | "cancelled";
  summary: string;
  stale: boolean;
  text: string;
  dedupeKey: string;
}

export interface ScheduleSpec {
  id: string;
  title: string;
  prompt: string;
  mode: "once" | "interval";
  intervalMinutes?: number;
  maxRuns?: number;
  runsCompleted: number;
  autoDeleteOnComplete: boolean;
  nextRunAt: string;
}

export interface LoopRunOptions {
  messages: readonly Message[];
  contextParts?: Array<{ description: string; value: string }>;
  appState?: unknown;
  tools: ToolDefinition[];
  parallelSafe?: ReadonlySet<string>;
}
