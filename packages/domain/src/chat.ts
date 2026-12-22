import { z } from "zod";

/**
 * Lightweight, zero-dependency AG-UI-compatible wire protocol & tool contracts.
 * Replaces `@ag-ui/core`, `@ag-ui/client`, and `@copilotkit/runtime` type dependencies
 * so the Personal Agent owns its full streaming, tool, and thread lifecycle end-to-end.
 */
export const EventType = {
  RUN_STARTED: "RUN_STARTED",
  RUN_FINISHED: "RUN_FINISHED",
  RUN_ERROR: "RUN_ERROR",
  TEXT_MESSAGE_START: "TEXT_MESSAGE_START",
  TEXT_MESSAGE_CONTENT: "TEXT_MESSAGE_CONTENT",
  TEXT_MESSAGE_CHUNK: "TEXT_MESSAGE_CHUNK",
  TEXT_MESSAGE_END: "TEXT_MESSAGE_END",
  TOOL_CALL_START: "TOOL_CALL_START",
  TOOL_CALL_ARGS: "TOOL_CALL_ARGS",
  TOOL_CALL_END: "TOOL_CALL_END",
  TOOL_CALL_RESULT: "TOOL_CALL_RESULT",
  STATE_SNAPSHOT: "STATE_SNAPSHOT",
  STATE_DELTA: "STATE_DELTA",
  CUSTOM: "CUSTOM",
} as const;

export type EventTypeValue = (typeof EventType)[keyof typeof EventType];

export const toolCallFunctionSchema = z.object({
  name: z.string().min(1),
  arguments: z.string(),
});

export const toolCallSchema = z.object({
  id: z.string().min(1),
  type: z.literal("function").default("function"),
  function: toolCallFunctionSchema,
});
export type ToolCall = z.infer<typeof toolCallSchema>;

export const userMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("user"),
  content: z.union([z.string(), z.array(z.unknown())]),
  name: z.string().optional(),
});

export const assistantMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("assistant"),
  content: z.string().optional().nullable(),
  toolCalls: z.array(toolCallSchema).optional(),
  name: z.string().optional(),
});

export const toolMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("tool"),
  toolCallId: z.string().min(1),
  content: z.string(),
  error: z.string().optional(),
});

export const systemMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("system"),
  content: z.string(),
  name: z.string().optional(),
});

export const developerMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("developer"),
  content: z.string(),
  name: z.string().optional(),
});

export const messageSchema = z.discriminatedUnion("role", [
  userMessageSchema,
  assistantMessageSchema,
  toolMessageSchema,
  systemMessageSchema,
  developerMessageSchema,
]);
export type Message = z.infer<typeof messageSchema>;
export type UserMessage = z.infer<typeof userMessageSchema>;
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;
export type ToolMessage = z.infer<typeof toolMessageSchema>;
export type SystemMessage = z.infer<typeof systemMessageSchema>;

export const agentContextEntrySchema = z.object({
  description: z.string(),
  value: z.string(),
});
export type AgentContextEntry = z.infer<typeof agentContextEntrySchema>;

export const clientToolSpecSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  parameters: z.unknown().default({}),
});
export type ClientToolSpec = z.infer<typeof clientToolSpecSchema>;

export const runAgentInputSchema = z.object({
  threadId: z.string().min(1).max(200),
  runId: z.string().min(1).max(200),
  messages: z.array(messageSchema).max(1000),
  state: z.unknown().optional(),
  tools: z.array(clientToolSpecSchema).default([]),
  context: z.array(agentContextEntrySchema).default([]),
  forwardedProps: z.unknown().optional(),
});
export type RunAgentInput = z.infer<typeof runAgentInputSchema>;

export interface BaseEvent {
  type: EventTypeValue | (string & {});
  timestamp?: number;
  threadId?: string;
  runId?: string;
  messageId?: string;
  parentMessageId?: string;
  role?: "assistant" | "user" | "system" | "tool";
  delta?: string;
  message?: string;
  code?: string;
  toolCallId?: string;
  toolCallName?: string;
  content?: string;
  snapshot?: unknown;
  [key: string]: unknown;
}

export const EventSchemas = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal(EventType.RUN_STARTED), threadId: z.string(), runId: z.string() })
    .passthrough(),
  z
    .object({ type: z.literal(EventType.RUN_FINISHED), threadId: z.string(), runId: z.string() })
    .passthrough(),
  z.object({ type: z.literal(EventType.RUN_ERROR), message: z.string() }).passthrough(),
  z
    .object({
      type: z.literal(EventType.TEXT_MESSAGE_START),
      messageId: z.string(),
      role: z.string().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal(EventType.TEXT_MESSAGE_CONTENT),
      messageId: z.string(),
      delta: z.string(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal(EventType.TEXT_MESSAGE_CHUNK),
      messageId: z.string().optional(),
      role: z.string().optional(),
      delta: z.string().optional(),
    })
    .passthrough(),
  z.object({ type: z.literal(EventType.TEXT_MESSAGE_END), messageId: z.string() }).passthrough(),
  z
    .object({
      type: z.literal(EventType.TOOL_CALL_START),
      toolCallId: z.string(),
      toolCallName: z.string(),
      parentMessageId: z.string().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal(EventType.TOOL_CALL_ARGS),
      toolCallId: z.string(),
      delta: z.string(),
    })
    .passthrough(),
  z.object({ type: z.literal(EventType.TOOL_CALL_END), toolCallId: z.string() }).passthrough(),
  z
    .object({
      type: z.literal(EventType.TOOL_CALL_RESULT),
      messageId: z.string().optional(),
      toolCallId: z.string(),
      content: z.string(),
    })
    .passthrough(),
  z.object({ type: z.literal(EventType.STATE_SNAPSHOT), snapshot: z.unknown() }).passthrough(),
  z.object({ type: z.literal(EventType.STATE_DELTA), delta: z.unknown() }).passthrough(),
  z.object({ type: z.literal(EventType.CUSTOM), name: z.string() }).passthrough(),
]);

export interface ToolDefinition<TSchema extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  parameters: TSchema;
  execute: (args: z.output<TSchema>) => Promise<unknown>;
}

/** Define a strongly-typed server tool with Zod argument validation (zero framework wrapper). */
export function defineTool<TSchema extends z.ZodType>(
  spec: ToolDefinition<TSchema>,
): ToolDefinition<z.ZodType> {
  return spec as unknown as ToolDefinition<z.ZodType>;
}

export class AgentThreadLockedError extends Error {
  constructor(threadId: string) {
    super(`Thread ${threadId} is locked`);
    this.name = "AgentThreadLockedError";
  }
}

export interface ChatThreadSummary {
  id: string;
  name: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatThreadRecord extends ChatThreadSummary {
  messages: Message[];
}

export const createThreadSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(160).optional(),
});

export const updateThreadSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  archived: z.boolean().optional(),
});

/** Safe partial JSON parser for progressive tool-call card arguments during streaming. */
export function parsePartialJson(raw: string | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
