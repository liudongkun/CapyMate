import type {
  PermissionTier,
  ProposalInput,
  ToolPolicyEntry,
} from "../../../../packages/domain/src/index.ts";
import { AppError } from "../errors.ts";

/**
 * Explicit capability and permission registry separating:
 * - read_only: safe inspection, no approval needed, output remains untrusted data
 * - local_write: local durable state mutations with CAS / idempotency
 * - external_write: high-risk writes to external providers, gated by ActionProposal review
 * - destructive: irreversible or delete external writes, requiring target version checks
 */
export const toolPermissionPolicies: readonly ToolPolicyEntry[] = [
  {
    name: "read_calendar",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Read overlapping calendar events within a bounded range",
  },
  {
    name: "search_mail",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Search connected mailbox summaries without mutating mail",
  },
  {
    name: "read_mail_thread",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Read bounded messages of a mailbox thread",
  },
  {
    name: "read_interviews",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Read reconciled interview arrangements and evidence",
  },
  {
    name: "recall_memory",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Recall layered memories under a strict token budget",
  },
  {
    name: "read_offloaded_output",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Read verbatim content of a previously cleared large tool result by offload ref",
  },
  {
    name: "wiki_search",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Search the optional personal LLM Wiki index and compiled Markdown pages",
  },
  {
    name: "wiki_read",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Read a validated Markdown page from the personal LLM Wiki",
  },
  {
    name: "wiki_lint",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Audit the personal LLM Wiki for broken links, orphan pages, and conflicts",
  },
  {
    name: "wiki_ingest",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description:
      "Save an immutable raw source into the personal LLM Wiki and compile Markdown topic pages",
  },
  {
    name: "search_web",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Query public web search without private user facts",
  },
  {
    name: "browse_web",
    tier: "read_only",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Inspect a public webpage in the isolated browser worker",
  },
  {
    name: "remember_fact",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat"],
    description: "Persist user-confirmed preferences with layered conflict reconciliation",
  },
  {
    name: "update_memory",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat"],
    description: "Self-edit an existing memory record by ID to correct outdated facts",
  },
  {
    name: "forget_memory",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat"],
    description: "Remove an obsolete or incorrect memory record by ID",
  },
  {
    name: "delegate_task",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat"],
    description: "Create a durable server-owned background task with idempotency key",
  },
  {
    name: "track_interview_mail",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Sync interview mail into local CAS-versioned interview book",
  },
  {
    name: "follow_feed_topics",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat"],
    description: "Persist followed discovery topics with CAS updates",
  },
  {
    name: "schedule_reminder",
    tier: "local_write",
    requiresApproval: false,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["chat", "worker"],
    description: "Create a durable one-shot or recurring scheduled task backed by TaskWorker",
  },
  {
    name: "email.send",
    tier: "external_write",
    requiresApproval: true,
    requiresVersionCheck: false,
    idempotent: true,
    allowedSurfaces: ["action_gate"],
    description: "Send an email via connected provider after explicit user approval",
  },
  {
    name: "calendar.create",
    tier: "external_write",
    requiresApproval: true,
    requiresVersionCheck: true,
    idempotent: true,
    allowedSurfaces: ["action_gate"],
    description: "Create an external calendar event bound to latest business resource version",
  },
  {
    name: "calendar.update",
    tier: "external_write",
    requiresApproval: true,
    requiresVersionCheck: true,
    idempotent: true,
    allowedSurfaces: ["action_gate"],
    description: "Update an external calendar event guarded by ETag/version and business state",
  },
  {
    name: "calendar.delete",
    tier: "destructive",
    requiresApproval: true,
    requiresVersionCheck: true,
    idempotent: true,
    allowedSurfaces: ["action_gate"],
    description: "Delete an external calendar event guarded by target version and confirmation",
  },
];

const policyByName = new Map(toolPermissionPolicies.map((entry) => [entry.name, entry]));

export function getToolPolicy(name: string): ToolPolicyEntry | undefined {
  return policyByName.get(name);
}

export function classifyActionTier(kind: ProposalInput["kind"]): PermissionTier {
  return policyByName.get(kind)?.tier ?? "external_write";
}

export function assertToolPermission(
  name: string,
  context: {
    surface: "chat" | "worker" | "action_gate";
    approved?: boolean;
  },
): ToolPolicyEntry {
  const policy = policyByName.get(name);
  if (!policy) {
    throw new AppError(`Tool or action "${name}" is not registered in governance policy.`, 403);
  }
  if (!policy.allowedSurfaces.includes(context.surface)) {
    throw new AppError(
      `Permission denied: "${name}" (${policy.tier}) cannot execute on surface "${context.surface}".`,
      403,
    );
  }
  if (policy.requiresApproval && !context.approved) {
    throw new AppError(
      `Permission denied: "${name}" (${policy.tier}) requires explicit user approval.`,
      403,
    );
  }
  return policy;
}

export function governancePolicySummary() {
  const byTier: Record<PermissionTier, string[]> = {
    read_only: [],
    local_write: [],
    external_write: [],
    destructive: [],
  };
  for (const entry of toolPermissionPolicies) {
    byTier[entry.tier].push(entry.name);
  }
  return {
    total: toolPermissionPolicies.length,
    byTier,
    policies: toolPermissionPolicies,
  };
}
