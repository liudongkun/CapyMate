import { z } from "zod";

export const memoryLayerSchema = z.enum(["profile", "episodic", "task_state"]);
export type MemoryLayer = z.infer<typeof memoryLayerSchema>;

export const memoryScopeSchema = z.enum(["global", "entity", "session", "task"]);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;

export const memoryStatusSchema = z.enum(["active", "superseded", "archived"]);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;

export const memoryEntityRefSchema = z.object({
  kind: z.enum(["interview", "task", "goal", "space", "topic", "general"]).default("general"),
  id: z.string().trim().min(1).max(200).optional(),
  reference: z.string().trim().min(1).max(160).optional(),
  company: z.string().trim().min(1).max(160).optional(),
  round: z.string().trim().min(1).max(80).optional(),
  label: z.string().trim().min(1).max(200).optional(),
});
export type MemoryEntityRef = z.infer<typeof memoryEntityRefSchema>;

export const memoryPreferenceSchema = z.object({
  key: z.string().trim().min(1).max(120),
  value: z.union([z.string().max(400), z.number().finite(), z.boolean()]),
  unit: z.string().trim().min(1).max(40).optional(),
});
export type MemoryPreference = z.infer<typeof memoryPreferenceSchema>;

export interface AgentMemory {
  id: string;
  text: string;
  source: string;
  createdAt: string;
  updatedAt?: string;
  lastAccessedAt?: string;
  layer?: MemoryLayer;
  scope?: MemoryScope;
  status?: MemoryStatus;
  importance?: number;
  confidence?: number;
  reinforcementCount?: number;
  preference?: MemoryPreference;
  entity?: MemoryEntityRef;
  taskId?: string;
  tags?: string[];
  supersededBy?: string;
  supersedes?: string[];
  expiresAt?: string;
  embedding?: number[];
  embeddingModel?: string;
}

export interface NormalizedMemory extends AgentMemory {
  updatedAt: string;
  lastAccessedAt: string;
  layer: MemoryLayer;
  scope: MemoryScope;
  status: MemoryStatus;
  importance: number;
  confidence: number;
  reinforcementCount: number;
  tags: string[];
}

export interface ScoredMemory {
  memory: NormalizedMemory;
  score: number;
  relevance: number;
  recency: number;
  importance: number;
  entityMatch: boolean;
  estimatedTokens: number;
  retrievalMethod: "hybrid" | "lexical" | "vector";
}

export interface ContextBuildTrace {
  query: string;
  maxTokens: number;
  usedTokens: number;
  candidateCount: number;
  includedCount: number;
  droppedCount: number;
  supersededSkipped: number;
  byLayer: Record<MemoryLayer, { count: number; tokens: number }>;
  retrievalMode: "hybrid" | "lexical";
}

export interface MemoryContextBundle {
  profile: ScoredMemory[];
  episodic: ScoredMemory[];
  taskState: ScoredMemory[];
  promptBlock: string;
  trace: ContextBuildTrace;
}

export interface ResolvedPreference {
  key: string;
  value: string | number | boolean;
  unit?: string;
  layer: MemoryLayer;
  scope: MemoryScope;
  memoryId: string;
  sourceText: string;
}

export const createMemoryInputSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  source: z.string().trim().min(1).max(200).optional(),
  layer: memoryLayerSchema.optional(),
  scope: memoryScopeSchema.optional(),
  importance: z.number().min(0).max(1).optional(),
  preference: memoryPreferenceSchema.optional(),
  entity: memoryEntityRefSchema.optional(),
  taskId: z.string().trim().min(1).max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type CreateMemoryInput = z.infer<typeof createMemoryInputSchema>;
