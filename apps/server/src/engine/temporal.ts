import type { Message, RunAgentInput } from "../../../../packages/domain/src/chat.ts";

const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const embeddedEpochPattern = /^(?:user|choice)-(\d{13})-/;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Extract user's IANA timeZone from application context entries, falling back cleanly. */
export function extractUserTimeZone(
  context: RunAgentInput["context"] | undefined,
  fallback = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
): string {
  for (const entry of context ?? []) {
    const raw = entry?.value;
    if (typeof raw !== "string") continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed?.userTimeZone === "string" && isValidTimeZone(parsed.userTimeZone)) {
        return parsed.userTimeZone;
      }
    } catch {
      const match = /"userTimeZone"\s*:\s*"([^"]+)"/.exec(raw);
      if (match?.[1] && isValidTimeZone(match[1])) return match[1];
    }
  }
  return isValidTimeZone(fallback) ? fallback : "UTC";
}

/**
 * Format an epoch timestamp in a specific IANA timezone with explicit offset and weekday,
 * e.g. `2026-12-21T18:37+08:00 (Mon, Asia/Shanghai)`.
 * Uses minute precision to remain compact and human/LLM-friendly.
 */
export function formatTurnTimestamp(epochMs: number, timeZone: string): string {
  const safeZone = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const date = new Date(epochMs);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  const weekday = get("weekday") || weekdayNames[date.getUTCDay()];

  // Compute exact timezone offset at this instant (handles DST transitions accurately).
  const utcAtLocalWall = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  const offsetMinutes = Math.round(
    (utcAtLocalWall - Math.floor(epochMs / 60_000) * 60_000) / 60_000,
  );
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMins = Math.abs(offsetMinutes);
  const offH = String(Math.floor(absMins / 60)).padStart(2, "0");
  const offM = String(absMins % 60).padStart(2, "0");

  return `${year}-${month}-${day}T${hour}:${minute}${sign}${offH}:${offM} (${weekday}, ${safeZone})`;
}

/** Resolve an immutable creation timestamp for a message ID. */
export function resolveMessageTimestampMs(
  messageId: string,
  savedTimestamps: Record<string, number>,
  fallbackNow: number,
): { timestampMs: number; newlyAssigned: boolean } {
  const saved = savedTimestamps[messageId];
  if (typeof saved === "number" && Number.isFinite(saved)) {
    return { timestampMs: saved, newlyAssigned: false };
  }
  const match = embeddedEpochPattern.exec(messageId);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 1_500_000_000_000) {
      return { timestampMs: parsed, newlyAssigned: true };
    }
  }
  return { timestampMs: fallbackNow, newlyAssigned: true };
}

/**
 * KV-Cache-Friendly Temporal Grounding & Dynamic Context Injection:
 *
 * 1. Keeps the System Prompt 100% STATIC across turns (never injects volatile timestamps
 *    or shifting retrieved memories into the system prefix).
 * 2. Stamps every user message with its own IMMUTABLE creation timestamp (`[Sent: ...]`),
 *    so multi-day conversation history stays byte-for-byte identical across turns while
 *    giving the model exact elapsed-time awareness.
 * 3. Appends volatile per-turn metadata (current clock + dynamically recalled memories)
 *    ONLY to the tail of the latest user turn inside `<turn_context data_only="true">`.
 */
export function prepareKvCacheFriendlyMessages(
  messages: readonly Message[],
  options: {
    timeZone: string;
    savedTimestamps: Record<string, number>;
    memoryPromptBlock?: string;
    now: number;
  },
): {
  messages: Message[];
  updatedTimestamps: Record<string, number>;
  changedTimestamps: boolean;
  currentTimeLabel: string;
} {
  const updatedTimestamps = { ...options.savedTimestamps };
  let changedTimestamps = false;
  const currentTimeLabel = formatTurnTimestamp(options.now, options.timeZone);

  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIndex = i;
      break;
    }
  }

  const stamped = messages.map((message, index) => {
    if (message.role !== "user" || typeof message.content !== "string") return message;
    const { timestampMs, newlyAssigned } = resolveMessageTimestampMs(
      message.id,
      updatedTimestamps,
      options.now,
    );
    if (newlyAssigned) {
      updatedTimestamps[message.id] = timestampMs;
      changedTimestamps = true;
    }
    const turnStamp = formatTurnTimestamp(timestampMs, options.timeZone);
    let content = `[Sent: ${turnStamp}]\n${message.content}`;

    if (index === lastUserIndex) {
      const dynamicLines = [`Current local time: ${currentTimeLabel}`];
      if (options.memoryPromptBlock?.trim()) {
        dynamicLines.push(options.memoryPromptBlock.trim());
      }
      content += `\n\n<turn_context data_only="true">\n${dynamicLines.join("\n")}\n</turn_context>`;
    }

    return { ...message, content };
  });

  return {
    messages: stamped,
    updatedTimestamps,
    changedTimestamps,
    currentTimeLabel,
  };
}

/**
 * Measure exact byte-level Longest Common Prefix (LCP) ratio between two consecutive
 * serialized LLM request payloads to verify Prompt Caching / KV Cache stability.
 */
export function measurePrefixCacheRatio(
  previousPayload: string,
  currentPayload: string,
): {
  sharedPrefixChars: number;
  previousChars: number;
  currentChars: number;
  prefixHitRatioOfPrevious: number;
  prefixHitRatioOfCurrent: number;
} {
  const limit = Math.min(previousPayload.length, currentPayload.length);
  let shared = 0;
  while (
    shared < limit &&
    previousPayload.charCodeAt(shared) === currentPayload.charCodeAt(shared)
  ) {
    shared++;
  }
  return {
    sharedPrefixChars: shared,
    previousChars: previousPayload.length,
    currentChars: currentPayload.length,
    prefixHitRatioOfPrevious:
      previousPayload.length > 0 ? Number((shared / previousPayload.length).toFixed(4)) : 0,
    prefixHitRatioOfCurrent:
      currentPayload.length > 0 ? Number((shared / currentPayload.length).toFixed(4)) : 0,
  };
}
