import type { Mail } from "./index.ts";

export type InterviewChange = "invite" | "reschedule" | "cancel";
export type InterviewOutcome = "applied" | "duplicate" | "outdated" | "needs_review";
export interface InterviewEvent {
  mail: Mail;
  company: string;
  round: string;
  reference: string;
  action: InterviewChange;
  start?: string;
  end?: string;
  timeZone?: string;
  location: string;
}
export interface InterviewHistory {
  event: InterviewEvent;
  receivedAt: string;
  outcome: InterviewOutcome;
  previousStart?: string;
  reason?: string;
}
export interface InterviewItem {
  id: string;
  company: string;
  round: string;
  reference: string;
  status: "scheduled" | "cancelled" | "needs_review";
  version: number;
  start?: string;
  end?: string;
  timeZone?: string;
  location: string;
  latestSentAt: string;
  effectiveMessageId: string;
  history: InterviewHistory[];
  reminder: {
    key: string;
    at: string;
    status: "pending" | "due" | "missed";
  } | null;
}
export interface InterviewCandidateDraft {
  company?: string;
  round?: string;
  reference?: string;
  action?: InterviewChange;
  start?: string;
  end?: string;
  timeZone?: string;
  location?: string;
  missingFields: string[];
}
export interface InterviewIssue {
  id: string;
  mail: Mail;
  reason: string;
  candidate?: InterviewCandidateDraft;
}
export interface InterviewBook {
  id: string;
  revision: number;
  connectionId: string;
  items: InterviewItem[];
  issues: InterviewIssue[];
  receipts: { id: string; fingerprint: string }[];
  checkedAt?: string;
}
