import { createHash } from "node:crypto";
import type { AgentTask } from "../../../../packages/domain/src/agent.ts";
import type { Message } from "../../../../packages/domain/src/chat.ts";
import {
  type AgentMemory,
  type CreateMemoryInput,
  createMemoryInputSchema,
  type MemoryContextBundle,
  type MemoryEntityRef,
  type MemoryLayer,
  type NormalizedMemory,
  type ResolvedPreference,
} from "../../../../packages/domain/src/memory.ts";
import type { Config } from "../config.ts";
import type { Store } from "../db.ts";
import { AppError } from "../errors.ts";
import { buildMemoryContext, projectTaskToMemory } from "./context-builder.ts";
import { type CompleteJsonFn, extractMemories, normalizeMemoryRecord } from "./extractor.ts";
import { hasImplicitMemoryCue, stripTurnDecorations } from "./implicit.ts";
import { reconcileMemory, resolveEffectivePreference } from "./reconciler.ts";
import { type EmbeddingConfig, embeddingConfigFromEnv, fetchEmbedding } from "./tokens.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const activeTaskStatuses = new Set(["running", "waiting_input", "waiting_approval", "scheduled"]);

export interface RememberOptions {
  id?: string;
  now?: number;
  useModel?: boolean;
  complete?: CompleteJsonFn;
}

export interface RememberResult {
  memory: NormalizedMemory;
  memories: NormalizedMemory[];
  actions: Array<"insert" | "reinforce" | "supersede">;
  supersededIds: string[];
  extractionMethod: "llm" | "deterministic";
}

export class MemoryService {
  private readonly embeddingConfig: EmbeddingConfig | null;

  constructor(
    private readonly db: Store,
    private readonly config: Config,
    options: { embeddingConfig?: EmbeddingConfig | null } = {},
  ) {
    this.embeddingConfig =
      options.embeddingConfig !== undefined ? options.embeddingConfig : embeddingConfigFromEnv();
  }

  async list(
    owner: string,
    options: { includeSuperseded?: boolean; layer?: MemoryLayer } = {},
  ): Promise<NormalizedMemory[]> {
    const raw = await this.db.list<AgentMemory>(owner, "memories");
    return raw.map(normalizeMemoryRecord).filter((item) => {
      if (!options.includeSuperseded && item.status !== "active") return false;
      if (options.layer && item.layer !== options.layer) return false;
      return true;
    });
  }

  async remember(
    owner: string,
    rawInput: CreateMemoryInput,
    options: RememberOptions = {},
  ): Promise<RememberResult> {
    const input = createMemoryInputSchema.parse(rawInput);
    const now = options.now ?? Date.now();
    const useModel =
      options.useModel ?? (this.config.agentBackend === "model" && Boolean(this.config.model));

    const { candidates, method } = await extractMemories(input.text, {
      model: this.config.model,
      useModel,
      complete: options.complete,
      hints: {
        layer: input.layer,
        scope: input.scope,
        importance: input.importance,
        preference: input.preference,
        entity: input.entity,
        taskId: input.taskId,
        tags: input.tags,
        expiresAt: input.expiresAt,
      },
    });

    const existing = await this.db.list<AgentMemory>(owner, "memories");
    const working = [...existing];
    const persisted: NormalizedMemory[] = [];
    const actions: Array<"insert" | "reinforce" | "supersede"> = [];
    const supersededIds: string[] = [];

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const embedded = await fetchEmbedding(candidate.text, this.embeddingConfig);
      const outcome = reconcileMemory(working, candidate, {
        id: i === 0 ? options.id : undefined,
        source: input.source ?? "You",
        now,
        embedding: embedded?.vector,
        embeddingModel: embedded?.model,
      });

      for (const old of outcome.superseded) {
        await this.db.put(owner, "memories", old);
        supersededIds.push(old.id);
        const idx = working.findIndex((item) => item.id === old.id);
        if (idx >= 0) working[idx] = old;
      }

      await this.db.put(owner, "memories", outcome.record);
      const idx = working.findIndex((item) => item.id === outcome.record.id);
      if (idx >= 0) working[idx] = outcome.record;
      else working.push(outcome.record);

      persisted.push(outcome.record);
      actions.push(outcome.action);
    }

    return {
      memory: persisted[0],
      memories: persisted,
      actions,
      supersededIds,
      extractionMethod: method,
    };
  }

  async update(
    owner: string,
    id: string,
    patch: { text: string; source?: string },
    now = Date.now(),
  ): Promise<NormalizedMemory> {
    const existing = await this.db.get<AgentMemory>(owner, "memories", id);
    if (!existing) throw new AppError("Memory not found", 404);
    const extracted = (
      await extractMemories(patch.text, {
        useModel: false,
      })
    ).candidates[0];
    const embedded = await fetchEmbedding(patch.text, this.embeddingConfig);
    const updated: NormalizedMemory = {
      ...normalizeMemoryRecord(existing),
      text: patch.text,
      source: patch.source ?? existing.source,
      updatedAt: new Date(now).toISOString(),
      layer: extracted.layer,
      scope: extracted.scope,
      importance: extracted.importance,
      preference: extracted.preference,
      entity: extracted.entity,
      tags: extracted.tags,
      ...(embedded ? { embedding: embedded.vector, embeddingModel: embedded.model } : {}),
    };
    await this.db.put(owner, "memories", updated);
    return updated;
  }

  async forget(owner: string, id: string): Promise<void> {
    if (!(await this.db.take(owner, "memories", id))) throw new AppError("Memory not found", 404);
  }

  /**
   * Automatic post-turn implicit memory extraction (Mem0 / ChatGPT Memory pattern).
   * Gated by `hasImplicitMemoryCue` and deduplicated by `turnKey` so greetings,
   * pure queries, and replayed turns never waste tokens or pollute memory.
   */
  async extractImplicitFromTurn(
    owner: string,
    rawUserText: string,
    options: { turnKey?: string; source?: string; now?: number; useModel?: boolean } = {},
  ): Promise<{ extracted: boolean; memoryIds: string[] }> {
    const cleaned = stripTurnDecorations(rawUserText);
    if (!hasImplicitMemoryCue(cleaned)) {
      return { extracted: false, memoryIds: [] };
    }
    const receiptId = options.turnKey ? hash(`implicit-turn:${options.turnKey}`) : undefined;
    if (receiptId) {
      const seen = await this.db.get<{ id: string; memoryIds: string[] }>(
        owner,
        "memory-turn-extractions",
        receiptId,
      );
      if (seen) return { extracted: false, memoryIds: seen.memoryIds };
    }

    const result = await this.remember(
      owner,
      { text: cleaned, source: options.source ?? "Inferred from conversation" },
      { now: options.now, useModel: options.useModel },
    );
    const memoryIds = result.memories.map((m) => m.id);
    if (receiptId) {
      await this.db.insertIfAbsent(owner, "memory-turn-extractions", {
        id: receiptId,
        memoryIds,
        createdAt: new Date(options.now ?? Date.now()).toISOString(),
      });
    }
    return { extracted: memoryIds.length > 0, memoryIds };
  }

  /**
   * Pre-Compaction Memory Flush Hook (OpenClaw / Claude Code pattern):
   * Mines durable preferences, constraints, and entity exceptions out of turns
   * about to be compressed into a rolling summary so critical facts are never lost.
   */
  async flushBeforeCompaction(
    owner: string,
    messages: readonly Message[],
    options: { threadId: string; now?: number; useModel?: boolean },
  ): Promise<string[]> {
    const flushedIds: string[] = [];
    for (const msg of messages) {
      if (msg.role !== "user" || typeof msg.content !== "string") continue;
      const res = await this.extractImplicitFromTurn(owner, msg.content, {
        turnKey: `precompact:${options.threadId}:${msg.id}`,
        source: "Pre-compaction memory flush",
        now: options.now,
        useModel: options.useModel,
      });
      flushedIds.push(...res.memoryIds);
    }
    return [...new Set(flushedIds)];
  }

  /**
   * Synchronize a delegated task's durable working state into the `task_state` memory layer.
   * Terminal tasks are archived automatically so they do not clutter active context.
   */
  async syncTaskState(owner: string, task: AgentTask, now = Date.now()): Promise<void> {
    const memoryId = hash(`task-state:${task.id}`);
    const existing = await this.db.get<AgentMemory>(owner, "memories", memoryId);
    if (!activeTaskStatuses.has(task.status)) {
      if (existing && existing.status !== "archived") {
        await this.db.put(owner, "memories", {
          ...normalizeMemoryRecord(existing),
          status: "archived",
          updatedAt: new Date(now).toISOString(),
        });
      }
      return;
    }
    const projected = projectTaskToMemory(task);
    const record: NormalizedMemory = {
      ...projected,
      id: memoryId,
      createdAt: existing?.createdAt ?? projected.createdAt,
      updatedAt: new Date(now).toISOString(),
      lastAccessedAt: new Date(now).toISOString(),
    };
    await this.db.put(owner, "memories", record);
  }

  async resolvePreference(
    owner: string,
    key: string,
    targetEntity?: MemoryEntityRef,
    now = Date.now(),
  ): Promise<ResolvedPreference | null> {
    const memories = await this.db.list<AgentMemory>(owner, "memories");
    return resolveEffectivePreference(memories, key, targetEntity, now);
  }

  async buildContext(
    owner: string,
    options: {
      query: string;
      entity?: MemoryEntityRef;
      maxTokens?: number;
      minScore?: number;
      includeLiveTasks?: boolean;
      touchAccessed?: boolean;
      now?: number;
    },
  ): Promise<MemoryContextBundle> {
    const now = options.now ?? Date.now();
    const [memories, tasks, queryEmbed] = await Promise.all([
      this.db.list<AgentMemory>(owner, "memories"),
      options.includeLiveTasks === false
        ? Promise.resolve<AgentTask[]>([])
        : this.db.list<AgentTask>(owner, "tasks"),
      fetchEmbedding(options.query, this.embeddingConfig),
    ]);

    const bundle = buildMemoryContext(memories, {
      query: options.query,
      queryEmbedding: queryEmbed?.vector,
      entity: options.entity,
      activeTasks: tasks,
      maxTokens: options.maxTokens,
      minScore: options.minScore,
      now,
    });

    if (options.touchAccessed) {
      const accessedAt = new Date(now).toISOString();
      const recalled = [...bundle.profile, ...bundle.episodic, ...bundle.taskState];
      await Promise.all(
        recalled
          .filter((item) => !item.memory.id.startsWith("live-task:"))
          .map((item) =>
            this.db.compareAndSwap(
              owner,
              "memories",
              item.memory.id,
              {},
              { lastAccessedAt: accessedAt },
            ),
          ),
      );
    }

    return bundle;
  }
}
