import { randomUUID } from "node:crypto";
import {
  chat,
  isContentPartArray,
  type ModelMessage,
  maxIterations,
  type SchemaInput,
  toolDefinition,
} from "@tanstack/ai";
import { type AnthropicChatModel, anthropicText } from "@tanstack/ai-anthropic";
import { type GeminiTextModel, geminiText } from "@tanstack/ai-gemini";
import {
  createOpenaiChatCompletions,
  type OpenAIChatModel,
  openaiChatCompletions,
  openaiText,
} from "@tanstack/ai-openai";
import { map, mergeMap, Observable } from "rxjs";
import type {
  BaseEvent,
  Message,
  RunAgentInput,
  ToolDefinition,
} from "../../../../packages/domain/src/chat.ts";
import { EventType, normalizeMessagesForModel } from "../../../../packages/domain/src/chat.ts";
import { MODEL_MAX_RETRIES } from "../config.ts";
import { resolveDomesticLlm } from "../localization/llm-providers.ts";
import { attachTurnContext, createLoopGuard, wrapToolsWithGuard } from "./loop/core.ts";

export interface LlmAdapterOverride {
  modelId: string;
  baseURL: string;
  apiKey: string;
}

// Each provider SDK retries transient pre-stream failures up to MODEL_MAX_RETRIES times.
export function resolveModelAdapter(spec: string, override?: LlmAdapterOverride) {
  if (override) {
    return createOpenaiChatCompletions(override.modelId as OpenAIChatModel, override.apiKey, {
      baseURL: override.baseURL,
      maxRetries: MODEL_MAX_RETRIES,
    });
  }
  const [, provider = "", model = ""] = spec.trim().match(/^([^/:]*)[/:](.*)$/) ?? [];
  if (!provider || !model.trim())
    throw new Error(
      `Invalid model string "${spec}". Use "openai/gpt-5", "deepseek/deepseek-chat", "qwen/qwen-plus", "doubao/<endpoint>", "zhipu/glm-4-plus", "anthropic/claude-sonnet-4.5", or "google/gemini-2.5-pro".`,
    );
  const id = model.trim();
  const domestic = resolveDomesticLlm(provider, id);
  if (domestic) {
    if (domestic.apiKey) {
      return createOpenaiChatCompletions(domestic.modelId as OpenAIChatModel, domestic.apiKey, {
        baseURL: domestic.baseURL,
        maxRetries: MODEL_MAX_RETRIES,
      });
    }
    return openaiChatCompletions(domestic.modelId as OpenAIChatModel, {
      baseURL: domestic.baseURL,
      maxRetries: MODEL_MAX_RETRIES,
    });
  }
  switch (provider.toLowerCase()) {
    case "openai":
      // OpenAI-compatible endpoints that do not implement the Responses API
      // tool loop (e.g. DeepSeek) can opt into the Chat Completions wire format.
      if (process.env.OPENAI_CHAT_COMPLETIONS === "true")
        return openaiChatCompletions(id as OpenAIChatModel, {
          baseURL: process.env.OPENAI_BASE_URL,
          maxRetries: MODEL_MAX_RETRIES,
        });
      return openaiText(id as OpenAIChatModel, {
        baseURL: process.env.OPENAI_BASE_URL,
        maxRetries: MODEL_MAX_RETRIES,
      });
    case "anthropic":
      // The AI SDK base URL ends in /v1; the Anthropic SDK adds /v1 itself.
      return anthropicText(id as AnthropicChatModel, {
        baseURL: process.env.ANTHROPIC_BASE_URL?.replace(/\/v1\/?$/, ""),
        maxRetries: MODEL_MAX_RETRIES,
      });
    case "google":
    case "gemini":
    case "google-gemini":
      // The AI SDK base URL ends in /v1beta; @google/genai adds the API version itself.
      return geminiText(id as GeminiTextModel, {
        httpOptions: {
          baseUrl: process.env.GOOGLE_GENERATIVE_AI_BASE_URL?.replace(/\/v1beta\/?$/, ""),
          // @google/genai counts the first call in `attempts`.
          retryOptions: { attempts: MODEL_MAX_RETRIES + 1 },
        },
      });
    default:
      throw unknownProvider(provider, spec);
  }
}

/** With OPENAI_BASE_URL set, a gateway model ID most likely needs the openai/ prefix. */
export function completeModelText(
  model: string,
  system: string,
  content: string,
  override?: LlmAdapterOverride,
) {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 30_000);
  return chat({
    adapter: resolveModelAdapter(model, override),
    messages: [{ role: "user", content }],
    systemPrompts: [system],
    stream: false,
    abortController,
  }).finally(() => clearTimeout(timeout));
}

export function unknownProvider(
  provider: string,
  spec: string,
  baseUrl = process.env.OPENAI_BASE_URL,
) {
  const hint = baseUrl?.trim()
    ? ` For a model on your OPENAI_BASE_URL gateway, use "openai/${spec.trim()}".`
    : "";
  return new Error(
    `Unknown provider "${provider}" in "${spec}". Supported: openai, anthropic, google (gemini), deepseek, qwen (dashscope), doubao (ark), zhipu (glm), moonshot (kimi), siliconflow.${hint}`,
  );
}

/** Convert local chat transcript messages into TanStack AI `ModelMessage[]`. */
export function convertMessagesToTanStack(messages: readonly Message[]): ModelMessage[] {
  const { messages: safeMessages, stats } = normalizeMessagesForModel(messages);
  if (
    stats.droppedOrphanTools ||
    stats.droppedDuplicateTools ||
    stats.strippedDanglingToolCalls ||
    stats.droppedEmptyAssistants
  ) {
    console.warn("[OpenFuse] Normalized malformed message sequence before model call", stats);
  }
  const out: ModelMessage[] = [];
  for (const msg of safeMessages) {
    if (msg.role === "system" || msg.role === "developer") continue;
    if (msg.role === "user") {
      out.push({
        id: msg.id,
        role: "user",
        content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content),
      });
    } else if (msg.role === "assistant") {
      out.push({
        id: msg.id,
        role: "assistant",
        content: msg.content ?? "",
        ...(msg.toolCalls?.length
          ? {
              toolCalls: msg.toolCalls.map((tc) => ({
                id: tc.id,
                type: "function" as const,
                function: { name: tc.function.name, arguments: tc.function.arguments },
              })),
            }
          : {}),
      });
    } else if (msg.role === "tool") {
      out.push({
        id: msg.id,
        role: "tool",
        toolCallId: msg.toolCallId,
        content: msg.content,
        ...(msg.error ? { error: msg.error } : {}),
      });
    }
  }
  return out;
}

export interface LocalModelAgent {
  run(input: RunAgentInput): Observable<BaseEvent>;
  abortRun(): void;
}

/**
 * Direct TanStack AI streaming agent wrapper (ZERO CopilotKit runtime dependency).
 * Streams native AG-UI-compatible events straight out of `@tanstack/ai`'s `chat()`,
 * merging multi-step tool loops into a single clean `RUN_STARTED ... RUN_FINISHED` envelope.
 */
export function tanstackAgent(options: {
  model: string;
  adapterOverride?: LlmAdapterOverride;
  maxSteps: number;
  tools: ToolDefinition[];
  /** Tools explicitly safe to execute in parallel within a single model turn. */
  parallelSafeTools?: ReadonlySet<string>;
  /** Runtime role allow-list preserving identical tool schemas for KV-Cache forks. */
  allowedTools?: ReadonlySet<string> | null;
  /** Role name shown if a disallowed tool call is intercepted. */
  roleLabel?: string;
  prompt: string;
  /** Checked between model turns, after the current turn's tools have settled. */
  shouldContinue?: () => boolean;
  /** Said when the step limit, not the model, ends a run; otherwise the reply just stops. */
  stepLimitNote?: string;
}): LocalModelAgent {
  let activeAbort: AbortController | undefined;
  return {
    abortRun() {
      activeAbort?.abort();
    },
    run(input: RunAgentInput): Observable<BaseEvent> {
      const raw = new Observable<BaseEvent>((subscriber) => {
        const abortController = new AbortController();
        activeAbort = abortController;
        let finished = false;
        let errored = false;

        void (async () => {
          try {
            // Keep systemPrompts strictly static across turns & page switches for Prefix KV-Cache;
            // append dynamic app context/state onto the trailing user turn instead.
            const contextLines: string[] = [];
            if (input.context.length) {
              contextLines.push("## Context from the application");
              for (const ctx of input.context)
                contextLines.push(`${ctx.description}:\n${ctx.value}`);
            }
            if (
              input.state !== undefined &&
              input.state !== null &&
              !(typeof input.state === "object" && Object.keys(input.state).length === 0)
            ) {
              contextLines.push(
                `## Application State\n\`\`\`json\n${JSON.stringify(input.state, null, 2)}\n\`\`\``,
              );
            }
            const messagesWithContext = attachTurnContext(input.messages, contextLines.join("\n"));

            const loopGuard = createLoopGuard({ maxRepeat: 2, maxBlocks: 2 });
            const guardedTools = wrapToolsWithGuard(options.tools, loopGuard, {
              parallelSafe: options.parallelSafeTools,
              allowedTools: options.allowedTools,
              roleLabel: options.roleLabel,
            });
            const serverTools = guardedTools.map((tool) =>
              toolDefinition({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.parameters as SchemaInput,
              }).server((args) => (tool.execute as (args: unknown) => Promise<unknown>)(args)),
            );

            subscriber.next({
              type: EventType.RUN_STARTED,
              threadId: input.threadId,
              runId: input.runId,
            });

            const stream = chat({
              adapter: resolveModelAdapter(options.model, options.adapterOverride),
              messages: convertMessagesToTanStack(messagesWithContext),
              systemPrompts: options.prompt ? [options.prompt] : [],
              tools: serverTools,
              agentLoopStrategy: (state) =>
                maxIterations(options.maxSteps)(state) &&
                loopGuard.canContinue() &&
                (options.shouldContinue?.() ?? true),
              abortController,
            });

            let lastUsage: Record<string, unknown> | undefined;
            for await (const chunk of stream) {
              if (abortController.signal.aborted) break;
              const ev = chunk as unknown as BaseEvent;
              if (ev.type === EventType.RUN_STARTED) {
                // Suppress inner per-step RUN_STARTED; outer envelope already emitted.
                continue;
              }
              if (ev.type === EventType.RUN_FINISHED) {
                // Hold inner per-step RUN_FINISHED until the full tool loop finishes.
                if (ev.usage && typeof ev.usage === "object") {
                  lastUsage = ev.usage as Record<string, unknown>;
                }
                continue;
              }
              if (ev.type === EventType.RUN_ERROR) {
                errored = true;
                subscriber.next({
                  ...ev,
                  threadId: input.threadId,
                  runId: input.runId,
                });
                break;
              }
              // Normalize TEXT_MESSAGE_CONTENT -> keep exact delta, also emit cleanly with messageId.
              subscriber.next(ev);
            }

            if (!errored && !abortController.signal.aborted) {
              finished = true;
              subscriber.next({
                type: EventType.RUN_FINISHED,
                threadId: input.threadId,
                runId: input.runId,
                ...(lastUsage ? { usage: lastUsage } : {}),
              });
            }
            subscriber.complete();
          } catch (error) {
            if (abortController.signal.aborted) {
              subscriber.complete();
              return;
            }
            if (!finished && !errored) {
              subscriber.next({
                type: EventType.RUN_ERROR,
                threadId: input.threadId,
                runId: input.runId,
                message: error instanceof Error ? error.message : String(error),
              });
            }
            subscriber.complete();
          } finally {
            if (activeAbort === abortController) activeAbort = undefined;
          }
        })();

        return () => {
          abortController.abort();
        };
      });

      const events = splitTextAtToolCalls(raw).pipe(map(textOnlyToolResult));
      return options.stepLimitNote
        ? reportStepLimit(events, options.maxSteps, options.stepLimitNote)
        : events;
    },
  };
}

/**
 * A tool can return TanStack content parts, e.g. text plus a screenshot. Inside the run
 * the adapters send them to the model as multimodal tool results. The event stream
 * would carry the same parts JSON-encoded, image data included, into the stored thread,
 * and later turns replay that history as plain text. Keep only the text parts there.
 */
export function textOnlyToolResult(event: BaseEvent): BaseEvent {
  if (event.type !== EventType.TOOL_CALL_RESULT) return event;
  const content = event.content;
  if (typeof content !== "string" || !content.startsWith("[")) return event;
  let parts: unknown;
  try {
    parts = JSON.parse(content);
  } catch {
    return event;
  }
  if (!isContentPartArray(parts)) return event;
  const text = parts.flatMap((part) => (part.type === "text" ? [part.content] : []));
  return { ...event, content: text.join("\n") };
}

/**
 * maxIterations ends the loop after the last allowed tool step without a final model reply.
 * When a run ends that way, add a short assistant message so it does not stop silently.
 */
export function reportStepLimit(events: Observable<BaseEvent>, maxSteps: number, note: string) {
  let steps = 0;
  let phase: "text" | "calling" | "results" = "text";
  return events.pipe(
    mergeMap((event): BaseEvent[] => {
      if (event.type === EventType.TOOL_CALL_START) {
        if (phase !== "calling") steps++;
        phase = "calling";
      } else if (event.type === EventType.TOOL_CALL_RESULT) phase = "results";
      else if (
        event.type === EventType.TEXT_MESSAGE_CHUNK ||
        event.type === EventType.TEXT_MESSAGE_CONTENT
      )
        phase = "text";
      else if (event.type === EventType.RUN_FINISHED && phase === "results" && steps >= maxSteps)
        return [
          {
            type: EventType.TEXT_MESSAGE_CHUNK,
            messageId: randomUUID(),
            role: "assistant",
            delta: note,
          },
          event,
        ];
      return [event];
    }),
  );
}

/** Give each assistant text segment after a tool call its own stable messageId. */
function splitTextAtToolCalls(events: Observable<BaseEvent>) {
  let messageId: string | undefined;
  let afterToolCall = false;
  return events.pipe(
    map((event) => {
      if (
        event.type === EventType.TEXT_MESSAGE_CHUNK ||
        event.type === EventType.TEXT_MESSAGE_START ||
        event.type === EventType.TEXT_MESSAGE_CONTENT ||
        event.type === EventType.TEXT_MESSAGE_END
      ) {
        if (!messageId || afterToolCall) messageId = randomUUID();
        afterToolCall = false;
        return { ...event, messageId };
      }
      if (event.type === EventType.TOOL_CALL_START) {
        afterToolCall = true;
        return messageId ? { ...event, parentMessageId: messageId } : event;
      }
      if (event.type === EventType.TOOL_CALL_RESULT) {
        afterToolCall = true;
        messageId = undefined;
      }
      return event;
    }),
  );
}
