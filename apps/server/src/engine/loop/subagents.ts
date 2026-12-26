import type { AgentTask } from "../../../../../packages/domain/src/agent.ts";
import type { ToolDefinition } from "../../../../../packages/domain/src/chat.ts";
import { AppError } from "../../errors.ts";
import { type HandoffCard, MAX_SUBAGENT_DEPTH, type SubagentProfile } from "./types.ts";

const VALID_PROFILES = new Set<SubagentProfile>([
  "general",
  "researcher",
  "space_builder",
  "browser",
]);

/** Tool allow-lists isolating each Layer-2 subagent role. `null` keeps the full worker set. */
export const SUBAGENT_TOOL_ALLOWLIST: Record<SubagentProfile, ReadonlySet<string> | null> = {
  general: null,
  researcher: new Set([
    "set_plan",
    "search_web",
    "browse_web",
    "read_web",
    "save_artifact",
    "finish_task",
  ]),
  space_builder: new Set([
    "set_plan",
    "list_spaces",
    "create_space",
    "update_space",
    "save_artifact",
    "finish_task",
  ]),
  browser: new Set(["set_plan", "browse_web", "read_web", "save_artifact", "finish_task"]),
};

export function resolveSubagentProfile(
  raw: unknown,
  options: { feedResearch?: boolean } = {},
): SubagentProfile {
  if (options.feedResearch) return "researcher";
  if (typeof raw === "string" && VALID_PROFILES.has(raw as SubagentProfile)) {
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

/** Filter tools to the isolated allow-list for a given subagent role. */
export function selectSubagentTools(
  tools: ToolDefinition[],
  profile: SubagentProfile,
): ToolDefinition[] {
  const allow = SUBAGENT_TOOL_ALLOWLIST[profile];
  if (!allow) return tools;
  return tools.filter((tool) => allow.has(tool.name));
}

export function subagentRolePrompt(profile: SubagentProfile): string {
  switch (profile) {
    case "researcher":
      return "Role: researcher subagent. Gather public facts only, cite URLs, keep intermediate noise out of the final report, and finish concisely.";
    case "space_builder":
      return "Role: space_builder subagent. Build or refine persistent Creative Spaces cleanly and report only the saved space name and summary.";
    case "browser":
      return "Role: browser subagent. Inspect target web pages carefully, report exact observed facts or blockers, and never claim unverified clicks.";
    default:
      return "Role: general worker subagent. Execute the delegated objective end-to-end inside this isolated loop and return a concise outcome summary.";
  }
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
  const profile: HandoffCard["profile"] = isSchedule
    ? "schedule"
    : resolveSubagentProfile(task.input?.profile, {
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
