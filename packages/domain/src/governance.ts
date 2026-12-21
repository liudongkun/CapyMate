import { z } from "zod";

export const permissionTierSchema = z.enum([
  "read_only",
  "local_write",
  "external_write",
  "destructive",
]);
export type PermissionTier = z.infer<typeof permissionTierSchema>;

export const actionResourceGuardSchema = z.object({
  kind: z.enum(["interview", "calendar_event"]),
  resourceId: z.string().trim().min(1).max(200),
  reference: z.string().trim().min(1).max(160).optional(),
  expectedVersion: z.union([z.number().int().nonnegative(), z.string().min(1).max(200)]),
  expectedStart: z.string().min(1).max(120).optional(),
  expectedStatus: z.string().min(1).max(80).optional(),
});
export type ActionResourceGuard = z.infer<typeof actionResourceGuardSchema>;

export interface ActionReconciliation {
  checkedAt: string;
  outcome: "confirmed_applied" | "confirmed_not_applied" | "still_unknown";
  detail: string;
  externalId?: string;
}

export interface ToolPolicyEntry {
  name: string;
  tier: PermissionTier;
  requiresApproval: boolean;
  requiresVersionCheck: boolean;
  idempotent: boolean;
  allowedSurfaces: readonly ("chat" | "worker" | "action_gate")[];
  description: string;
}
