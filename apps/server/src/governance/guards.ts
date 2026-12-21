import { createHash, randomUUID } from "node:crypto";
import type {
  ActionProposal,
  ActionResourceGuard,
  CalendarEvent,
  ProposalInput,
} from "../../../../packages/domain/src/index.ts";
import type { InterviewBook, InterviewItem } from "../../../../packages/domain/src/interviews.ts";
import type { Store } from "../db.ts";
import { interviewHash } from "../interviews/events.ts";

const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** Deterministic revision fingerprint for sample/local calendar events without provider ETags. */
export function computeCalendarEventVersion(event: CalendarEvent): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        calendarId: event.calendarId,
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
        timeZone: event.timeZone,
        location: event.location,
        description: event.description,
        attendees: event.attendees,
      }),
    )
    .digest("hex")
    .slice(0, 24);
}

/**
 * Automatically detect whether a calendar proposal targets a tracked interview item
 * (by reference ID like XH-2026-001, or by company + round) so the approval is
 * cryptographically bound to that interview's current version and arrangement.
 */
export async function detectInterviewResourceGuard(
  db: Store,
  owner: string,
  connectionId: string | undefined,
  input: ProposalInput,
): Promise<ActionResourceGuard | undefined> {
  if (input.kind === "email.send") return undefined;
  const searchText = normalize(
    `${input.data.title} ${"description" in input.data ? input.data.description : ""}`,
  );
  if (!searchText) return undefined;

  const books = connectionId
    ? [await db.get<InterviewBook>(owner, "interview-books", interviewHash(connectionId))].filter(
        (b): b is InterviewBook => Boolean(b),
      )
    : await db.list<InterviewBook>(owner, "interview-books");

  const items = books.flatMap((book) => book.items);
  if (!items.length) return undefined;

  // Prefer exact reference match (e.g. "XH-2026-001"), then company + round match.
  let matched = items.find(
    (item) => item.reference && searchText.includes(normalize(item.reference)),
  );
  if (!matched) {
    matched = items.find(
      (item) =>
        item.company &&
        item.round &&
        searchText.includes(normalize(item.company)) &&
        searchText.includes(normalize(item.round)),
    );
  }
  if (!matched) return undefined;

  return {
    kind: "interview",
    resourceId: matched.id,
    reference: matched.reference,
    expectedVersion: matched.version,
    expectedStart: matched.start,
    expectedStatus: matched.status,
  };
}

export interface GuardCheckResult {
  ok: boolean;
  reason?: string;
}

/**
 * Real-time check before executing an approved proposal:
 * prevents stale proposals from writing outdated schedules or overwriting modified resources.
 */
export async function verifyProposalResourceGuard(
  db: Store,
  owner: string,
  proposal: ActionProposal,
  mode: "sample" | "live",
): Promise<GuardCheckResult> {
  const guard = proposal.resourceGuard;
  if (!guard) return { ok: true };

  if (guard.kind === "interview") {
    const books = proposal.connectionId
      ? [
          await db.get<InterviewBook>(
            owner,
            "interview-books",
            interviewHash(proposal.connectionId),
          ),
        ].filter((b): b is InterviewBook => Boolean(b))
      : await db.list<InterviewBook>(owner, "interview-books");

    const item = books.flatMap((book) => book.items).find((entry) => entry.id === guard.resourceId);
    if (!item) {
      return {
        ok: false,
        reason: `Linked interview (${guard.reference ?? guard.resourceId}) is no longer present. Prepare a fresh proposal.`,
      };
    }
    if (item.status !== "scheduled") {
      return {
        ok: false,
        reason: `Interview ${item.reference} is now ${item.status}. Stale proposal cannot be executed.`,
      };
    }
    if (item.version !== guard.expectedVersion) {
      return {
        ok: false,
        reason: `Interview ${item.reference} changed from version ${guard.expectedVersion} to ${item.version} (${item.start ?? "unscheduled"}). Prepare a fresh proposal for the latest arrangement.`,
      };
    }
    if (guard.expectedStart && item.start !== guard.expectedStart) {
      return {
        ok: false,
        reason: `Interview ${item.reference} schedule moved from ${guard.expectedStart} to ${item.start ?? "unscheduled"}. Stale proposal expired.`,
      };
    }
    return { ok: true };
  }

  if (guard.kind === "calendar_event" && mode === "sample") {
    const event = await db.get<CalendarEvent>(owner, "events", guard.resourceId);
    if (!event) {
      return {
        ok: false,
        reason: `Target calendar event (${guard.resourceId}) was already deleted. Prepare a fresh proposal.`,
      };
    }
    const currentVersion = computeCalendarEventVersion(event);
    if (currentVersion !== String(guard.expectedVersion)) {
      return {
        ok: false,
        reason: `Target calendar event changed since review (${guard.expectedVersion} -> ${currentVersion}). Open a fresh review before executing.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Proactively expire awaiting_review proposals whose linked interview item changed
 * (rescheduled, cancelled, or moved to needs_review).
 */
export async function invalidateStaleInterviewProposals(
  db: Store,
  owner: string,
  items: readonly InterviewItem[],
  now = Date.now(),
): Promise<string[]> {
  if (!items.length) return [];
  const byId = new Map(items.map((item) => [item.id, item]));
  const awaiting = await db.listByStatus<ActionProposal>(owner, "actions", "awaiting_review");
  const expiredIds: string[] = [];

  for (const proposal of awaiting) {
    if (proposal.resourceGuard?.kind !== "interview") continue;
    const item = byId.get(proposal.resourceGuard.resourceId);
    if (!item) continue;
    const stale =
      item.status !== "scheduled" ||
      item.version !== proposal.resourceGuard.expectedVersion ||
      (proposal.resourceGuard.expectedStart && item.start !== proposal.resourceGuard.expectedStart);
    if (!stale) continue;

    const reason =
      item.status !== "scheduled"
        ? `Interview ${item.reference} became ${item.status}; superseded stale action proposal.`
        : `Interview ${item.reference} updated to v${item.version} (${item.start ?? "unscheduled"}); superseded stale action proposal.`;

    const updated = await db.compareAndSwap<ActionProposal>(
      owner,
      "actions",
      proposal.id,
      { status: "awaiting_review", hash: proposal.hash },
      { status: "expired", error: reason },
    );
    if (updated) {
      expiredIds.push(updated.id);
      await db.put(owner, "activity", {
        id: randomUUID(),
        actionId: updated.id,
        title: updated.title,
        detail: reason,
        date: new Date(now).toISOString(),
        status: "expired",
      });
    }
  }
  return expiredIds;
}
