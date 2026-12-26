import type { Message, ToolDefinition } from "../../../../../packages/domain/src/chat.ts";

/** Supported declarative roles across Layer-2 subagents and Layer-3 background loops. */
export type SubagentProfile =
  | "general"
  | "coordinator"
  | "researcher"
  | "space_builder"
  | "browser"
  | "schedule"
  | "proactive";

/** Roles that Layer-2 `coordinator` may delegate to (leaf specialists only). */
export type LeafSubagentProfile = "general" | "researcher" | "space_builder" | "browser";

/** Single declarative config entry: same loop engine, different tools, prompt, and budget. */
export interface SubagentRoleConfig {
  label: string;
  layer: 2 | 3;
  /** Tool allow-list; `null` keeps the full worker set (excluding `delegate_subtask` unless `canDelegate`). */
  allowedTools: ReadonlySet<string> | null;
  prompt: string;
  maxSteps: number;
  canDelegate: boolean;
  /** Whether chat `delegate_task` may choose this role directly. */
  exposedToChat: boolean;
}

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
  profile: SubagentProfile;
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
