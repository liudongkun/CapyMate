import { createHash } from "node:crypto";
import type { FeedItem } from "../../../../packages/domain/src/feed.ts";
import type { CalendarEvent, Mail } from "../../../../packages/domain/src/index.ts";
import type {
  CalendarSnapshotEntry,
  ProactiveEvent,
  PushProactiveEventInput,
} from "../../../../packages/domain/src/proactive.ts";
import { computeCalendarEventVersion } from "../governance/guards.ts";
import { parseInterviewMail } from "../interviews/events.ts";

export const eventHash = (value: string) => createHash("sha256").update(value).digest("hex");

export function calendarSnapshotFromEvents(
  events: readonly CalendarEvent[],
): Record<string, CalendarSnapshotEntry> {
  const snapshot: Record<string, CalendarSnapshotEntry> = {};
  for (const event of events) {
    snapshot[event.id] = {
      id: event.id,
      title: event.title,
      start: event.start,
      end: event.end,
      location: event.location,
      version: computeCalendarEventVersion(event),
    };
  }
  return snapshot;
}

/**
 * Diff previous calendar snapshot against current events to emit unified
 * `calendar.created`, `calendar.updated`, and `calendar.deleted` events.
 */
export function diffCalendarEvents(
  previous: Record<string, CalendarSnapshotEntry>,
  current: readonly CalendarEvent[],
  now: number,
): { events: ProactiveEvent[]; nextSnapshot: Record<string, CalendarSnapshotEntry> } {
  const receivedAt = new Date(now).toISOString();
  const nextSnapshot = calendarSnapshotFromEvents(current);
  const events: ProactiveEvent[] = [];
  const hasBaseline = Object.keys(previous).length > 0;

  for (const event of current) {
    const prev = previous[event.id];
    const version = nextSnapshot[event.id].version;
    if (!prev) {
      if (!hasBaseline) continue;
      const fingerprint = eventHash(`calendar.created:${event.id}:${version}`);
      events.push({
        id: fingerprint.slice(0, 24),
        source: "calendar",
        type: "calendar.created",
        trigger: "scheduled_poll",
        fingerprint,
        title: `新日程：${event.title}`,
        summary: `${event.start} ~ ${event.end}${event.location ? ` · ${event.location}` : ""}`,
        occurredAt: event.start.includes("T") ? event.start : receivedAt,
        receivedAt,
        payload: {
          eventId: event.id,
          calendarId: event.calendarId,
          eventTitle: event.title,
          start: event.start,
          end: event.end,
          timeZone: event.timeZone,
          location: event.location,
          allDay: event.allDay,
          version,
        },
      });
      continue;
    }
    if (prev.version !== version) {
      const fingerprint = eventHash(`calendar.updated:${event.id}:${version}`);
      events.push({
        id: fingerprint.slice(0, 24),
        source: "calendar",
        type: "calendar.updated",
        trigger: "scheduled_poll",
        fingerprint,
        title: `日程变更：${event.title}`,
        summary: `时间由 ${prev.start} 调整为 ${event.start} ~ ${event.end}`,
        occurredAt: receivedAt,
        receivedAt,
        payload: {
          eventId: event.id,
          calendarId: event.calendarId,
          eventTitle: event.title,
          previousStart: prev.start,
          previousEnd: prev.end,
          start: event.start,
          end: event.end,
          timeZone: event.timeZone,
          location: event.location,
          allDay: event.allDay,
          version,
        },
      });
    }
  }

  if (hasBaseline) {
    for (const [id, prev] of Object.entries(previous)) {
      if (id in nextSnapshot) continue;
      const fingerprint = eventHash(`calendar.deleted:${id}:${prev.version}`);
      events.push({
        id: fingerprint.slice(0, 24),
        source: "calendar",
        type: "calendar.deleted",
        trigger: "scheduled_poll",
        fingerprint,
        title: `日程已取消：${prev.title}`,
        summary: `原定时间 ${prev.start} ~ ${prev.end} 的日程已从日历移除。`,
        occurredAt: receivedAt,
        receivedAt,
        payload: {
          eventId: id,
          eventTitle: prev.title,
          previousStart: prev.start,
          previousEnd: prev.end,
        },
      });
    }
  }

  return { events, nextSnapshot };
}

/**
 * Diff unseen incoming mails into unified `mail.interview_change` or `mail.received` events.
 */
export function diffMailEvents(
  seenMailIds: readonly string[],
  mails: readonly Mail[],
  now: number,
): { events: ProactiveEvent[]; nextCursorIds: string[] } {
  const receivedAt = new Date(now).toISOString();
  const seen = new Set(seenMailIds);
  const events: ProactiveEvent[] = [];

  for (const mail of mails) {
    if (/^Sent\b/i.test(mail.label)) continue;
    if (seen.has(mail.id)) continue;
    seen.add(mail.id);

    const isInterview = /面试|interview/i.test(`${mail.subject}\n${mail.body}`);
    let parsedInterview: ReturnType<typeof parseInterviewMail> | undefined;
    if (isInterview) {
      try {
        parsedInterview = parseInterviewMail(mail);
      } catch {
        // Free-form interview mail still produces a mail.interview_change event for triage.
      }
    }

    const type = isInterview ? "mail.interview_change" : "mail.received";
    const fingerprint = eventHash(`${type}:${mail.id}:${mail.date}`);
    events.push({
      id: fingerprint.slice(0, 24),
      source: "mail",
      type,
      trigger: "scheduled_poll",
      fingerprint,
      title: mail.subject,
      summary: `${mail.sender}: ${mail.body.replace(/\s+/g, " ").slice(0, 240)}`,
      occurredAt: mail.date,
      receivedAt,
      ...(parsedInterview
        ? {
            entity: {
              kind: "interview",
              reference: parsedInterview.reference,
              company: parsedInterview.company,
              round: parsedInterview.round,
              label: `${parsedInterview.company} ${parsedInterview.round} ${parsedInterview.reference}`,
            },
          }
        : {}),
      payload: {
        mailId: mail.id,
        threadId: mail.threadId,
        from: mail.from,
        sender: mail.sender,
        subject: mail.subject,
        ...(parsedInterview
          ? {
              action: parsedInterview.action,
              company: parsedInterview.company,
              round: parsedInterview.round,
              reference: parsedInterview.reference,
              start: parsedInterview.start,
              end: parsedInterview.end,
              timeZone: parsedInterview.timeZone,
              location: parsedInterview.location,
            }
          : {}),
      },
    });
  }

  return { events, nextCursorIds: [...seen].slice(-1000) };
}

/**
 * Diff unseen discovery/media feed updates into unified `feed.discovery` events.
 */
export function diffFeedEvents(
  seenFeedIds: readonly string[],
  items: readonly FeedItem[],
  now: number,
): { events: ProactiveEvent[]; nextCursorIds: string[] } {
  const receivedAt = new Date(now).toISOString();
  const seen = new Set(seenFeedIds);
  const events: ProactiveEvent[] = [];

  for (const item of items) {
    if (item.hidden || seen.has(item.id)) continue;
    seen.add(item.id);
    const fingerprint = eventHash(`feed.discovery:${item.id}`);
    events.push({
      id: fingerprint.slice(0, 24),
      source: "feed",
      type: "feed.discovery",
      trigger: "scheduled_poll",
      fingerprint,
      title: item.title,
      summary: `[${item.topic}] ${item.excerpt || item.source}`.slice(0, 280),
      occurredAt: item.publishedAt ?? item.foundAt,
      receivedAt,
      entity: { kind: "topic", label: item.topic },
      payload: {
        feedItemId: item.id,
        topic: item.topic,
        source: item.source,
        url: item.url,
        liked: Boolean(item.liked),
        saved: Boolean(item.saved),
      },
    });
  }

  return { events, nextCursorIds: [...seen].slice(-1000) };
}

/** Normalize an event-driven pushed payload into the same canonical ProactiveEvent schema. */
export function normalizePushedEvent(input: PushProactiveEventInput, now: number): ProactiveEvent {
  const receivedAt = new Date(now).toISOString();
  const occurredAt = input.occurredAt ?? receivedAt;
  const fingerprint =
    input.fingerprint ??
    eventHash(JSON.stringify([input.source, input.type, input.title, occurredAt, input.payload]));
  return {
    id: fingerprint.slice(0, 24),
    source: input.source,
    type: input.type,
    trigger: "event_push",
    fingerprint,
    title: input.title,
    summary: input.summary,
    occurredAt,
    receivedAt,
    entity: input.entity,
    payload: input.payload,
  };
}
