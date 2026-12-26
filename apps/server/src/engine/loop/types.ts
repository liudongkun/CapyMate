import type { TaskBrief } from "../../../../../packages/domain/src/agent.ts";
import type { Message, ToolDefinition } from "../../../../../packages/domain/src/chat.ts";

export type { TaskBrief };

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
  /** Whether `finish_task` requires at least one evidence item or recorded task evidence. */
  requiresEvidence: boolean;
}

/** Lightweight pointer stored inside `task.input.fork` (keeps `GET /api/agent` fast). */
export interface ForkPointer {
  forkId: string;
  threadId: string;
  capturedAt: string;
  messageCount: number;
  estimatedTokens: number;
  compacted: boolean;
  truncated: boolean;
}

/** Immutable snapshot of the parent's active (compacted) context at spawn time. */
export interface ForkSnapshot extends ForkPointer {
  id: string;
  compactionAnchorId?: string;
  messages: Array<{
    role: Message["role"];
    content: string;
    name?: string;
  }>;
}

/** Structured completion report returned by `finish_task` and reviewed by the main brain. */
export interface TaskReport {
  summary: string;
  evidence: string[];
  unresolved: string[];
  doneCriteria?: string[];
}

export type CompletionGateResult = { ok: true; report: TaskReport } | { ok: false; reason: string };

export interface WrapToolsOptions {
  /** Tools explicitly safe to execute concurrently within a single model turn. */
  parallelSafe?: ReadonlySet<string>;
  /**
   * Runtime allow-list for KV-Cache-preserving forks: keeps tool schemas identical
   * across parent/child while deterministically blocking disallowed calls before execution.
   */
  allowedTools?: ReadonlySet<string> | null;
  /** Role name included in runtime permission error messages. */
  roleLabel?: string;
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

/** Streaming fan-in progress across siblings sharing a `parentTaskId` or `fanoutGroupId`. */
export interface SiblingProgress {
  groupId: string;
  groupKind: "coordinator" | "turn";
  parentTitle?: string;
  total: number;
  settled: number;
  pending: number;
  allSettled: boolean;
  siblings: Array<{
    shortId: string;
    profile: string;
    title: string;
    status: string;
    summary?: string;
    unresolvedCount: number;
  }>;
}

export interface HandoffCard {
  taskId: string;
  shortId: string;
  profile: SubagentProfile;
  title: string;
  status: "succeeded" | "failed" | "waiting_input" | "cancelled";
  summary: string;
  evidenceCount?: number;
  unresolved?: string[];
  doneCriteria?: string[];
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
