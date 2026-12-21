import type { Mail } from "../../../../packages/domain/src/index.ts";
import type {
  InterviewBook,
  InterviewEvent,
  InterviewItem,
} from "../../../../packages/domain/src/interviews.ts";
import type { AgentMemory } from "../../../../packages/domain/src/memory.ts";
import type { Store } from "../db.ts";
import { AppError } from "../errors.ts";
import { invalidateStaleInterviewProposals } from "../governance/guards.ts";
import { resolveEffectivePreference } from "../memory/reconciler.ts";
import type { WorkspaceService } from "../workspace.ts";
import { applyConfirmedInterviewIssue, applyInterviewMails, interviewHash } from "./events.ts";

export class InterviewService {
  constructor(
    private readonly db: Store,
    private readonly workspace: WorkspaceService,
    private readonly onMailsApplied?: (owner: string, mails: Mail[], now: number) => Promise<void>,
  ) {}

  async connection(owner: string) {
    const connection = await this.workspace.connection(owner);
    if (!connection) throw new AppError("Connect Google before tracking interview mail.", 409);
    return connection;
  }

  private empty(connectionId: string): InterviewBook {
    return {
      id: interviewHash(connectionId),
      revision: 0,
      connectionId,
      items: [],
      issues: [],
      receipts: [],
    };
  }

  async snapshot(owner: string): Promise<InterviewBook> {
    const connection = await this.connection(owner);
    return (
      (await this.db.get<InterviewBook>(owner, "interview-books", interviewHash(connection.id))) ??
      this.empty(connection.id)
    );
  }

  async summary(owner: string) {
    const book = await this.snapshot(owner);
    const clip = (mail: Mail) => ({ ...mail, body: mail.body.slice(0, 2000) });
    return {
      checkedAt: book.checkedAt,
      total: book.items.length,
      items: book.items.slice(0, 20).map(({ history, ...item }) => ({
        ...item,
        historyCount: history.length,
        history: history.slice(-5).map(({ event, ...change }) => ({
          ...change,
          event: { ...event, mail: clip(event.mail) },
        })),
      })),
      issues: book.issues.slice(0, 20).map((issue) => ({ ...issue, mail: clip(issue.mail) })),
      truncated:
        book.items.length > 20 ||
        book.issues.length > 20 ||
        book.items.some(
          (item) =>
            item.history.length > 5 ||
            item.history.some((entry) => entry.event.mail.body.length > 2000),
        ) ||
        book.issues.some((issue) => issue.mail.body.length > 2000),
    };
  }

  async ingest(
    owner: string,
    connectionId: string,
    mails: Mail[],
    now = Date.now(),
    guard: () => Promise<void> = async () => {},
  ) {
    const empty = this.empty(connectionId);
    await this.db.insertIfAbsent(owner, "interview-books", empty);
    for (let attempt = 0; attempt < 10; attempt++) {
      await guard();
      if ((await this.connection(owner)).id !== connectionId)
        throw new AppError("Google connection changed during interview tracking.", 409);
      const previous = await this.db.get<InterviewBook>(owner, "interview-books", empty.id);
      if (!previous)
        throw new AppError("Interview state is unavailable. Refresh and try again.", 409);
      const memories = await this.db.list<AgentMemory>(owner, "memories");
      const resolveLeadMinutes = (item: InterviewItem) => {
        const resolved = resolveEffectivePreference(
          memories,
          "interview.reminder_lead_minutes",
          {
            kind: "interview",
            id: item.id,
            reference: item.reference,
            company: item.company,
            round: item.round,
          },
          now,
        );
        return typeof resolved?.value === "number" && resolved.value > 0 ? resolved.value : 24 * 60;
      };
      const next = applyInterviewMails(previous, mails, now, resolveLeadMinutes);
      const saved = await this.db.compareAndSwap<InterviewBook>(
        owner,
        "interview-books",
        empty.id,
        { revision: previous.revision },
        { ...next },
      );
      if (saved) {
        await invalidateStaleInterviewProposals(this.db, owner, saved.items, now);
        if (this.onMailsApplied) {
          const prevReceiptIds = new Set(previous.receipts.map((r) => r.id));
          const newlyAppliedIds = new Set<string>();
          for (const item of saved.items) {
            for (const entry of item.history) {
              if (
                !prevReceiptIds.has(entry.event.mail.id) &&
                (entry.outcome === "applied" || entry.outcome === "needs_review")
              ) {
                newlyAppliedIds.add(entry.event.mail.id);
              }
            }
          }
          const newlyAppliedMails = mails.filter((m) => newlyAppliedIds.has(m.id));
          if (newlyAppliedMails.length > 0) {
            await this.onMailsApplied(owner, newlyAppliedMails, now).catch(() => undefined);
          }
        }
        return saved;
      }
    }
    throw new AppError("Interview state changed repeatedly. Please retry.", 409);
  }

  /**
   * Confirm an ambiguous interview email in `book.issues` with user-verified fields
   * and promote it into a tracked `InterviewItem` atomically via CAS.
   */
  async confirmIssue(
    owner: string,
    issueId: string,
    confirmed: Omit<InterviewEvent, "mail">,
    now = Date.now(),
  ): Promise<InterviewBook> {
    const connection = await this.connection(owner);
    const bookId = interviewHash(connection.id);
    for (let attempt = 0; attempt < 8; attempt++) {
      const previous = await this.db.get<InterviewBook>(owner, "interview-books", bookId);
      if (!previous) throw new AppError("Interview issue not found.", 404);
      const issue = previous.issues.find((entry) => entry.id === issueId);
      if (!issue) throw new AppError("Interview issue not found.", 404);
      const memories = await this.db.list<AgentMemory>(owner, "memories");
      const resolveLeadMinutes = (item: InterviewItem) => {
        const resolved = resolveEffectivePreference(
          memories,
          "interview.reminder_lead_minutes",
          {
            kind: "interview",
            id: item.id,
            reference: item.reference,
            company: item.company,
            round: item.round,
          },
          now,
        );
        return typeof resolved?.value === "number" && resolved.value > 0 ? resolved.value : 24 * 60;
      };
      let next: InterviewBook;
      try {
        next = applyConfirmedInterviewIssue(previous, issueId, confirmed, now, resolveLeadMinutes);
      } catch (error) {
        throw new AppError(
          error instanceof Error ? error.message : "Invalid confirmed interview details.",
          422,
        );
      }
      const saved = await this.db.compareAndSwap<InterviewBook>(
        owner,
        "interview-books",
        bookId,
        { revision: previous.revision },
        { ...next },
      );
      if (saved) {
        await invalidateStaleInterviewProposals(this.db, owner, saved.items, now);
        if (this.onMailsApplied) {
          await this.onMailsApplied(owner, [issue.mail], now).catch(() => undefined);
        }
        return saved;
      }
    }
    throw new AppError("Interview state changed repeatedly. Please retry.", 409);
  }

  async sync(owner: string, connectionId: string, guard: () => Promise<void>) {
    const matches = await Promise.all([
      this.workspace.searchMail(owner, "面试"),
      this.workspace.searchMail(owner, "interview"),
    ]);
    const candidates = [...new Map(matches.flat().map((mail) => [mail.id, mail])).values()];
    const threads = [...new Set(candidates.map((mail) => mail.threadId))].slice(0, 20);
    const messages: Mail[] = [];
    for (const thread of threads) {
      await guard();
      for (const mail of await this.workspace.thread(owner, thread)) {
        if (/面试|interview/i.test(`${mail.subject}\n${mail.body}`)) messages.push(mail);
      }
    }
    const unique = [...new Map(messages.map((mail) => [mail.id, mail])).values()];
    return this.ingest(owner, connectionId, unique, Date.now(), guard);
  }
}
