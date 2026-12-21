import { createHash } from "node:crypto";
import { z } from "zod";
import { localDateTime } from "../../../../packages/domain/src/date-time.ts";
import { eventDraftSchema, type Mail } from "../../../../packages/domain/src/index.ts";
import type {
  InterviewBook,
  InterviewEvent,
  InterviewHistory,
  InterviewItem,
} from "../../../../packages/domain/src/interviews.ts";
import {
  extractNaturalInterviewCandidate,
  hasStructuredInterviewFields,
  parseNaturalInterviewMail,
} from "./natural.ts";

export const interviewHash = (value: string) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Parse explicit structured fields, or unambiguous natural-language interview emails (N1).
 * Malformed structured templates and ambiguous free-form mail stay in `book.issues` for review.
 */
export function parseInterviewMail(mail: Mail): InterviewEvent {
  if (!z.iso.datetime({ offset: true }).safeParse(mail.date).success)
    throw new Error("The source email needs a valid sent time.");
  if (mail.body.length > 12000)
    throw new Error("The interview email is too long to process safely.");
  if (!hasStructuredInterviewFields(mail.body)) {
    return parseNaturalInterviewMail(mail);
  }
  const fields = new Map<string, string>();
  for (const line of mail.body.split(/\r?\n/)) {
    const match = /^\s*([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const key = normalize(match[1]);
    if (fields.has(key)) throw new Error("The interview email contains repeated fields.");
    fields.set(key, match[2]);
  }
  const read = (chinese: string, english: string) => {
    const left = fields.get(chinese),
      right = fields.get(english);
    if (left !== undefined && right !== undefined && normalize(left) !== normalize(right))
      throw new Error("The interview email contains conflicting bilingual fields.");
    return left ?? right ?? "";
  };
  const company = read("公司", "company"),
    round = read("轮次", "round"),
    reference = read("面试编号", "interview id");
  if (![company, round, reference].every((value) => value.length > 0 && value.length <= 160))
    throw new Error("Confirm the company, round and interview ID before tracking this email.");
  const actions: Record<string, InterviewEvent["action"]> = {
    邀请: "invite",
    改期: "reschedule",
    取消: "cancel",
    invite: "invite",
    reschedule: "reschedule",
    cancel: "cancel",
  };
  const action = actions[normalize(read("操作", "action"))];
  if (!action)
    throw new Error("Confirm whether this email invites, reschedules or cancels an interview.");
  const event: InterviewEvent = {
    mail,
    company,
    round,
    reference,
    action,
    location: read("地点", "location"),
  };
  if (action === "cancel") return event;
  const start = read("开始", "start"),
    end = read("结束", "end"),
    timeZone = read("时区", "time zone");
  if (!start || !end || !timeZone)
    throw new Error("Confirm full start and end dates, explicit offsets and the time zone.");
  const checked = eventDraftSchema.safeParse({ title: reference, start, end, timeZone });
  if (!checked.success) throw new Error("The interview date, time range or time zone is invalid.");
  for (const value of [start, end]) {
    const local = localDateTime(value, timeZone);
    if (`${local.date}T${local.time}` !== value.slice(0, 16))
      throw new Error("The time-zone name and timestamp offset disagree.");
  }
  return { ...event, start, end, timeZone };
}

export function interviewId(event: InterviewEvent) {
  return interviewHash(
    JSON.stringify([normalize(event.company), normalize(event.round), normalize(event.reference)]),
  );
}

function sameArrangement(item: InterviewItem, event: InterviewEvent) {
  return (
    item.start === event.start &&
    item.end === event.end &&
    item.timeZone === event.timeZone &&
    item.location === event.location
  );
}

export type ReminderLeadResolver = (item: InterviewItem) => number;
const defaultReminderLeadMinutes = 24 * 60;

function reminderAt(start: string, leadMinutes: number) {
  const safeLead =
    Number.isFinite(leadMinutes) && leadMinutes > 0 ? leadMinutes : defaultReminderLeadMinutes;
  return new Date(Date.parse(start) - safeLead * 60000).toISOString();
}

function applyEvent(
  book: InterviewBook,
  event: InterviewEvent,
  receivedAt: string,
  resolveLeadMinutes?: ReminderLeadResolver,
) {
  const id = interviewId(event);
  let item = book.items.find((value) => value.id === id);
  const history: InterviewHistory = {
    event,
    receivedAt,
    outcome: "applied",
    previousStart: item?.start,
  };
  if (item && normalize(item.history[0].event.mail.from) !== normalize(event.mail.from)) {
    history.outcome = "needs_review";
    history.reason =
      "This notice came from a different sender. Confirm its authority before changing the interview.";
    item.history.push(history);
    return;
  }
  if (item && Date.parse(event.mail.date) < Date.parse(item.latestSentAt)) {
    history.outcome = "outdated";
    item.history.push(history);
    return;
  }
  const duplicate =
    item &&
    ((event.action === "cancel" && item.status === "cancelled") ||
      (event.action !== "cancel" && item.status === "scheduled" && sameArrangement(item, event)));
  if (duplicate && item) {
    history.outcome = "duplicate";
    item.latestSentAt = event.mail.date;
    item.history.push(history);
    return;
  }
  if (
    item &&
    ((item.status === "cancelled" && event.action !== "cancel") ||
      Date.parse(event.mail.date) === Date.parse(item.latestSentAt))
  ) {
    history.outcome = "needs_review";
    history.reason =
      item.status === "cancelled"
        ? "A new notice cannot automatically reopen a cancelled interview."
        : "Conflicting notices have the same sent time. Confirm the current arrangement.";
    if (item.status !== "cancelled") item.status = "needs_review";
    item.reminder = null;
    item.history.push(history);
    return;
  }
  if (!item) {
    item = {
      id,
      company: event.company,
      round: event.round,
      reference: event.reference,
      status: "scheduled",
      version: 0,
      location: "",
      latestSentAt: event.mail.date,
      effectiveMessageId: event.mail.id,
      history: [],
      reminder: null,
    };
    book.items.push(item);
  }
  item.version++;
  item.latestSentAt = event.mail.date;
  item.effectiveMessageId = event.mail.id;
  item.status = event.action === "cancel" ? "cancelled" : "scheduled";
  if (event.action !== "cancel") {
    item.start = event.start;
    item.end = event.end;
    item.timeZone = event.timeZone;
    // Preserve previous location when a reschedule states "location unchanged" (empty location).
    item.location = event.location || item.location;
  }
  item.reminder =
    item.status === "scheduled" && item.start
      ? {
          key: interviewHash(`${id}:${event.mail.id}`),
          at: reminderAt(item.start, resolveLeadMinutes?.(item) ?? defaultReminderLeadMinutes),
          status: "pending",
        }
      : null;
  item.history.push(history);
}

/** One atomic aggregate includes dedup receipts, evidence, current arrangements and reminders. */
export function applyInterviewMails(
  previous: InterviewBook,
  mails: Mail[],
  now: number,
  resolveLeadMinutes?: ReminderLeadResolver,
): InterviewBook {
  const book = structuredClone(previous);
  const receivedAt = new Date(now).toISOString();
  // Preserve delivery order. Only the provider's sent time can advance an existing arrangement.
  for (const source of mails) {
    const mail: Mail = { ...structuredClone(source), body: source.body.slice(0, 12001) };
    const fingerprint = interviewHash(
      JSON.stringify([mail.from, mail.threadId, mail.subject, mail.body, mail.date]),
    );
    const receipt = book.receipts.find((value) => value.id === mail.id);
    if (receipt) {
      if (
        receipt.fingerprint !== fingerprint &&
        !book.issues.some((issue) => issue.id === `${mail.id}:changed`)
      )
        book.issues.push({
          id: `${mail.id}:changed`,
          mail,
          reason:
            "This message ID now contains different source content. Confirm it before applying changes.",
        });
      continue;
    }
    if (book.receipts.length >= 2000)
      throw new Error(
        "Interview history is full. Export or archive it before importing more mail.",
      );
    book.receipts.push({ id: mail.id, fingerprint });
    try {
      applyEvent(book, parseInterviewMail(mail), receivedAt, resolveLeadMinutes);
    } catch (error) {
      const candidate = hasStructuredInterviewFields(mail.body)
        ? undefined
        : extractNaturalInterviewCandidate(mail);
      book.issues.push({
        id: mail.id,
        mail,
        reason:
          error instanceof Error ? error.message : "The interview email could not be understood.",
        ...(candidate ? { candidate } : {}),
      });
    }
  }
  for (const item of book.items) {
    if (resolveLeadMinutes && item.status === "scheduled" && item.start && item.reminder) {
      const targetAt = reminderAt(item.start, resolveLeadMinutes(item));
      if (targetAt !== item.reminder.at) {
        item.reminder = {
          ...item.reminder,
          at: targetAt,
          status: "pending",
        };
      }
    }
    if (!item.reminder || Date.parse(item.reminder.at) > now) continue;
    item.reminder.status = Date.parse(item.start ?? "") > now ? "due" : "missed";
  }
  book.revision++;
  book.checkedAt = receivedAt;
  return book;
}

/**
 * Promote a pending `book.issues` entry into a tracked interview after the user reviews
 * and confirms its exact fields (e.g. filling a missing time zone or relative date).
 */
export function applyConfirmedInterviewIssue(
  previous: InterviewBook,
  issueId: string,
  confirmed: Omit<InterviewEvent, "mail">,
  now: number,
  resolveLeadMinutes?: ReminderLeadResolver,
): InterviewBook {
  const book = structuredClone(previous);
  const idx = book.issues.findIndex((issue) => issue.id === issueId);
  if (idx < 0) throw new Error("Interview issue not found.");
  const issue = book.issues[idx];
  if (confirmed.action !== "cancel") {
    if (!confirmed.start || !confirmed.end || !confirmed.timeZone) {
      throw new Error("Confirmed interview requires explicit start, end, and time zone.");
    }
    const checked = eventDraftSchema.safeParse({
      title: confirmed.reference,
      start: confirmed.start,
      end: confirmed.end,
      timeZone: confirmed.timeZone,
    });
    if (!checked.success) {
      throw new Error("The confirmed interview date, time range or time zone is invalid.");
    }
    for (const value of [confirmed.start, confirmed.end]) {
      const local = localDateTime(value, confirmed.timeZone);
      if (`${local.date}T${local.time}` !== value.slice(0, 16)) {
        throw new Error("The time-zone name and timestamp offset disagree.");
      }
    }
  }
  const receivedAt = new Date(now).toISOString();
  applyEvent(book, { ...confirmed, mail: issue.mail }, receivedAt, resolveLeadMinutes);
  book.issues.splice(idx, 1);
  for (const item of book.items) {
    if (!item.reminder || Date.parse(item.reminder.at) > now) continue;
    item.reminder.status = Date.parse(item.start ?? "") > now ? "due" : "missed";
  }
  book.revision++;
  book.checkedAt = receivedAt;
  return book;
}
