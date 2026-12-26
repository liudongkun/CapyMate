import { createHash } from "node:crypto";
import type { Message, ToolDefinition } from "../../../../../packages/domain/src/chat.ts";
import type { LoopGuard, LoopGuardOptions, WrapToolsOptions } from "./types.ts";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

function callSignature(toolName: string, args: unknown): string {
  return createHash("sha256")
    .update(`${toolName}:${stableStringify(args)}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Runtime duplicate-call circuit breaker shared by Layer 1 (chat) and Layer 2 (subagents).
 * Stops models from burning through maxSteps repeating the exact same tool call.
 */
export function createLoopGuard(options: LoopGuardOptions = {}): LoopGuard {
  const maxRepeat = options.maxRepeat ?? 2;
  const maxBlocks = options.maxBlocks ?? 2;
  const counts = new Map<string, number>();
  let totalCalls = 0;
  let blockedCalls = 0;
  let consecutiveBlocks = 0;

  return {
    check(toolName, args) {
      totalCalls++;
      const sig = callSignature(toolName, args);
      const next = (counts.get(sig) ?? 0) + 1;
      counts.set(sig, next);
      if (next > maxRepeat) {
        blockedCalls++;
        consecutiveBlocks++;
        return {
          allowed: false,
          reason: `Duplicate call intercepted: "${toolName}" was already invoked with identical arguments ${next - 1} times. Reuse the earlier result or try a different approach.`,
        };
      }
      consecutiveBlocks = 0;
      return { allowed: true };
    },
    canContinue() {
      return consecutiveBlocks < maxBlocks;
    },
    stats() {
      return { totalCalls, blockedCalls };
    },
  };
}

/**
 * Wrap tools with LoopGuard + runtime role permission gate + read/write concurrency control:
 * - Disallowed tools in `allowedTools` are blocked deterministically before execution
 *   (so forked subagents can inherit identical tool schemas for Prefix KV-Cache without gaining privileges).
 * - Tools listed in `parallelSafe` run concurrently.
 * - Mutating / stateful tools serialize through one promise chain to prevent races.
 */
export function wrapToolsWithGuard(
  tools: ToolDefinition[],
  guard: LoopGuard,
  parallelSafeOrOptions: ReadonlySet<string> | WrapToolsOptions = new Set(),
): ToolDefinition[] {
  const opts: WrapToolsOptions =
    parallelSafeOrOptions instanceof Set
      ? { parallelSafe: parallelSafeOrOptions }
      : (parallelSafeOrOptions as WrapToolsOptions);
  const parallelSafe = opts.parallelSafe ?? new Set<string>();
  const allowedTools = opts.allowedTools ?? null;
  const roleLabel = opts.roleLabel ?? "subagent";

  let writeChain = Promise.resolve();
  const runSerial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = writeChain.then(fn);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return tools.map((tool) => ({
    ...tool,
    execute: async (args: unknown) => {
      if (allowedTools && !allowedTools.has(tool.name)) {
        return {
          intercepted: true,
          permissionDenied: true,
          error: `Permission denied: tool "${tool.name}" is not allowed for role "${roleLabel}". Stay within your assigned role.`,
        };
      }
      const verdict = guard.check(tool.name, args);
      if (!verdict.allowed) {
        return { intercepted: true, error: verdict.reason };
      }
      const invoke = () => (tool.execute as (a: unknown) => Promise<unknown>)(args);
      return parallelSafe.has(tool.name) ? invoke() : runSerial(invoke);
    },
  }));
}

/**
 * Append dynamic per-request context/state to the trailing user message so `systemPrompts`
 * stays 100% byte-identical across turns and page switches (preserves LLM Prefix KV-Cache).
 */
export function attachTurnContext(messages: readonly Message[], extraBlock: string): Message[] {
  const trimmed = extraBlock.trim();
  if (!trimmed) return [...messages];
  const copy = [...messages];
  for (let i = copy.length - 1; i >= 0; i--) {
    const msg = copy[i];
    if (msg.role === "user" && typeof msg.content === "string") {
      copy[i] = {
        ...msg,
        content: `${msg.content}\n\n<turn_context data_only="true">\n${trimmed}\n</turn_context>`,
      };
      return copy;
    }
  }
  copy.push({
    id: `turn-context-${copy.length}`,
    role: "user",
    content: `<turn_context data_only="true">\n${trimmed}\n</turn_context>`,
  });
  return copy;
}
