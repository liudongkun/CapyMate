import "./config.ts";
import { Observable } from "rxjs";
import type { BaseEvent, RunAgentInput } from "../../../packages/domain/src/chat.ts";
import { EventType } from "../../../packages/domain/src/chat.ts";
import type { Config } from "./config.ts";
import { ConversationAgent } from "./engine/conversation.ts";
import type { AgentService } from "./engine/service.ts";
import { createJevAdapter, type JevAdapter } from "./jev/adapter.ts";
import { hasAnyDomesticLlmKey } from "./localization/llm-providers.ts";

export function agentConfigured(config: Config) {
  return (
    config.agentBackend === "sample" ||
    (config.agentBackend === "agui"
      ? Boolean(config.agentUrl)
      : Boolean(
          config.model &&
            (process.env.OPENAI_API_KEY ||
              process.env.ANTHROPIC_API_KEY ||
              process.env.GOOGLE_API_KEY ||
              hasAnyDomesticLlmKey()),
        ))
  );
}

/** Optional external AG-UI-compatible HTTP SSE endpoint adapter (zero @ag-ui/client dependency). */
function runRemoteSseAgent(
  url: string,
  token: string | undefined,
  input: RunAgentInput,
  signal: AbortSignal,
): Observable<BaseEvent> {
  return new Observable<BaseEvent>((subscriber) => {
    void (async () => {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(input),
          signal,
        });
        if (!res.ok || !res.body) {
          subscriber.next({
            type: EventType.RUN_ERROR,
            threadId: input.threadId,
            runId: input.runId,
            message: `Remote agent HTTP ${res.status}`,
          });
          subscriber.complete();
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            try {
              subscriber.next(JSON.parse(data) as BaseEvent);
            } catch {
              // Skip non-JSON SSE keepalives.
            }
          }
        }
        subscriber.complete();
      } catch (error) {
        if (signal.aborted) {
          subscriber.complete();
          return;
        }
        subscriber.next({
          type: EventType.RUN_ERROR,
          threadId: input.threadId,
          runId: input.runId,
          message: error instanceof Error ? error.message : String(error),
        });
        subscriber.complete();
      }
    })();
  });
}

export interface LocalChatRuntime {
  run(owner: string, input: RunAgentInput, signal: AbortSignal): Observable<BaseEvent>;
  stop(owner: string, threadId: string): boolean;
  isRunning(owner: string, threadId: string): boolean;
}

/**
 * Self-hosted local streaming chat runtime with per-thread concurrency lock & abort support.
 * Replaces CopilotRuntime & CopilotKitIntelligence with zero external cloud relay.
 */
export function createLocalChatRuntime(config: Config, service: AgentService): LocalChatRuntime {
  let jevAdapter: JevAdapter | undefined;
  const sharedJevAdapter = () => (jevAdapter ??= createJevAdapter(config));
  const activeControllers = new Map<string, AbortController>();
  const lockKey = (owner: string, threadId: string) => `${owner}:${threadId}`;

  return {
    isRunning(owner, threadId) {
      return activeControllers.has(lockKey(owner, threadId));
    },
    stop(owner, threadId) {
      const controller = activeControllers.get(lockKey(owner, threadId));
      if (!controller) return false;
      controller.abort();
      activeControllers.delete(lockKey(owner, threadId));
      return true;
    },
    run(owner, input, clientSignal) {
      const key = lockKey(owner, input.threadId);
      const runController = new AbortController();
      const onClientAbort = () => runController.abort();
      clientSignal.addEventListener("abort", onClientAbort, { once: true });
      activeControllers.set(key, runController);

      const source =
        config.agentBackend === "agui"
          ? runRemoteSseAgent(
              config.agentUrl ?? "http://127.0.0.1:1/unconfigured",
              config.agentToken,
              input,
              runController.signal,
            )
          : new ConversationAgent(config, service, owner, sharedJevAdapter()).run(input);

      return new Observable<BaseEvent>((subscriber) => {
        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          clientSignal.removeEventListener("abort", onClientAbort);
          if (activeControllers.get(key) === runController) activeControllers.delete(key);
        };
        const sub = source.subscribe({
          next: (event) => subscriber.next(event),
          error: (err) => {
            cleanup();
            subscriber.error(err);
          },
          complete: () => {
            cleanup();
            subscriber.complete();
          },
        });
        const onAbort = () => {
          sub.unsubscribe();
          cleanup();
          subscriber.complete();
        };
        runController.signal.addEventListener("abort", onAbort, { once: true });
        return () => {
          runController.signal.removeEventListener("abort", onAbort);
          sub.unsubscribe();
          cleanup();
        };
      });
    },
  };
}
