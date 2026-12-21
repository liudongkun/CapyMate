import { randomUUID } from "node:crypto";
import type {
  AgentMemory,
  MemoryEntityRef,
  NormalizedMemory,
  ResolvedPreference,
} from "../../../../packages/domain/src/memory.ts";
import { type MemoryCandidate, normalizeMemoryRecord } from "./extractor.ts";
import { normalizeText } from "./tokens.ts";

export interface ReconcileResult {
  action: "insert" | "reinforce" | "supersede";
  record: NormalizedMemory;
  superseded: NormalizedMemory[];
}

function entitySignature(entity?: MemoryEntityRef): string {
  if (!entity) return "";
  return JSON.stringify([
    entity.kind,
    entity.id ? normalizeText(entity.id) : "",
    entity.reference ? normalizeText(entity.reference) : "",
    entity.company ? normalizeText(entity.company) : "",
    entity.round ? normalizeText(entity.round) : "",
  ]);
}

/**
 * Returns match specificity (>0) when `memoryEntity` applies to `target`, or 0 when unrelated.
 * Higher specificity wins during preference resolution:
 * - 4: exact id or reference match
 * - 3: company + round match
 * - 2: company-only match (when memory did not pin a different round/reference)
 */
export function entityMatchSpecificity(
  memoryEntity: MemoryEntityRef | undefined,
  target: MemoryEntityRef | undefined,
): number {
  if (!memoryEntity || !target) return 0;
  if (
    memoryEntity.kind !== "general" &&
    target.kind !== "general" &&
    memoryEntity.kind !== target.kind
  )
    return 0;

  if (memoryEntity.id) {
    if (!target.id) return 0;
    return normalizeText(memoryEntity.id) === normalizeText(target.id) ? 4 : 0;
  }
  if (memoryEntity.reference) {
    if (!target.reference) return 0;
    return normalizeText(memoryEntity.reference) === normalizeText(target.reference) ? 4 : 0;
  }
  if (memoryEntity.company && memoryEntity.round) {
    if (!target.company || !target.round) return 0;
    return normalizeText(memoryEntity.company) === normalizeText(target.company) &&
      normalizeText(memoryEntity.round) === normalizeText(target.round)
      ? 3
      : 0;
  }
  if (memoryEntity.company && !memoryEntity.round) {
    if (!target.company) return 0;
    return normalizeText(memoryEntity.company) === normalizeText(target.company) ? 2 : 0;
  }
  if (memoryEntity.round && !memoryEntity.company) {
    if (!target.round) return 0;
    return normalizeText(memoryEntity.round) === normalizeText(target.round) ? 2 : 0;
  }
  return 0;
}

function sameConflictTarget(existing: NormalizedMemory, candidate: MemoryCandidate): boolean {
  if (!existing.preference || !candidate.preference) return false;
  if (existing.preference.key !== candidate.preference.key) return false;
  if (existing.scope !== candidate.scope) return false;
  if (candidate.scope === "global") return true;
  if (candidate.scope === "entity") {
    return (
      entitySignature(existing.entity) === entitySignature(candidate.entity) ||
      entityMatchSpecificity(existing.entity, candidate.entity) >= 3
    );
  }
  if (candidate.scope === "task") {
    return Boolean(existing.taskId && candidate.taskId && existing.taskId === candidate.taskId);
  }
  return false;
}

/**
 * Pure conflict reconciliation for layered memories:
 * 1. Exact text or identical preference+scope+entity -> reinforce existing active memory.
 * 2. Same preference key within the SAME scope/entity but different value -> supersede old record(s)
 *    with a traceable `supersededBy` / `supersedes` chain.
 * 3. Different scopes (e.g. global profile default vs entity-scoped episodic exception) NEVER overwrite
 *    each other; they coexist cleanly and are resolved by precedence at read time.
 */
export function reconcileMemory(
  existingRaw: readonly AgentMemory[],
  candidate: MemoryCandidate,
  options: {
    id?: string;
    source: string;
    now: number;
    embedding?: number[];
    embeddingModel?: string;
  },
): ReconcileResult {
  const timestamp = new Date(options.now).toISOString();
  const active = existingRaw.map(normalizeMemoryRecord).filter((item) => item.status === "active");

  // 1. Check for reinforcement (same normalized text, or same preference key/value/scope/entity).
  const candidateTextNorm = normalizeText(candidate.text);
  const duplicate = active.find((item) => {
    if (normalizeText(item.text) === candidateTextNorm && item.layer === candidate.layer)
      return true;
    if (
      sameConflictTarget(item, candidate) &&
      item.preference?.value === candidate.preference?.value
    )
      return true;
    return false;
  });

  if (duplicate) {
    const reinforced: NormalizedMemory = {
      ...duplicate,
      updatedAt: timestamp,
      lastAccessedAt: timestamp,
      importance: Math.max(duplicate.importance, candidate.importance),
      confidence: Math.min(1, Math.max(duplicate.confidence, candidate.confidence) + 0.05),
      reinforcementCount: duplicate.reinforcementCount + 1,
      tags: [...new Set([...duplicate.tags, ...candidate.tags])],
      embedding: options.embedding ?? duplicate.embedding,
      embeddingModel: options.embeddingModel ?? duplicate.embeddingModel,
    };
    return { action: "reinforce", record: reinforced, superseded: [] };
  }

  // 2. Check for conflicting active records in the same scope & entity (or same task_state taskId).
  const conflicts = active.filter((item) => {
    if (candidate.layer === "task_state" && candidate.taskId) {
      return item.layer === "task_state" && item.taskId === candidate.taskId;
    }
    return sameConflictTarget(item, candidate);
  });

  const newId = options.id ?? randomUUID();
  const nextRecord: NormalizedMemory = {
    id: newId,
    text: candidate.text,
    source: options.source,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastAccessedAt: timestamp,
    layer: candidate.layer,
    scope: candidate.scope,
    status: "active",
    importance: candidate.importance,
    confidence: candidate.confidence,
    reinforcementCount: 1,
    preference: candidate.preference,
    entity: candidate.entity,
    taskId: candidate.taskId,
    tags: candidate.tags,
    ...(conflicts.length ? { supersedes: conflicts.map((item) => item.id) } : {}),
    ...(candidate.expiresAt ? { expiresAt: candidate.expiresAt } : {}),
    ...(options.embedding
      ? { embedding: options.embedding, embeddingModel: options.embeddingModel }
      : {}),
  };

  if (conflicts.length > 0) {
    const superseded = conflicts.map<NormalizedMemory>((item) => ({
      ...item,
      status: "superseded",
      supersededBy: newId,
      updatedAt: timestamp,
    }));
    return { action: "supersede", record: nextRecord, superseded };
  }

  return { action: "insert", record: nextRecord, superseded: [] };
}

/**
 * Resolve the effective preference value for a given preference key and optional target entity.
 * Strict precedence:
 *   entity-scoped episodic exception (by specificity, then recency)
 *   > global profile default (by recency)
 */
export function resolveEffectivePreference(
  memoriesRaw: readonly AgentMemory[],
  key: string,
  targetEntity?: MemoryEntityRef,
  now = Date.now(),
): ResolvedPreference | null {
  const active = memoriesRaw.map(normalizeMemoryRecord).filter((item) => {
    if (item.status !== "active") return false;
    if (item.expiresAt && Date.parse(item.expiresAt) <= now) return false;
    return item.preference?.key === key;
  });

  if (!active.length) return null;

  const ranked: Array<{ memory: NormalizedMemory; specificity: number; ts: number }> = [];
  for (const memory of active) {
    const ts = Date.parse(memory.updatedAt || memory.createdAt) || 0;
    if (memory.scope === "entity") {
      const specificity = entityMatchSpecificity(memory.entity, targetEntity);
      if (specificity > 0) ranked.push({ memory, specificity: specificity + 10, ts });
      continue;
    }
    if (memory.scope === "global" || memory.layer === "profile") {
      ranked.push({ memory, specificity: 1, ts });
    }
  }

  if (!ranked.length) return null;
  ranked.sort((a, b) => b.specificity - a.specificity || b.ts - a.ts);
  const winner = ranked[0].memory;
  if (!winner.preference) return null;

  return {
    key: winner.preference.key,
    value: winner.preference.value,
    unit: winner.preference.unit,
    layer: winner.layer,
    scope: winner.scope,
    memoryId: winner.id,
    sourceText: winner.text,
  };
}
