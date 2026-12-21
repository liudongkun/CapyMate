import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import {
  calendarSnapshotFromEvents,
  diffCalendarEvents,
  diffFeedEvents,
  diffMailEvents,
  normalizePushedEvent,
} from "../apps/server/src/proactive/sensors.ts";
import { evaluateProactiveEvent } from "../apps/server/src/proactive/triage.ts";
import type { AgentNotification, AgentTask } from "../packages/domain/src/agent.ts";
import type { ActionProposal, CalendarEvent } from "../packages/domain/src/index.ts";
import type { AgentMemory } from "../packages/domain/src/memory.ts";

const baseNow = Date.parse("2026-11-23T12:00:00+08:00");

function testConfig(dir: string): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "sample",
    intelligenceApiKey: "test-project-key-never-sent",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
  };
}

test("calendar, mail and feed sensors diff snapshots into canonical ProactiveEvents", () => {
  const initialEvents: CalendarEvent[] = [
    {
      id: "e1",
      calendarId: "primary",
      title: "组会",
      start: "2026-11-24T14:00:00+08:00",
      end: "2026-11-24T15:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "Room 1",
      description: "",
      attendees: [],
    },
    {
      id: "e2",
      calendarId: "primary",
      title: "待取消会议",
      start: "2026-11-24T16:00:00+08:00",
      end: "2026-11-24T17:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "",
      description: "",
      attendees: [],
    },
  ];
  const snap = calendarSnapshotFromEvents(initialEvents);
  const nextEvents: CalendarEvent[] = [
    { ...initialEvents[0], start: "2026-11-24T15:00:00+08:00", end: "2026-11-24T16:00:00+08:00" },
    {
      id: "e3",
      calendarId: "primary",
      title: "星河科技一面",
      start: "2026-11-25T15:00:00+08:00",
      end: "2026-11-25T16:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "线上",
      description: "",
      attendees: [],
    },
  ];
  const calDiff = diffCalendarEvents(snap, nextEvents, baseNow);
  assert.deepEqual(calDiff.events.map((e) => e.type).sort(), [
    "calendar.created",
    "calendar.deleted",
    "calendar.updated",
  ]);

  const mailDiff = diffMailEvents(
    [],
    [
      interviewDemoMail("invite"),
      {
        id: "sent-1",
        threadId: "t-sent",
        sender: "You",
        from: "alex@example.com",
        to: ["hr@example.com"],
        subject: "Sent reply",
        body: "Thanks",
        date: new Date(baseNow).toISOString(),
        unread: false,
        label: "Sent · local",
        attachments: [],
      },
    ],
    baseNow,
  );
  assert.equal(mailDiff.events.length, 1);
  assert.equal(mailDiff.events[0].type, "mail.interview_change");
  assert.equal(mailDiff.events[0].entity?.reference, "XH-2026-001");

  const feedDiff = diffFeedEvents(
    [],
    [
      {
        id: "f1",
        topic: "LLM Agent",
        title: "Context Engineering in Production Agents",
        url: "https://example.com/agent",
        source: "example.com",
        excerpt: "Budgeted memory and context architecture",
        foundAt: new Date(baseNow).toISOString(),
        action: true,
      },
      {
        id: "f2",
        topic: "Hidden",
        title: "Hidden item",
        url: "https://example.com/hidden",
        source: "example.com",
        excerpt: "",
        foundAt: new Date(baseNow).toISOString(),
        action: false,
        hidden: true,
      },
    ],
    baseNow,
  );
  assert.equal(feedDiff.events.length, 1);
  assert.equal(feedDiff.events[0].type, "feed.discovery");
});

test("memory-aware triage filters noise, catches calendar conflicts/profile rules, and personalizes feed", () => {
  const memories: AgentMemory[] = [
    {
      id: "mem-morning",
      text: "工作日早上10点前不要安排会议。",
      source: "You",
      createdAt: new Date(baseNow - 86_400_000).toISOString(),
    },
    {
      id: "mem-topics",
      text: "我日常关注 LLM Agent、上下文工程和分布式系统方向的技术动态。",
      source: "You",
      createdAt: new Date(baseNow - 86_400_000).toISOString(),
    },
  ];
  const existingEvents: CalendarEvent[] = [
    {
      id: "existing-1",
      calendarId: "primary",
      title: "团队周会",
      start: "2026-11-25T15:00:00+08:00",
      end: "2026-11-25T16:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "",
      description: "",
      attendees: [],
    },
  ];

  // 1. Promotional newsletter mail -> ignored (no interruption).
  const promo = evaluateProactiveEvent(
    normalizePushedEvent(
      {
        source: "mail",
        type: "mail.received",
        title: "限时特惠促销：全场优惠券今日截止（可退订）",
        summary: "newsletter unsubscribe promotion",
        payload: {},
      },
      baseNow,
    ),
    { memories, currentEvents: existingEvents, now: baseNow },
  );
  assert.equal(promo.decision, "ignore");

  // 2. Unrelated feed discovery -> digest (no push interruption).
  const unrelatedFeed = evaluateProactiveEvent(
    normalizePushedEvent(
      {
        source: "feed",
        type: "feed.discovery",
        title: "周末甜品烘焙食谱合集",
        summary: "戚风蛋糕与焦糖布丁家庭做法",
        payload: { feedItemId: "f-cake", topic: "美食", url: "https://example.com/cake" },
      },
      baseNow,
    ),
    { memories, currentEvents: existingEvents, now: baseNow },
  );
  assert.ok(unrelatedFeed.decision === "digest" || unrelatedFeed.decision === "ignore");

  // 3. Feed discovery matching user's LLM Agent / 上下文工程 profile -> act_plan research task.
  const matchedFeed = evaluateProactiveEvent(
    normalizePushedEvent(
      {
        source: "feed",
        type: "feed.discovery",
        title: "LLM Agent 上下文工程与分布式系统实战指南",
        summary: "深入解析 LLM Agent 上下文工程、长期记忆与分布式系统调度",
        payload: { feedItemId: "f-agent", topic: "LLM Agent", url: "https://example.com/agent" },
      },
      baseNow,
    ),
    { memories, currentEvents: existingEvents, now: baseNow },
  );
  assert.equal(matchedFeed.decision, "act_plan");
  assert.ok(matchedFeed.matchedMemoryIds.includes("mem-topics"));
  assert.equal(matchedFeed.plannedAction.kind, "delegate_task");

  // 4. Calendar event at 09:00 violates profile constraint (< 10:00) -> act_plan with conflict.
  const earlyMeeting = evaluateProactiveEvent(
    normalizePushedEvent(
      {
        source: "calendar",
        type: "calendar.created",
        title: "新日程：早间对齐会",
        summary: "2026-11-26T09:00:00+08:00 ~ 2026-11-26T09:30:00+08:00",
        payload: {
          eventId: "e-early",
          start: "2026-11-26T09:00:00+08:00",
          end: "2026-11-26T09:30:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      },
      baseNow,
    ),
    { memories, currentEvents: existingEvents, now: baseNow },
  );
  assert.equal(earlyMeeting.decision, "act_plan");
  assert.ok(earlyMeeting.conflicts.some((c) => c.includes("10点前")));

  // 5. Overlapping calendar event -> act_plan with overlap conflict.
  const overlap = evaluateProactiveEvent(
    normalizePushedEvent(
      {
        source: "calendar",
        type: "calendar.created",
        title: "新日程：外部技术交流",
        summary: "2026-11-25T15:30:00+08:00 ~ 2026-11-25T16:30:00+08:00",
        payload: {
          eventId: "e-overlap",
          start: "2026-11-25T15:30:00+08:00",
          end: "2026-11-25T16:30:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      },
      baseNow,
    ),
    { memories, currentEvents: existingEvents, now: baseNow },
  );
  assert.equal(overlap.decision, "act_plan");
  assert.ok(overlap.conflicts.some((c) => c.includes("团队周会")));
});

test("event-driven push routes external writes through T3 ActionProposal and deduplicates repeats", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-proactive-push-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));
  try {
    const session = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const { token } = (await session.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Seed an interview in interview-books so T3 resourceGuard automatically binds!
    await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [interviewDemoMail("invite"), interviewDemoMail("reschedule")],
      baseNow,
    );

    const payload = {
      source: "mail",
      type: "mail.interview_change",
      title: "星河科技一面改期通知",
      summary: "改期至 2026-11-26 16:00-17:00",
      fingerprint: "interview-reschedule-xh-001-v2",
      entity: { kind: "interview", company: "星河科技", round: "一面", reference: "XH-2026-001" },
      payload: {
        action: "reschedule",
        company: "星河科技",
        round: "一面",
        reference: "XH-2026-001",
        start: "2026-11-26T16:00:00+08:00",
        end: "2026-11-26T17:00:00+08:00",
        timeZone: "Asia/Shanghai",
        location: "线上会议室 B",
      },
    };

    const res1 = await server.app.request("/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    assert.equal(res1.status, 201);
    const body1 = await res1.json();
    assert.equal(body1.count, 1);
    assert.equal(body1.dispatches[0].status, "proposed");
    const actionId = body1.dispatches[0].actionId as string;
    assert.ok(actionId);

    // Verify proposal sits safely in awaiting_review with T3 resourceGuard (0 direct writes!).
    const proposal = await db.get<ActionProposal>("local-user", "actions", actionId);
    assert.equal(proposal?.status, "awaiting_review");
    assert.equal(proposal?.policyTier, "external_write");
    assert.equal(proposal?.resourceGuard?.kind, "interview");
    assert.equal(proposal?.resourceGuard?.expectedVersion, 2);

    const directEvents = (await db.list<CalendarEvent>("local-user", "events")).filter((e) =>
      e.title.includes("XH-2026-001"),
    );
    assert.equal(
      directEvents.length,
      0,
      "proactive loop must NEVER bypass approval to write directly",
    );

    // Duplicate push with same fingerprint is idempotent: returns same dispatch & creates no duplicate action.
    const res2 = await server.app.request("/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    assert.equal(res2.status, 201);
    const body2 = await res2.json();
    assert.equal(body2.dispatches[0].actionId, actionId);
    const allActions = (await db.list<ActionProposal>("local-user", "actions")).filter(
      (a) => a.id === actionId,
    );
    assert.equal(allActions.length, 1);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("TaskWorker leased periodic proactive loop senses calendar changes and flushes digest", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-proactive-worker-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));
  try {
    const session = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const { token } = (await session.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    await server.agent.memory.remember(
      "local-user",
      { text: "工作日早上10点前不要安排会议。", source: "You" },
      { now: baseNow, useModel: false },
    );

    // Enable periodic proactive loop backed by TaskWorker.
    const schedRes = await server.app.request("/api/proactive/schedule", {
      method: "POST",
      headers,
      body: JSON.stringify({ enabled: true, intervalMinutes: 5 }),
    });
    assert.equal(schedRes.status, 200);
    await server.agent.worker.tick();

    const tasksAfterFirst = (await db.list<AgentTask>("local-user", "tasks")).filter(
      (t) => t.kind === "proactive",
    );
    assert.equal(tasksAfterFirst.length, 1);
    assert.equal(tasksAfterFirst[0].status, "scheduled");

    // Now add an early-morning 08:30 meeting into calendar and trigger a poll.
    await db.put("local-user", "events", {
      id: "evt-early-poll",
      calendarId: "primary",
      title: "供应商早会",
      start: "2026-11-26T08:30:00+08:00",
      end: "2026-11-26T09:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "线上",
      description: "",
      attendees: [],
    });

    const pollRes = await server.app.request("/api/proactive/poll", { method: "POST", headers });
    assert.equal(pollRes.status, 200);
    const polled = await pollRes.json();
    const calDispatch = polled.dispatches.find(
      (d: { event: { type: string } }) => d.event.type === "calendar.created",
    );
    assert.ok(calDispatch, "poll should sense the newly added calendar event");
    assert.equal(calDispatch.status, "planned");
    assert.ok(calDispatch.taskId);

    // Push a digest-level event and flush digest into a single consolidated notification.
    await server.app.request("/api/proactive/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source: "mail",
        type: "mail.received",
        title: "园区物业停水通知",
        summary: "本周日凌晨短暂检修",
        payload: { mailId: "m-prop" },
      }),
    });
    const statusBeforeFlush = await (
      await server.app.request("/api/proactive/status", { headers })
    ).json();
    assert.ok(statusBeforeFlush.digestQueueCount >= 1);

    const flushRes = await server.app.request("/api/proactive/digest/flush", {
      method: "POST",
      headers,
    });
    assert.equal(flushRes.status, 200);
    const flushed = await flushRes.json();
    assert.ok(flushed.flushed >= 1);

    const notifications = await db.list<AgentNotification>("local-user", "notifications");
    assert.ok(notifications.some((n) => n.title.includes("主动感知摘要")));
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
