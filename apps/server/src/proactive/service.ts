import { createHash } from "node:crypto";
import type { AgentTask } from "../../../../packages/domain/src/agent.ts";
import type { FeedItem } from "../../../../packages/domain/src/feed.ts";
import type { ActionProposal, Mail } from "../../../../packages/domain/src/index.ts";
import type { AgentMemory } from "../../../../packages/domain/src/memory.ts";
import {
  type ProactiveDecisionLevel,
  type ProactiveDispatchRecord,
  type ProactiveEvent,
  type ProactiveLoopState,
  type ProactiveScheduleInput,
  type PushProactiveEventInput,
  proactiveScheduleSchema,
  pushProactiveEventSchema,
} from "../../../../packages/domain/src/proactive.ts";
import type { AgentService } from "../engine/service.ts";
import type { TaskContext } from "../engine/worker.ts";
import { AppError } from "../errors.ts";
import { backgroundFailure } from "../log.ts";
import { ProactiveDeliveryService } from "./delivery.ts";
import {
  calendarSnapshotFromEvents,
  diffCalendarEvents,
  diffFeedEvents,
  diffMailEvents,
  eventHash,
  normalizePushedEvent,
} from "./sensors.ts";
import { evaluateProactiveEvent } from "./triage.ts";

const stateCollection = "proactive-state";
const dispatchCollection = "proactive-dispatches";
const stateId = "loop";
const digestHash = (value: string) => createHash("sha256").update(value).digest("hex");
const proactiveTaskId = digestHash("task:proactive-loop");

export class ProactiveService {
  readonly delivery: ProactiveDeliveryService;

  constructor(private readonly agent: AgentService) {
    this.delivery = new ProactiveDeliveryService(agent.db, agent.config);
  }

  private async state(owner: string): Promise<ProactiveLoopState> {
    const empty: ProactiveLoopState = {
      id: stateId,
      revision: 0,
      enabled: false,
      intervalMinutes: 5,
      nextRunAt: null,
      seenFingerprints: [],
      mailCursorIds: [],
      feedCursorIds: [],
      calendarSnapshot: {},
      digestQueue: [],
    };
    return (
      (await this.agent.db.get<ProactiveLoopState>(owner, stateCollection, stateId)) ??
      (await this.agent.db.insertIfAbsent(owner, stateCollection, empty)) ??
      (await this.agent.db.get<ProactiveLoopState>(owner, stateCollection, stateId)) ??
      empty
    );
  }

  private async mutateState(
    owner: string,
    change: (current: ProactiveLoopState) => Partial<ProactiveLoopState> | undefined,
  ): Promise<ProactiveLoopState> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await this.state(owner);
      const patch = change(current);
      if (!patch) return current;
      const saved = await this.agent.db.compareAndSwap<ProactiveLoopState>(
        owner,
        stateCollection,
        stateId,
        { revision: current.revision },
        { ...patch, revision: current.revision + 1 },
      );
      if (saved) return saved;
    }
    throw new AppError("Proactive loop state changed concurrently. Please retry.", 409);
  }

  async status(owner: string) {
    const [loopState, dispatches, task, deliveryStatus] = await Promise.all([
      this.state(owner),
      this.agent.db.list<ProactiveDispatchRecord>(owner, dispatchCollection),
      this.agent.db.get<AgentTask>(owner, "tasks", proactiveTaskId),
      this.delivery.listChannels(owner),
    ]);
    const byDecision: Record<ProactiveDecisionLevel, number> = {
      ignore: 0,
      digest: 0,
      notify: 0,
      act_plan: 0,
    };
    for (const item of dispatches) {
      byDecision[item.triage.decision]++;
    }
    return {
      enabled: loopState.enabled,
      intervalMinutes: loopState.intervalMinutes,
      lastRunAt: loopState.lastRunAt,
      nextRunAt: loopState.nextRunAt,
      taskStatus: task?.status ?? null,
      digestQueueCount: loopState.digestQueue.length,
      digestQueue: loopState.digestQueue,
      stats: {
        totalDispatches: dispatches.length,
        byDecision,
      },
      recentDispatches: dispatches.slice(0, 30),
      channels: deliveryStatus.channels,
      recentDeliveries: deliveryStatus.recentDeliveries,
    };
  }

  /** Enable or update durable periodic proactive sensing backed by TaskWorker leases. */
  async configureSchedule(owner: string, raw: ProactiveScheduleInput, now = Date.now()) {
    const input = proactiveScheduleSchema.parse(raw);
    const nextRunAt = input.enabled ? new Date(now).toISOString() : null;
    await this.mutateState(owner, () => ({
      enabled: input.enabled,
      intervalMinutes: input.intervalMinutes,
      nextRunAt,
    }));
    if (input.enabled) {
      await this.ensureTaskQueued(owner);
    } else {
      const task = await this.agent.db.get<AgentTask>(owner, "tasks", proactiveTaskId);
      if (task && !["paused", "cancelled", "succeeded", "failed"].includes(task.status)) {
        await this.agent.control(owner, task.id, "pause").catch(() => undefined);
      }
    }
    return this.status(owner);
  }

  private async ensureTaskQueued(owner: string) {
    const task = await this.agent.createTask(
      owner,
      {
        kind: "proactive",
        title: "Proactive sensing loop",
        prompt:
          "Sense mail, discovery feed, and calendar changes; triage by user memory and plan safe proactive actions.",
      },
      "proactive-loop",
    );
    if (["scheduled", "paused", "cancelled", "failed", "succeeded"].includes(task.status)) {
      await this.agent.db.compareAndSwap(
        owner,
        "tasks",
        task.id,
        { status: task.status, leaseId: task.leaseId ?? null },
        { status: "queued", error: null, question: null, nextRunAt: null },
      );
    }
    return task;
  }

  /** Called by AgentService.maintain() to enqueue due proactive sensing tasks across owners. */
  async scheduleDue(now = Date.now()) {
    const rows = await this.agent.db.scan<ProactiveLoopState>(stateCollection);
    for (const { owner, value } of rows) {
      if (value.id !== stateId || !value.enabled) continue;
      if (value.nextRunAt && Date.parse(value.nextRunAt) > now) continue;
      await this.ensureTaskQueued(owner).catch((error) =>
        backgroundFailure("schedule proactive loop", error),
      );
    }
  }

  /** Event-driven push entry: immediately normalizes, triages, and dispatches pushed events. */
  async pushEvents(
    owner: string,
    rawEvents: readonly PushProactiveEventInput[],
    now = Date.now(),
  ): Promise<ProactiveDispatchRecord[]> {
    const normalized = rawEvents.map((raw) =>
      normalizePushedEvent(pushProactiveEventSchema.parse(raw), now),
    );
    return this.ingestEvents(owner, normalized, now);
  }

  /** Core unified Proactive Loop pipeline: Dedup -> Memory Triage -> Safe Dispatch. */
  async ingestEvents(
    owner: string,
    events: readonly ProactiveEvent[],
    now = Date.now(),
  ): Promise<ProactiveDispatchRecord[]> {
    if (!events.length) return [];
    const [memories, currentEvents] = await Promise.all([
      this.agent.db.list<AgentMemory>(owner, "memories"),
      this.agent.workspace.events(owner).catch(() => []),
    ]);

    const processedAt = new Date(now).toISOString();
    const results: ProactiveDispatchRecord[] = [];
    const newFingerprints: string[] = [];
    const newDigestItems: ProactiveLoopState["digestQueue"] = [];

    for (const event of events) {
      const dispatchId = event.fingerprint;
      const existing = await this.agent.db.get<ProactiveDispatchRecord>(
        owner,
        dispatchCollection,
        dispatchId,
      );
      if (existing) {
        results.push(existing);
        continue;
      }

      const triage = evaluateProactiveEvent(event, { memories, currentEvents, now });
      let status: ProactiveDispatchRecord["status"] = "ignored";
      let notificationId: string | undefined;
      let taskId: string | undefined;
      let actionId: string | undefined;

      if (triage.decision === "digest") {
        status = "digested";
        newDigestItems.push({
          eventId: event.id,
          fingerprint: event.fingerprint,
          source: event.source,
          title: event.title,
          summary: event.summary,
          importance: triage.importance,
          occurredAt: event.occurredAt,
        });
      } else if (triage.decision === "notify") {
        status = "notified";
        const notifyKey = `proactive:notify:${event.fingerprint}`;
        await this.agent.notify(
          owner,
          event.title,
          `${event.summary}\n依据：${triage.reasons.join("；")}`,
          undefined,
          notifyKey,
        );
        await this.agent.threads
          .appendToMainChat(owner, {
            id: `proactive-${event.fingerprint.slice(0, 16)}`,
            content: `${event.title}\n\n${event.summary}${triage.reasons.length ? `\n\n（${triage.reasons.join("；")}）` : ""}`,
            createdAt: processedAt,
          })
          .catch(() => undefined);
        notificationId = digestHash(notifyKey);
      } else if (triage.decision === "act_plan") {
        if (triage.plannedAction.kind === "prepare_action" && triage.plannedAction.actionProposal) {
          // External side-effect actions ALWAYS pass through T3 ActionService governance gate.
          try {
            const proposal = await this.agent.actions.propose(
              owner,
              triage.plannedAction.actionProposal,
              `proactive:action:${event.fingerprint}`,
            );
            actionId = proposal.id;
            status = "proposed";
            const notifyKey = `proactive:proposal:${event.fingerprint}`;
            await this.agent.notify(
              owner,
              `待确认：${proposal.title}`,
              `${triage.reasons.join("；")}。已准备审批提案，确认后才会写入外部日历。`,
              undefined,
              notifyKey,
            );
            await this.agent.threads
              .appendToMainChat(owner, {
                id: `proactive-prop-${event.fingerprint.slice(0, 16)}`,
                content: `待确认操作：${proposal.title}\n${triage.reasons.join("；")}。\n请在右侧「批准」栏确认后再执行。`,
                createdAt: processedAt,
              })
              .catch(() => undefined);
            notificationId = digestHash(notifyKey);
          } catch {
            // If disconnected or proposal validation fails, fall back cleanly to delegating a review task.
            const task = await this.agent.createTask(
              owner,
              {
                kind: "agent",
                title: triage.plannedAction.title ?? `处理事件：${event.title}`,
                prompt: `事件：${event.title}（${event.summary}）。依据：${triage.reasons.join("；")}`,
                input: { proactiveEventId: event.id, source: event.source },
              },
              `proactive:task:${event.fingerprint}`,
            );
            taskId = task.id;
            status = "planned";
          }
        } else {
          const isFeed = triage.plannedAction.taskKind === "feed";
          const task = await this.agent.createTask(
            owner,
            {
              kind: triage.plannedAction.taskKind ?? "agent",
              title: triage.plannedAction.title ?? `主动处理：${event.title}`,
              prompt: triage.plannedAction.prompt ?? `${event.title}: ${event.summary}`,
              input: {
                proactiveEventId: event.id,
                source: event.source,
                ...(isFeed
                  ? {
                      feedItemId: event.payload.feedItemId,
                      topic: event.payload.topic,
                      evidenceUrl: event.payload.url,
                      evidenceTitle: event.title,
                      evidenceExcerpt: event.summary,
                    }
                  : {}),
              },
            },
            `proactive:task:${event.fingerprint}`,
          );
          taskId = task.id;
          status = "planned";
          const notifyKey = `proactive:plan:${event.fingerprint}`;
          await this.agent.notify(
            owner,
            `已主动规划任务：${task.title}`,
            `${triage.conflicts.length ? `冲突：${triage.conflicts.join("；")}\n` : ""}依据：${triage.reasons.join("；")}`,
            task.id,
            notifyKey,
          );
          notificationId = digestHash(notifyKey);
        }
      }

      const record: ProactiveDispatchRecord = {
        id: dispatchId,
        event,
        triage,
        status,
        ...(notificationId ? { notificationId } : {}),
        ...(taskId ? { taskId } : {}),
        ...(actionId ? { actionId } : {}),
        processedAt,
      };
      const saved =
        (await this.agent.db.insertIfAbsent(owner, dispatchCollection, record)) ??
        (await this.agent.db.get<ProactiveDispatchRecord>(owner, dispatchCollection, dispatchId)) ??
        record;

      // Best-effort out-of-band webhook delivery (Feishu / WeCom / DingTalk / Generic)
      // for notify and act_plan decisions; strictly deduped & fault-isolated.
      if (triage.decision === "notify" || triage.decision === "act_plan") {
        await this.delivery
          .deliver(
            owner,
            {
              title: event.title,
              summary: event.summary,
              decision: triage.decision,
              importance: triage.importance,
              source: event.source,
              reasons: triage.reasons,
              conflicts: triage.conflicts,
              actionId,
              taskId,
              occurredAt: event.occurredAt,
            },
            event.fingerprint,
            now,
          )
          .catch(() => undefined);
      }

      results.push(saved);
      newFingerprints.push(event.fingerprint);
    }

    if (newFingerprints.length || newDigestItems.length) {
      await this.mutateState(owner, (current) => ({
        seenFingerprints: [...new Set([...current.seenFingerprints, ...newFingerprints])].slice(
          -1000,
        ),
        digestQueue: [
          ...current.digestQueue,
          ...newDigestItems.filter(
            (item) => !current.digestQueue.some((q) => q.fingerprint === item.fingerprint),
          ),
        ].slice(-50),
      }));
    }

    return results;
  }

  /**
   * Scheduled Pull sensor sweep: diffs Mail, Feed (media/discoveries), and Calendar
   * against persisted cursors/snapshots and runs all new unified events through the Loop.
   */
  async poll(
    owner: string,
    guard: () => Promise<void> = async () => {},
    now = Date.now(),
  ): Promise<{ events: ProactiveEvent[]; dispatches: ProactiveDispatchRecord[] }> {
    await guard();
    const current = await this.state(owner);

    const [mails, events, feedStatus] = await Promise.all([
      this.agent.workspace.searchMail(owner, "").catch(() => []),
      this.agent.workspace.events(owner).catch(() => []),
      this.agent.feed.status(owner).catch(() => ({ items: [] as FeedItem[] })),
    ]);
    await guard();

    const mailDiff = diffMailEvents(current.mailCursorIds, mails, now);
    const feedDiff = diffFeedEvents(current.feedCursorIds, feedStatus.items, now);
    const calendarDiff =
      Object.keys(current.calendarSnapshot).length === 0
        ? { events: [] as ProactiveEvent[], nextSnapshot: calendarSnapshotFromEvents(events) }
        : diffCalendarEvents(current.calendarSnapshot, events, now);

    const sensedEvents = [...mailDiff.events, ...feedDiff.events, ...calendarDiff.events];
    const dispatches = await this.ingestEvents(owner, sensedEvents, now);

    const runAt = new Date(now).toISOString();
    await this.mutateState(owner, (latest) => ({
      lastRunAt: runAt,
      nextRunAt: latest.enabled
        ? new Date(now + latest.intervalMinutes * 60_000).toISOString()
        : null,
      mailCursorIds: mailDiff.nextCursorIds,
      feedCursorIds: feedDiff.nextCursorIds,
      calendarSnapshot: calendarDiff.nextSnapshot,
    }));

    return { events: sensedEvents, dispatches };
  }

  /** Durable TaskWorker execution entry for leased periodic proactive sensing. */
  async run(owner: string, task: AgentTask, ctx: TaskContext): Promise<Partial<AgentTask>> {
    await ctx.guard();
    const { events, dispatches } = await this.poll(owner, () => ctx.guard());
    const loopState = await this.state(owner);
    const nowMs = Date.now();
    const localNow = new Date(nowMs);
    const localDateKey = `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, "0")}-${String(localNow.getDate()).padStart(2, "0")}`;
    if (
      loopState.enabled &&
      loopState.lastBriefingDate !== localDateKey &&
      localNow.getHours() >= 8
    ) {
      await this.sendDailyBriefing(owner, { now: nowMs }).catch(() => undefined);
    }
    const summary = `Sensed ${events.length} events · ${dispatches.filter((d) => d.status === "planned" || d.status === "proposed").length} planned/proposed · ${dispatches.filter((d) => d.status === "notified").length} notified`;
    await ctx.event("result", "Proactive sensing cycle complete", summary);
    return {
      status: loopState.enabled ? "scheduled" : "paused",
      nextRunAt: loopState.enabled
        ? new Date(Date.now() + loopState.intervalMinutes * 60_000).toISOString()
        : undefined,
      result: summary,
      plan: task.plan.map((step) => ({ ...step, status: "succeeded" })),
    };
  }

  /**
   * Composes a Muse-style daily briefing strictly from real workspace data (calendar,
   * unread mail, pending T3 approvals, and active goals) and posts it directly into
   * the owner's main chat thread (plus optional Feishu/WeCom/DingTalk webhook push).
   */
  async sendDailyBriefing(
    owner: string,
    options: { now?: number; force?: boolean } = {},
  ): Promise<{ appended: boolean; threadId: string; dateKey: string; content: string }> {
    const now = options.now ?? Date.now();
    const local = new Date(now);
    const dateKey = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    const state = await this.state(owner);
    if (!options.force && state.lastBriefingDate === dateKey) {
      const main = await this.agent.threads.ensureMainThread(owner);
      return { appended: false, threadId: main.threadId, dateKey, content: "" };
    }

    const [snapshot, pendingActions, goals] = await Promise.all([
      this.agent.workspace.snapshot(owner).catch(() => null),
      this.agent.db.list<ActionProposal>(owner, "actions").catch(() => [] as ActionProposal[]),
      this.agent.db
        .list<{ id: string; title: string; status: string }>(owner, "goals")
        .catch(() => [] as Array<{ id: string; title: string; status: string }>),
    ]);
    const events = snapshot?.events ?? [];
    const mails = snapshot?.mail ?? [];

    const todayEvents = events
      .filter((ev) => ev.start.startsWith(dateKey))
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 6);
    const unreadMail = mails.filter((m) => m.unread).slice(0, 5);
    const awaiting = pendingActions.filter((a) => a.status === "awaiting_review");
    const activeGoals = goals.filter((g) => g.status === "active").slice(0, 5);

    const lines: string[] = [`${local.getMonth() + 1}月${local.getDate()}日简报`];
    if (todayEvents.length) {
      lines.push("", "今日日程：");
      for (const ev of todayEvents) {
        const hhmm = ev.allDay ? "全天" : ev.start.slice(11, 16);
        lines.push(`- ${hhmm} ${ev.title}${ev.location ? `（${ev.location}）` : ""}`);
      }
    } else {
      lines.push("", "今日日程：暂无已排定事件。");
    }
    if (unreadMail.length) {
      lines.push("", `未读邮件（${unreadMail.length} 封）：`);
      for (const mail of unreadMail) {
        lines.push(`- ${mail.subject}（${mail.sender}）`);
      }
    }
    if (awaiting.length) {
      lines.push("", `待确认审批：${awaiting.length} 项（请在右侧「批准」栏查看）`);
    }
    if (activeGoals.length) {
      lines.push("", `进行中目标：${activeGoals.map((g) => g.title).join("、")}`);
    }
    lines.push("", "需要调整安排直接回我就行。");

    const content = lines.join("\n");
    const msgId = options.force
      ? `proactive-briefing-${dateKey}-${now}`
      : `proactive-briefing-${dateKey}`;
    const result = await this.agent.threads.appendToMainChat(owner, {
      id: msgId,
      content,
      createdAt: new Date(now).toISOString(),
    });
    await this.mutateState(owner, () => ({ lastBriefingDate: dateKey }));
    await this.delivery
      .deliver(
        owner,
        {
          title: `${local.getMonth() + 1}月${local.getDate()}日主动简报`,
          summary: content,
          decision: "notify",
          importance: 0.65,
          source: "calendar",
          reasons: ["每日主动简报已同步至主聊天"],
        },
        msgId,
        now,
      )
      .catch(() => undefined);
    return { ...result, dateKey, content };
  }

  /** Flush accumulated low/medium-priority digest events into one consolidated notification. */
  async flushDigest(owner: string, now = Date.now()) {
    const current = await this.state(owner);
    if (!current.digestQueue.length) return { flushed: 0, notificationId: null };
    const items = current.digestQueue;
    const key = `proactive:digest:${now}:${items.map((i) => i.fingerprint).join(",")}`;
    const body = items
      .map((item, idx) => `${idx + 1}. [${item.source}] ${item.title} — ${item.summary}`)
      .join("\n");
    const title = `主动感知摘要（${items.length} 条）`;
    await this.agent.notify(owner, title, body, undefined, key);
    await this.agent.threads
      .appendToMainChat(owner, {
        id: `proactive-digest-${digestHash(key).slice(0, 16)}`,
        content: `${title}\n\n${body}`,
        createdAt: new Date(now).toISOString(),
      })
      .catch(() => undefined);
    const maxImportance = Math.max(...items.map((i) => i.importance), 0.4);
    await this.delivery
      .deliver(
        owner,
        {
          title,
          summary: body,
          decision: "digest",
          importance: maxImportance,
          source: "digest",
          reasons: [`汇总 ${items.length} 条中低优先级动态，避免频繁打扰`],
        },
        key,
        now,
      )
      .catch(() => undefined);
    await this.mutateState(owner, () => ({ digestQueue: [] }));
    return { flushed: items.length, notificationId: digestHash(key) };
  }

  /** Internal event bus hook: emit newly ingested interview mails into the Proactive Loop. */
  async onInterviewMailsIngested(owner: string, mails: readonly Mail[], now = Date.now()) {
    if (!mails.length) return [];
    const { events } = diffMailEvents([], mails, now);
    const pushed = events.map((event) => ({ ...event, trigger: "event_push" as const }));
    return this.ingestEvents(owner, pushed, now);
  }

  /** Internal event bus hook: emit newly discovered feed items into the Proactive Loop. */
  async onFeedItemsDiscovered(owner: string, items: readonly FeedItem[], now = Date.now()) {
    if (!items.length) return [];
    const { events } = diffFeedEvents([], items, now);
    const pushed = events.map((event) => ({ ...event, trigger: "event_push" as const }));
    return this.ingestEvents(owner, pushed, now);
  }

  /** Internal event bus hook: emit meaningful web monitor changes into the Proactive Loop. */
  async onMonitorChanged(
    owner: string,
    params: { monitorId: string; title: string; url: string; summary: string; key: string },
    now = Date.now(),
  ) {
    const receivedAt = new Date(now).toISOString();
    const fingerprint = eventHash(`monitor.changed:${params.key}`);
    const event: ProactiveEvent = {
      id: fingerprint.slice(0, 24),
      source: "monitor",
      type: "monitor.changed",
      trigger: "event_push",
      fingerprint,
      title: `监控变更：${params.title}`,
      summary: `${params.url} · ${params.summary}`.slice(0, 400),
      occurredAt: receivedAt,
      receivedAt,
      payload: {
        monitorId: params.monitorId,
        url: params.url,
      },
    };
    return this.ingestEvents(owner, [event], now);
  }

  /** Internal event bus hook: emit approved calendar writes into the Proactive Loop for conflict checks. */
  async onCalendarActionExecuted(owner: string, proposal: ActionProposal, now = Date.now()) {
    if (
      proposal.status !== "succeeded" ||
      !["calendar.create", "calendar.update", "calendar.delete"].includes(proposal.kind)
    ) {
      return [];
    }
    const receivedAt = new Date(now).toISOString();
    const type =
      proposal.kind === "calendar.create"
        ? "calendar.created"
        : proposal.kind === "calendar.update"
          ? "calendar.updated"
          : "calendar.deleted";
    const data = proposal.data as Record<string, unknown>;
    const start = typeof data.start === "string" ? data.start : undefined;
    const end = typeof data.end === "string" ? data.end : undefined;
    const eventTitle = typeof data.title === "string" ? data.title : proposal.title;
    let eventId = typeof data.eventId === "string" ? data.eventId : undefined;
    if (!eventId && proposal.kind === "calendar.create" && start && end) {
      // Resolve the created event's ID so conflict detection never flags the new event against itself.
      const events = await this.agent.workspace.events(owner).catch(() => []);
      eventId = events.find(
        (ev) => ev.title === eventTitle && ev.start === start && ev.end === end,
      )?.id;
    }
    const fingerprint = eventHash(`calendar.action:${proposal.id}:${proposal.hash}`);
    const event: ProactiveEvent = {
      id: fingerprint.slice(0, 24),
      source: "calendar",
      type,
      trigger: "event_push",
      fingerprint,
      title:
        type === "calendar.created"
          ? `日程已创建：${eventTitle}`
          : type === "calendar.updated"
            ? `日程已更新：${eventTitle}`
            : `日程已删除：${eventTitle}`,
      summary: start && end ? `${start} ~ ${end}` : (proposal.result ?? proposal.title),
      occurredAt: start?.includes("T") ? start : receivedAt,
      receivedAt,
      payload: {
        actionId: proposal.id,
        eventId,
        eventTitle,
        start,
        end,
        timeZone: typeof data.timeZone === "string" ? data.timeZone : undefined,
      },
    };
    return this.ingestEvents(owner, [event], now);
  }
}
