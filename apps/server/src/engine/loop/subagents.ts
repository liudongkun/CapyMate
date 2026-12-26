import type { AgentTask } from "../../../../../packages/domain/src/agent.ts";
import type { ToolDefinition } from "../../../../../packages/domain/src/chat.ts";
import { AppError } from "../../errors.ts";
import {
  type HandoffCard,
  type LeafSubagentProfile,
  MAX_SUBAGENT_DEPTH,
  type SubagentProfile,
  type SubagentRoleConfig,
} from "./types.ts";

/**
 * Declarative role registry: one shared loop runtime configured by tool allow-list,
 * role prompt, step budget, and delegation permission.
 */
export const SUBAGENT_ROLES: Record<SubagentProfile, SubagentRoleConfig> = {
  general: {
    label: "通用执行员",
    layer: 2,
    allowedTools: null,
    prompt:
      "Role: general worker subagent. Execute the delegated objective end-to-end inside this isolated loop (documents, PDFs, files, workspace, artifacts) and return a concise outcome summary.",
    maxSteps: 16,
    canDelegate: false,
    exposedToChat: true,
  },
  coordinator: {
    label: "协调者",
    layer: 2,
    allowedTools: new Set([
      "set_plan",
      "read_workspace",
      "read_mail_thread",
      "delegate_subtask",
      "save_artifact",
      "ask_user",
      "finish_task",
    ]),
    prompt:
      "Role: coordinator subagent. Break a complex objective into focused leaf subtasks using delegate_subtask (general, researcher, space_builder, or browser). Do not poll or wait for queued subtasks; summarize what was dispatched and call finish_task.",
    maxSteps: 12,
    canDelegate: true,
    exposedToChat: true,
  },
  researcher: {
    label: "深度研究",
    layer: 2,
    allowedTools: new Set([
      "set_plan",
      "search_web",
      "browse_web",
      "read_web",
      "save_artifact",
      "finish_task",
    ]),
    prompt:
      "Role: researcher subagent. Conduct deep research using public sources only, cite final URLs for key facts, keep intermediate noise out of the final report, and finish concisely.",
    maxSteps: 16,
    canDelegate: false,
    exposedToChat: true,
  },
  space_builder: {
    label: "空间构建器",
    layer: 2,
    allowedTools: new Set([
      "set_plan",
      "list_spaces",
      "create_space",
      "update_space",
      "save_artifact",
      "finish_task",
    ]),
    prompt:
      "Role: space_builder subagent. Build or refine persistent Creative Spaces cleanly and report only the saved space name and summary.",
    maxSteps: 14,
    canDelegate: false,
    exposedToChat: true,
  },
  browser: {
    label: "浏览器任务",
    layer: 2,
    allowedTools: new Set(["set_plan", "browse_web", "read_web", "save_artifact", "finish_task"]),
    prompt:
      "Role: browser subagent. Inspect public target web pages carefully (read-only; interactive login/checkout requires user takeover), report exact observed facts or blockers, and never claim unverified clicks.",
    maxSteps: 12,
    canDelegate: false,
    exposedToChat: true,
  },
  schedule: {
    label: "定时任务执行者",
    layer: 3,
    allowedTools: new Set([
      "set_plan",
      "read_workspace",
      "read_interviews",
      "search_web",
      "read_web",
      "save_artifact",
      "finish_task",
    ]),
    prompt:
      "Role: schedule runner (Layer 3). Execute one due delayed or recurring check concisely with read-only tools, saving or reporting only actionable updates.",
    maxSteps: 10,
    canDelegate: false,
    exposedToChat: false,
  },
  proactive: {
    label: "主动巡检",
    layer: 3,
    allowedTools: new Set([
      "read_workspace",
      "read_interviews",
      "search_web",
      "read_web",
      "save_artifact",
      "finish_task",
    ]),
    prompt:
      "Role: proactive patrol (Layer 3). Review mail, calendar, and goals read-only; surface only genuinely important changes and stay silent on noise. Never perform external writes.",
    maxSteps: 8,
    canDelegate: false,
    exposedToChat: false,
  },
};

export const LEAF_SUBAGENT_PROFILES: readonly LeafSubagentProfile[] = [
  "general",
  "researcher",
  "space_builder",
  "browser",
];

/** Derived allow-list map kept for compatibility with existing callers/tests. */
export const SUBAGENT_TOOL_ALLOWLIST: Record<SubagentProfile, ReadonlySet<string> | null> =
  Object.fromEntries(
    (Object.keys(SUBAGENT_ROLES) as SubagentProfile[]).map((key) => [
      key,
      SUBAGENT_ROLES[key].allowedTools,
    ]),
  ) as Record<SubagentProfile, ReadonlySet<string> | null>;

/** Profiles exposed directly to the main chat `delegate_task` tool. */
export function chatSubagentProfiles(): SubagentProfile[] {
  return (Object.keys(SUBAGENT_ROLES) as SubagentProfile[]).filter(
    (key) => SUBAGENT_ROLES[key].exposedToChat,
  );
}

export function getSubagentRole(profile: SubagentProfile): SubagentRoleConfig {
  return SUBAGENT_ROLES[profile];
}

export function resolveSubagentProfile(
  raw: unknown,
  options: { feedResearch?: boolean; schedule?: boolean } = {},
): SubagentProfile {
  if (options.schedule) return "schedule";
  if (options.feedResearch) return "researcher";
  if (typeof raw === "string" && Object.hasOwn(SUBAGENT_ROLES, raw)) {
    return raw as SubagentProfile;
  }
  return "general";
}

/** Reject recursive subagent spawning beyond MAX_SUBAGENT_DEPTH (2). */
export function assertSubagentDepth(parentDepth: number): number {
  const next = Math.max(0, Math.floor(parentDepth)) + 1;
  if (next > MAX_SUBAGENT_DEPTH) {
    throw new AppError(
      `Subagent nesting limit reached (max depth ${MAX_SUBAGENT_DEPTH}). Return your findings to the parent loop instead.`,
      422,
    );
  }
  return next;
}

/** Filter tools to the role allow-list and strip `delegate_subtask` unless `canDelegate` is true. */
export function selectSubagentTools(
  tools: ToolDefinition[],
  profile: SubagentProfile,
): ToolDefinition[] {
  const role = SUBAGENT_ROLES[profile];
  const filtered = role.allowedTools
    ? tools.filter((tool) => role.allowedTools?.has(tool.name))
    : tools;
  return role.canDelegate ? filtered : filtered.filter((tool) => tool.name !== "delegate_subtask");
}

export function subagentRolePrompt(profile: SubagentProfile): string {
  return SUBAGENT_ROLES[profile].prompt;
}

function compactSummary(text: string, maxLen = 240): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 1)}…`;
}

const STATUS_LABELS: Record<HandoffCard["status"], string> = {
  succeeded: "已完成",
  failed: "需处理",
  waiting_input: "待补充信息",
  cancelled: "已取消",
};

/**
 * Format a compact 3-line HandoffCard injected back into the main chat thread when
 * a Layer-2 subagent or Layer-3 schedule settles. Marks stale/cancelled runs explicitly.
 */
export function formatHandoffCard(
  task: AgentTask,
  options: { superseded?: boolean } = {},
): HandoffCard | null {
  if (
    task.status !== "succeeded" &&
    task.status !== "failed" &&
    task.status !== "waiting_input" &&
    task.status !== "cancelled"
  ) {
    return null;
  }
  const isSchedule = Boolean(task.input?.schedule);
  const profile: HandoffCard["profile"] = resolveSubagentProfile(task.input?.profile, {
    schedule: isSchedule,
    feedResearch: typeof task.input?.feedItemId === "string",
  });
  const shortId = task.id.slice(0, 8);
  const stale = task.status === "cancelled" || Boolean(options.superseded);
  const rawBody =
    task.status === "failed"
      ? task.error || "执行失败，请查看动态详情。"
      : task.status === "waiting_input"
        ? task.question || "需要你补充信息后继续。"
        : task.result || "任务已完成。";
  const summary = compactSummary(rawBody);
  const badge = stale ? `[已过期·仅供参考]` : `[${STATUS_LABELS[task.status]}]`;
  const kindLabel = isSchedule ? "定时回执" : `子任务回执 · ${profile}`;
  const text = `${badge} ${kindLabel} #${shortId}\n${task.title}\n→ ${summary}`;
  return {
    taskId: task.id,
    shortId,
    profile,
    title: task.title,
    status: task.status,
    summary,
    stale,
    text,
    dedupeKey: `handoff:${task.id}:${task.status}:${task.attempts}`,
  };
}
