import { z } from "zod";

export const evalSuiteIdSchema = z.enum([
  "b1_baseline",
  "t2_memory",
  "t3_governance",
  "p1_proactive",
  "l2_localization",
  "c1_kvcache",
  "c2_compaction",
  "p2_e2e",
  "l3_live_deepseek",
  "tool_trajectory",
  "redteam_injection",
]);
export type EvalSuiteId = z.infer<typeof evalSuiteIdSchema>;

export const evalCategorySchema = z.enum([
  "baseline",
  "memory",
  "governance",
  "proactive",
  "localization",
  "context",
  "live",
]);
export type EvalCategory = z.infer<typeof evalCategorySchema>;

export interface EvalMetricHighlight {
  label: string;
  value: string;
  baseline?: string;
  status: "pass" | "warn" | "fail";
}

export interface EvalRunRecord {
  id: string;
  suiteId: EvalSuiteId;
  source: "snapshot" | "live_run";
  passed: boolean;
  scoreSummary: string;
  durationMs: number;
  ranAt: string;
  metrics: EvalMetricHighlight[];
  rawPayload: Record<string, unknown>;
}

export interface EvalSuiteSummary {
  id: EvalSuiteId;
  name: string;
  category: EvalCategory;
  layer?: "model_eval" | "ci_guardrail";
  description: string;
  scriptPath: string;
  snapshotFile: string;
  runnableOnline: boolean;
  requiresLiveApi: boolean;
  latestRun: EvalRunRecord | null;
}

export const agentTraceKindSchema = z.enum([
  "chat_turn",
  "proactive_event",
  "action_gate",
  "eval_run",
]);
export type AgentTraceKind = z.infer<typeof agentTraceKindSchema>;

export const agentSpanKindSchema = z.enum([
  "compaction",
  "memory",
  "temporal",
  "llm",
  "tool",
  "triage",
  "governance",
  "delivery",
  "eval",
]);
export type AgentSpanKind = z.infer<typeof agentSpanKindSchema>;

export interface AgentTraceSpan {
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: AgentSpanKind;
  status: "ok" | "error" | "blocked";
  startTimeMs: number;
  durationMs: number;
  attributes: Record<string, string | number | boolean | null>;
}

export interface TraceTelemetry {
  model?: string;
  ttftMs?: number;
  tpotMs?: number;
  totalLatencyMs: number;
  tps?: number;
  promptTokens?: number;
  cachedTokens?: number;
  completionTokens?: number;
  cacheHitPct?: number;
  costCny?: number;
  memoryTokens?: number;
  savedTokens?: number;
  toolCalls?: number;
  redundantToolCalls?: number;
  stepEfficiencyPct?: number;
  faithfulnessScore?: number;
}

export interface AgentTraceRecord {
  id: string;
  traceId: string;
  kind: AgentTraceKind;
  title: string;
  summary: string;
  status: "ok" | "error" | "blocked";
  createdAt: string;
  durationMs: number;
  tokenUsage?: {
    promptTokens?: number;
    cacheHitTokens?: number;
    memoryTokens?: number;
    savedTokens?: number;
  };
  telemetry?: TraceTelemetry;
  spans: AgentTraceSpan[];
}

export interface LiveScenarioTurnMetric {
  turn: number;
  scenario: string;
  promptPreview: string;
  replyPreview: string;
  ttftMs: number;
  tpotMs: number;
  totalLatencyMs: number;
  decodeMs: number;
  tps: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  cacheHitPct: number;
  costCny: number;
  assertionLabel: string;
  passed: boolean;
  faithfulnessScore?: number;
  hallucinationDetected?: boolean;
  judgeReason?: string;
}

export interface LiveScenarioRunRecord {
  id: string;
  model: string;
  ranAt: string;
  totalDurationMs: number;
  avgTtftMs: number;
  p95TtftMs: number;
  avgTpotMs: number;
  p95TpotMs: number;
  avgLatencyMs: number;
  avgTps: number;
  overallCacheHitPct: number;
  subsequentCacheHitPct: number;
  totalPromptTokens: number;
  totalCachedTokens: number;
  totalCompletionTokens: number;
  totalCostCny: number;
  estimatedSavingsCny: number;
  passedAssertions: number;
  totalAssertions: number;
  avgFaithfulnessScore?: number;
  hallucinationRatePct?: number;
  turns: LiveScenarioTurnMetric[];
}

export const traceExportFormatSchema = z.enum(["otel", "langfuse"]);
export type TraceExportFormat = z.infer<typeof traceExportFormatSchema>;
