import "./config.ts";
import { Observable } from "rxjs";
import type { BaseEvent, RunAgentInput } from "../../../packages/domain/src/chat.ts";
import { EventType } from "../../../packages/domain/src/chat.ts";
import type { Config } from "./config.ts";
import { ConversationAgent } from "./engine/conversation.ts";
import type { AgentService } from "./engine/service.ts";
import { createJevAdapter, type JevAdapter } from "./jev/adapter.ts";
import { hasAnyDomesticLlmKey } from "./localization/llm-providers.ts";
import type { RedisClient } from "./redis.ts";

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
  tryAcquire?(owner: string, threadId: string, runId: string): Promise<boolean>;
}

const STOP_CHANNEL = "capymate:stop";
const THREAD_LOCK_TTL_SECONDS = 180;

/**
 * Self-hosted local streaming chat runtime with per-thread concurrency lock & abort support.
 * When `redis` is configured, also coordinates cross-instance thread locks (`SET NX EX`)
 * and cross-instance `stop()` broadcasts over Redis Pub/Sub (zero idle polling).
 */
export function createLocalChatRuntime(
  config: Config,
  service: AgentService,
  redis?: RedisClient | null,
): LocalChatRuntime {
  let jevAdapter: JevAdapter | undefined;
  const sharedJevAdapter = () => (jevAdapter ??= createJevAdapter(config));
  const activeControllers = new Map<string, AbortController>();
  const activeRunIds = new Map<string, string>();
  const lockKey = (owner: string, threadId: string) => `${owner}:${threadId}`;
  const redisLockKey = (key: string) => `capymate:lock:thread:${key}`;
  let subReady = false;

  const ensureStopSubscription = () => {
    if (!redis || subReady) return;
    subReady = true;
    void redis
      .subscribe(STOP_CHANNEL, (payload) => {
        try {
          const parsed = JSON.parse(payload) as { key?: string };
          if (!parsed.key) return;
          const controller = activeControllers.get(parsed.key);
          if (controller) {
            controller.abort();
            activeControllers.delete(parsed.key);
          }
        } catch {
          // Ignore malformed broadcast payload.
        }
      })
      .catch(() => {
        subReady = false;
      });
  };

  ensureStopSubscription();

  return {
    isRunning(owner, threadId) {
      return activeControllers.has(lockKey(owner, threadId));
    },
    async tryAcquire(owner, threadId, runId) {
      const key = lockKey(owner, threadId);
      if (activeControllers.has(key)) return false;
      if (!redis) return true;
      try {
        return await redis.setIfAbsent(redisLockKey(key), runId, THREAD_LOCK_TTL_SECONDS);
      } catch {
        // Degrade smoothly to local lock if Redis is transiently unreachable.
        return !activeControllers.has(key);
      }
    },
    stop(owner, threadId) {
      const key = lockKey(owner, threadId);
      const controller = activeControllers.get(key);
      const runId = activeRunIds.get(key);
      if (redis) {
        void redis.publish(STOP_CHANNEL, JSON.stringify({ key })).catch(() => undefined);
      }
      if (!controller) return Boolean(redis);
      controller.abort();
      activeControllers.delete(key);
      activeRunIds.delete(key);
      if (redis && runId) {
        void redis.releaseLock(redisLockKey(key), runId).catch(() => undefined);
      }
      return true;
    },
    run(owner, input, clientSignal) {
      ensureStopSubscription();
      const key = lockKey(owner, input.threadId);
      const runController = new AbortController();
      const onClientAbort = () => runController.abort();
      clientSignal.addEventListener("abort", onClientAbort, { once: true });
      activeControllers.set(key, runController);
      activeRunIds.set(key, input.runId);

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
          if (activeControllers.get(key) === runController) {
            activeControllers.delete(key);
            activeRunIds.delete(key);
          }
          if (redis) {
            void redis.releaseLock(redisLockKey(key), input.runId).catch(() => undefined);
          }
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
