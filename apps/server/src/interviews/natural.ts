import { createHash } from "node:crypto";
import { z } from "zod";
import { localDateTime } from "../../../../packages/domain/src/date-time.ts";
import { eventDraftSchema, type Mail } from "../../../../packages/domain/src/index.ts";
import type {
  InterviewCandidateDraft,
  InterviewChange,
  InterviewEvent,
} from "../../../../packages/domain/src/interviews.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const structuredFieldKeys = new Set([
  "公司",
  "company",
  "轮次",
  "round",
  "面试编号",
  "interview id",
  "操作",
  "action",
  "开始",
  "start",
  "结束",
  "end",
  "时区",
  "time zone",
  "地点",
  "location",
]);

/** Returns true if the mail body uses the structured key:value template format. */
export function hasStructuredInterviewFields(body: string): boolean {
  let matched = 0;
  for (const line of body.split(/\r?\n/)) {
    const m = /^\s*([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    if (structuredFieldKeys.has(normalize(m[1]))) matched++;
    if (matched >= 2) return true;
  }
  return false;
}

const englishMonths: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isValidIanaTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Resolve a local calendar date & HH:MM in an explicit IANA time zone into an RFC3339
 * timestamp with the exact UTC offset (including DST transitions).
 */
export function resolveZonedIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): string {
  if (!isValidCalendarDate(year, month, day)) {
    throw new Error("The interview calendar date does not exist.");
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error("The interview clock time is out of range.");
  }
  if (!isValidIanaTimeZone(timeZone)) {
    throw new Error("The interview time zone is invalid.");
  }
  const targetDate = `${year}-${pad2(month)}-${pad2(day)}`;
  const targetTime = `${pad2(hour)}:${pad2(minute)}`;
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);

  // Two-pass fixed-point iteration resolves exact UTC instant & offset across DST boundaries.
  let guessUtc = wallAsUtc;
  for (let pass = 0; pass < 3; pass++) {
    const shown = localDateTime(new Date(guessUtc).toISOString(), timeZone);
    const [sy, sm, sd] = shown.date.split("-").map(Number);
    const [sh, smin] = shown.time.split(":").map(Number);
    const shownAsUtc = Date.UTC(sy, sm - 1, sd, sh, smin, 0);
    const diffMs = wallAsUtc - shownAsUtc;
    if (diffMs === 0) break;
    guessUtc += diffMs;
  }

  const verified = localDateTime(new Date(guessUtc).toISOString(), timeZone);
  if (verified.date !== targetDate || verified.time !== targetTime) {
    throw new Error("The local time does not exist cleanly in the specified time zone.");
  }

  const offsetMinutes = Math.round((wallAsUtc - guessUtc) / 60000);
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const offset = `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
  return `${targetDate}T${targetTime}:00${offset}`;
}

function parseClockTime(raw: string, periodHint?: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})(?:\s*([AaPp][Mm]))?$/.exec(raw.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const ampm = m[3]?.toLowerCase();
  if (ampm === "pm" && hour >= 1 && hour <= 11) hour += 12;
  else if (ampm === "am" && hour === 12) hour = 0;
  else if (!ampm && periodHint && /下午|晚上/.test(periodHint) && hour >= 1 && hour <= 11) {
    hour += 12;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function extractAction(mail: Mail): InterviewChange | undefined {
  const bodyWithoutConditionalCancel = mail.body.replace(
    /(?:如需|若需|如果需要|如要|if\s+you\s+need\s+to)\s*(?:取消|cancel)[^。.\n]*/gi,
    "",
  );
  if (
    /(?:本轮面试已取消|面试已取消|已取消(?:本次|此次|本轮)?面试|取消(?:本次|此次|本轮)?(?:一面|二面|三面|终面|HR面|面试)|interview\s+(?:has\s+been\s+)?cancell?ed|cancell?ing\s+(?:the\s+|your\s+)?interview)/i.test(
      bodyWithoutConditionalCancel,
    )
  ) {
    return "cancel";
  }
  if (
    /(?:改为|改至|改期|调整为|调整至|延期至|变更为|推迟至|rescheduled?\s+to|moved\s+to|changed\s+to|new\s+interview\s+time)/i.test(
      mail.body,
    )
  ) {
    return "reschedule";
  }
  if (
    /(?:邀请|安排您|参加|定于|时间是|时间为|invite|invitation|scheduled\s+for|pleased\s+to\s+schedule)/i.test(
      mail.body,
    )
  ) {
    return "invite";
  }
  if (/取消|cancel/i.test(mail.subject)) return "cancel";
  if (/改期|变更|调整|reschedule/i.test(mail.subject)) return "reschedule";
  if (/邀请|面试|invite|interview/i.test(mail.subject)) return "invite";
  return undefined;
}

const roundRegex =
  /(技术一面|技术二面|技术三面|专业一面|专业二面|一面|二面|三面|四面|终面|HR面|hr面|笔试|Round\s*\d+|First\s+Round|Second\s+Round|Third\s+Round|Final\s+Round|HR\s+Interview|Technical\s+Interview)/i;

function extractRound(mail: Mail): string | undefined {
  const fromBody = roundRegex.exec(mail.body)?.[1];
  if (fromBody) return fromBody.trim();
  const fromSubject = roundRegex.exec(mail.subject)?.[1];
  if (fromSubject) return fromSubject.trim();
  return undefined;
}

function cleanCompany(raw: string): string {
  return raw
    .replace(
      /^(?:您好|你好|亲爱的|尊敬的|欢迎|感谢|非常高兴|很高兴|我们|现|谨|特此|邀请您|邀请你|安排您|参加|关于|来自|收到|请|将|把)[，,、\s]*/g,
      "",
    )
    .replace(
      /(?:的|公司)?(?:招聘组|招聘团队|校招组|社招组|HR团队|HR|Recruiting|Talent\s+Team)$/i,
      "",
    )
    .trim();
}

function extractCompany(mail: Mail): string | undefined {
  // 1. Delimited subject: "面试邀请 · 星河科技 · 一面" or "Interview Invitation - Acme Corp - Round 1"
  const subjDelim =
    /(?:面试(?:邀请|改期|取消|通知)|Interview\s+(?:Invitation|Reschedule|Cancellation|Update))\s*[·\-–|]\s*([^·\-–|]{2,50}?)(?:\s*[·\-–|]|$)/i.exec(
      mail.subject,
    );
  if (subjDelim?.[1]) {
    const cleaned = cleanCompany(subjDelim[1]);
    if (cleaned.length >= 2 && !roundRegex.test(cleaned)) return cleaned;
  }

  // 2. Chinese body patterns
  const zhPatterns = [
    /(?:邀请您参加|邀请你参加|安排您参加|欢迎参加|参加)\s*([\p{Script=Han}A-Za-z0-9&]{2,30}?)\s*(?:的)?(?:技术一面|技术二面|一面|二面|三面|四面|终面|HR面|hr面|面试)/u,
    /(?:您好|你好)[，,\s]*([\p{Script=Han}A-Za-z0-9&]{2,30}?)\s*(?:原定|现将|将原定|决定|已将|的)/u,
    /([\p{Script=Han}A-Za-z0-9&]{2,30}?)\s*(?:原定\d{4}年|原定\d{4}-|的?(?:一面|二面|三面|终面|HR面|hr面))/u,
  ];
  for (const pattern of zhPatterns) {
    const m = pattern.exec(mail.body);
    if (!m?.[1]) continue;
    const cleaned = cleanCompany(m[1]);
    if (
      cleaned.length >= 2 &&
      !/^(?:您的|你的|本次|此次|本轮|原定|时间|面试|线上|线下|我们)$/.test(cleaned)
    ) {
      return cleaned;
    }
  }

  // 3. English body patterns
  const enPatterns = [
    /interview\s+(?:with|at)\s+([A-Z][A-Za-z0-9& .'-]{1,40}?)(?:\s+(?:for|on|has|is|will|round|first|second|final)\b|[,.!\n])/i,
    /([A-Z][A-Za-z0-9& .'-]{1,40}?)\s+(?:Round\s*\d+|First\s+Round|Second\s+Round|Final\s+Round|Technical\s+Interview)/i,
  ];
  for (const pattern of enPatterns) {
    const m = pattern.exec(mail.body);
    if (m?.[1]) {
      const cleaned = cleanCompany(m[1]);
      if (cleaned.length >= 2) return cleaned;
    }
  }

  // 4. Fallback to sender display name
  if (mail.sender?.trim()) {
    const cleaned = cleanCompany(mail.sender);
    if (cleaned.length >= 2 && !/@/.test(cleaned)) return cleaned;
  }
  return undefined;
}

function extractTimeZone(text: string): { value?: string; invalid?: string } {
  const labeled =
    /(?:时区|time\s*zone|timezone)\s*[:：]?\s*([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}|UTC)\b/i.exec(
      text,
    );
  if (labeled?.[1]) {
    const tz = labeled[1].trim();
    return isValidIanaTimeZone(tz) ? { value: tz } : { invalid: tz };
  }
  const standalone =
    /\b((?:Asia|America|Europe|Australia|Pacific|Africa|Atlantic|Indian)\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?|UTC)\b/.exec(
      text,
    );
  if (standalone?.[1]) {
    const tz = standalone[1].trim();
    return isValidIanaTimeZone(tz) ? { value: tz } : { invalid: tz };
  }
  return {};
}

interface ParsedDateTimeRange {
  year: number;
  month: number;
  day: number;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
}

function extractDateTimeRangeFromText(text: string): ParsedDateTimeRange | null {
  // 1. Chinese absolute date + time range: 2026年11月25日（周三）15:00至16:00
  const zh =
    /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*[（(][^）)\n]{1,12}[）)])?\s*(上午|下午|晚上)?\s*(\d{1,2}:\d{2})\s*(?:至|到|-|—|~|～)\s*(上午|下午|晚上)?\s*(\d{1,2}:\d{2})/.exec(
      text,
    );
  if (zh) {
    const start = parseClockTime(zh[5], zh[4]);
    const end = parseClockTime(zh[7], zh[6] ?? zh[4]);
    if (start && end) {
      return {
        year: Number(zh[1]),
        month: Number(zh[2]),
        day: Number(zh[3]),
        startHour: start.hour,
        startMinute: start.minute,
        endHour: end.hour,
        endMinute: end.minute,
      };
    }
  }

  // 2. ISO / slash absolute date + time range: 2026-11-25 15:00-16:00 or 2026/11/25 15:00 to 16:00
  const iso =
    /(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s*[（(][^）)\n]{1,12}[）)])?\s+(?:from\s+)?(\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)\s*(?:至|到|-|—|–|~|～|to)\s*(\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)/i.exec(
      text,
    );
  if (iso) {
    const start = parseClockTime(iso[4]);
    const end = parseClockTime(iso[5]);
    if (start && end) {
      return {
        year: Number(iso[1]),
        month: Number(iso[2]),
        day: Number(iso[3]),
        startHour: start.hour,
        startMinute: start.minute,
        endHour: end.hour,
        endMinute: end.minute,
      };
    }
  }

  // 3. English month name + time range: November 25, 2026 15:00 - 16:00 / Nov 25, 2026 3:00 PM to 4:00 PM
  const en =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:\s*\([^)\n]{1,12}\))?\s*,?\s*(?:from\s+|at\s+)?(\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)\s*(?:to|-|–|—)\s*(\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)/i.exec(
      text,
    );
  if (en) {
    const month = englishMonths[en[1].toLowerCase()];
    const start = parseClockTime(en[4]);
    const end = parseClockTime(en[5]);
    if (month && start && end) {
      return {
        year: Number(en[3]),
        month,
        day: Number(en[2]),
        startHour: start.hour,
        startMinute: start.minute,
        endHour: end.hour,
        endMinute: end.minute,
      };
    }
  }

  return null;
}

function extractLocation(body: string): string {
  if (/(?:地点|会议地点|面试地点|location)\s*(?:不变|保持不变|unchanged)/i.test(body)) {
    return "";
  }
  const explicit =
    /(?:面试地点|会议地点|地点|location)\s*(?:为|在|[:：])\s*([^，。,；;\n]{2,80})/i.exec(body);
  if (explicit?.[1]) return explicit[1].trim();
  const known =
    /(线上会议|腾讯会议(?:[^\s，。,；;\n]{0,40})|飞书会议(?:[^\s，。,；;\n]{0,40})|Zoom(?:\s*[^\s，。,；;\n]{0,40})?|Google\s+Meet|视频面试|现场面试)/i.exec(
      body,
    );
  return known?.[1]?.trim() ?? "";
}

function extractReference(mail: Mail, company?: string, round?: string): string | undefined {
  const explicit = /\b([A-Z]{2,10}-\d{4}-\d{2,6})\b/.exec(`${mail.subject}\n${mail.body}`)?.[1];
  if (explicit) return explicit;
  if (company && round && mail.threadId?.trim() && mail.from?.trim()) {
    // Deterministic thread+sender+company+round key links invite/reschedule/cancel in one thread
    // while keeping different rounds (e.g. 一面 vs 二面) separate.
    const digest = hash(
      JSON.stringify([
        normalize(mail.from),
        mail.threadId.trim(),
        normalize(company),
        normalize(round),
      ]),
    );
    return `NL-${digest.slice(0, 8).toUpperCase()}`;
  }
  return undefined;
}

/**
 * Extract partial candidate fields for ambiguous natural-language interview emails
 * so the user can review and confirm missing details without manual re-entry.
 */
export function extractNaturalInterviewCandidate(mail: Mail): InterviewCandidateDraft {
  const action = extractAction(mail);
  const company = extractCompany(mail);
  const round = extractRound(mail);
  const reference = extractReference(mail, company, round);
  const tz = extractTimeZone(`${mail.subject}\n${mail.body}`);
  const location = extractLocation(mail.body);

  let targetText = mail.body;
  if (action === "reschedule") {
    const afterChange =
      /(?:改为|改至|改期为|改期至|调整为|调整至|延期至|变更为|推迟至|rescheduled?\s+to|moved\s+to|changed\s+to|new\s+time[:：]?)\s*([\s\S]+)/i.exec(
        mail.body,
      );
    if (afterChange?.[1]) targetText = afterChange[1];
  }
  const range = extractDateTimeRangeFromText(targetText) ?? extractDateTimeRangeFromText(mail.body);

  let start: string | undefined;
  let end: string | undefined;
  if (range && tz.value) {
    try {
      start = resolveZonedIso(
        range.year,
        range.month,
        range.day,
        range.startHour,
        range.startMinute,
        tz.value,
      );
      end = resolveZonedIso(
        range.year,
        range.month,
        range.day,
        range.endHour,
        range.endMinute,
        tz.value,
      );
    } catch {
      // Invalid calendar date or range stays unset and reported via missingFields.
    }
  }

  const missingFields: string[] = [];
  if (!company) missingFields.push("company");
  if (!round) missingFields.push("round");
  if (!reference) missingFields.push("reference");
  if (!action) missingFields.push("action");
  if (action !== "cancel") {
    if (!tz.value) missingFields.push("timeZone");
    if (!start || !end) missingFields.push("start_end");
  }

  return {
    ...(company ? { company } : {}),
    ...(round ? { round } : {}),
    ...(reference ? { reference } : {}),
    ...(action ? { action } : {}),
    ...(start ? { start } : {}),
    ...(end ? { end } : {}),
    ...(tz.value ? { timeZone: tz.value } : {}),
    ...(location ? { location } : {}),
    missingFields,
  };
}

/**
 * Deterministic natural-language interview email parser (N1).
 * Only auto-accepts emails with unambiguous company, round, action, explicit absolute date/time
 * range, and valid IANA time zone (or cancel with clear identity). Ambiguous relative dates
 * ("周三下午三点") or missing time zones throw and remain in `book.issues` with a candidate draft.
 */
export function parseNaturalInterviewMail(mail: Mail): InterviewEvent {
  if (!z.iso.datetime({ offset: true }).safeParse(mail.date).success) {
    throw new Error("The source email needs a valid sent time.");
  }
  if (mail.body.length > 12000) {
    throw new Error("The interview email is too long to process safely.");
  }
  if (!/面试|interview|一面|二面|三面|终面|hr面|笔试/i.test(`${mail.subject}\n${mail.body}`)) {
    throw new Error("The email does not clearly describe an interview arrangement.");
  }

  const tzInfo = extractTimeZone(`${mail.subject}\n${mail.body}`);
  if (tzInfo.invalid) {
    throw new Error(`Invalid time zone "${tzInfo.invalid}". Confirm the exact IANA time zone.`);
  }

  const candidate = extractNaturalInterviewCandidate(mail);
  if (!candidate.company || !candidate.round || !candidate.reference) {
    throw new Error("Confirm the company, round and interview ID before tracking this email.");
  }
  if (!candidate.action) {
    throw new Error("Confirm whether this email invites, reschedules or cancels an interview.");
  }

  const base: InterviewEvent = {
    mail,
    company: candidate.company,
    round: candidate.round,
    reference: candidate.reference,
    action: candidate.action,
    location: candidate.location ?? "",
  };
  if (candidate.action === "cancel") return base;

  if (!candidate.timeZone) {
    throw new Error(
      "Confirm the explicit IANA time zone before tracking this natural-language email.",
    );
  }
  if (!candidate.start || !candidate.end) {
    throw new Error(
      "Confirm the exact calendar date and start/end time range before tracking this email.",
    );
  }
  const checked = eventDraftSchema.safeParse({
    title: candidate.reference,
    start: candidate.start,
    end: candidate.end,
    timeZone: candidate.timeZone,
  });
  if (!checked.success) {
    throw new Error("The interview date, time range or time zone is invalid.");
  }
  for (const value of [candidate.start, candidate.end]) {
    const local = localDateTime(value, candidate.timeZone);
    if (`${local.date}T${local.time}` !== value.slice(0, 16)) {
      throw new Error("The time-zone name and timestamp offset disagree.");
    }
  }
  return {
    ...base,
    start: candidate.start,
    end: candidate.end,
    timeZone: candidate.timeZone,
  };
}
