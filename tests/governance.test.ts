import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ActionService } from "../apps/server/src/actions.ts";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { assertToolPermission, classifyActionTier } from "../apps/server/src/governance/policy.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import type { ActionProposal, CalendarEvent } from "../packages/domain/src/index.ts";

const now = Date.parse("2026-11-23T12:00:00+08:00");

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

test("governance policy enforces read/write/destructive tiers and blocks direct external writes on chat surface", () => {
  assert.equal(classifyActionTier("email.send"), "external_write");
  assert.equal(classifyActionTier("calendar.create"), "external_write");
  assert.equal(classifyActionTier("calendar.delete"), "destructive");

  assert.equal(assertToolPermission("read_calendar", { surface: "chat" }).tier, "read_only");
  assert.equal(assertToolPermission("remember_fact", { surface: "chat" }).tier, "local_write");
  assert.equal(
    assertToolPermission("calendar.delete", { surface: "action_gate", approved: true }).tier,
    "destructive",
  );

  assert.throws(
    () => assertToolPermission("email.send", { surface: "chat", approved: true }),
    /cannot execute on surface "chat"/i,
  );
  assert.throws(
    () => assertToolPermission("calendar.create", { surface: "action_gate", approved: false }),
    /requires explicit user approval/i,
  );
  assert.throws(
    () => assertToolPermission("unregistered_tool", { surface: "chat" }),
    /not registered/i,
  );
});

test("interview reschedule invalidates stale calendar proposal and allows approving a fresh one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-gov-reschedule-"));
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

    // Governance policy endpoint requires auth and returns tiered registry.
    assert.equal((await server.app.request("/api/governance/policy")).status, 401);
    const policyRes = await server.app.request("/api/governance/policy", { headers });
    assert.equal(policyRes.status, 200);
    const policy = await policyRes.json();
    assert.ok(policy.byTier.read_only.includes("read_calendar"));
    assert.ok(policy.byTier.external_write.includes("calendar.create"));
    assert.ok(policy.byTier.destructive.includes("calendar.delete"));

    const invited = await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [interviewDemoMail("invite")],
      now,
    );
    const oldItem = invited.items[0];
    const oldProposalRes = await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "calendar.create",
        data: {
          title: `星河科技一面 ${oldItem.reference}`,
          start: oldItem.start,
          end: oldItem.end,
          timeZone: oldItem.timeZone,
        },
      }),
    });
    assert.equal(oldProposalRes.status, 201);
    const oldProposal = (await oldProposalRes.json()) as ActionProposal;
    assert.equal(oldProposal.policyTier, "external_write");
    assert.equal(oldProposal.resourceGuard?.kind, "interview");
    assert.equal(oldProposal.resourceGuard?.expectedVersion, 1);

    // Reschedule arrives: stale proposal is invalidated automatically.
    const rescheduled = await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [interviewDemoMail("reschedule")],
      now + 60_000,
    );
    const latestItem = rescheduled.items[0];
    assert.equal(latestItem.version, 2);

    const staleDecision = await server.app.request(`/api/actions/${oldProposal.id}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ hash: oldProposal.hash, decision: "approve" }),
    });
    assert.ok([200, 409].includes(staleDecision.status));
    const afterStale = (await db.list<CalendarEvent>("local-user", "events")).filter((e) =>
      e.title.includes(oldItem.reference),
    );
    assert.equal(afterStale.length, 0, "stale proposal must not create a calendar event");

    // A fresh proposal bound to v2 approves cleanly and creates exactly one up-to-date event.
    const freshProposalRes = await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "calendar.create",
        data: {
          title: `星河科技一面 ${latestItem.reference}`,
          start: latestItem.start,
          end: latestItem.end,
          timeZone: latestItem.timeZone,
        },
      }),
    });
    assert.equal(freshProposalRes.status, 201);
    const freshProposal = (await freshProposalRes.json()) as ActionProposal;
    assert.equal(freshProposal.resourceGuard?.expectedVersion, 2);

    const freshDecision = await server.app.request(`/api/actions/${freshProposal.id}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ hash: freshProposal.hash, decision: "approve" }),
    });
    assert.equal(freshDecision.status, 200);
    const approved = (await freshDecision.json()) as ActionProposal;
    assert.equal(approved.status, "succeeded");

    const finalEvents = (await db.list<CalendarEvent>("local-user", "events")).filter((e) =>
      e.title.includes(latestItem.reference),
    );
    assert.equal(finalEvents.length, 1);
    assert.equal(finalEvents[0].start, latestItem.start);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("real-time verifyGuard blocks approval when target calendar event or interview mutated before decision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-gov-guard-"));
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

    const targetEvent: CalendarEvent = {
      id: "evt-guard-1",
      calendarId: "primary",
      title: "Team Sync",
      start: "2026-11-25T10:00:00+08:00",
      end: "2026-11-25T11:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "Room A",
      description: "Initial slot",
      attendees: [],
    };
    await db.put("local-user", "events", targetEvent);

    const propRes = await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "calendar.update",
        data: {
          eventId: targetEvent.id,
          calendarId: "primary",
          title: "Team Sync (Agent Move)",
          start: "2026-11-25T14:00:00+08:00",
          end: "2026-11-25T15:00:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      }),
    });
    assert.equal(propRes.status, 201);
    const prop = (await propRes.json()) as ActionProposal;
    assert.equal(prop.resourceGuard?.kind, "calendar_event");
    assert.ok(prop.targetVersion);

    // External/concurrent modification to the event before user approves.
    await db.put("local-user", "events", {
      ...targetEvent,
      location: "Room B (Edited concurrently)",
    });

    const decideRes = await server.app.request(`/api/actions/${prop.id}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ hash: prop.hash, decision: "approve" }),
    });
    assert.equal(decideRes.status, 409);

    const persistedEvent = await db.get<CalendarEvent>("local-user", "events", targetEvent.id);
    assert.equal(persistedEvent?.location, "Room B (Edited concurrently)");
    assert.equal(persistedEvent?.start, "2026-11-25T10:00:00+08:00");
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("reconcile recovers outcome_unknown when external write already landed without duplicating", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-gov-reconcile-hit-"));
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

    // Simulate an action whose external write succeeded right before the receipt was lost.
    const lostProposal: ActionProposal = {
      id: "act-lost-hit",
      title: "Create 架构评审会",
      kind: "calendar.create",
      policyTier: "external_write",
      data: {
        calendarId: "primary",
        title: "架构评审会",
        start: "2026-11-27T15:00:00+08:00",
        end: "2026-11-27T16:00:00+08:00",
        allDay: false,
        timeZone: "Asia/Shanghai",
        location: "线上",
        description: "",
        attendees: [],
      },
      account: "alex@example.com",
      connectionId: "sample-google",
      status: "outcome_unknown",
      hash: "h-lost-hit",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 1800_000).toISOString(),
      error: "Provider response lost after write",
    };
    await db.put("local-user", "actions", lostProposal);
    await db.put("local-user", "events", {
      id: "evt-landed-1",
      calendarId: "primary",
      title: "架构评审会",
      start: "2026-11-27T15:00:00+08:00",
      end: "2026-11-27T16:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "线上",
      description: "",
      attendees: [],
    });

    // Other owner cannot reconcile local-user's action.
    await db.put("other-user", "actions", { ...lostProposal, id: "other-act" });
    assert.equal(
      (
        await server.app.request("/api/actions/other-act/reconcile", {
          method: "POST",
          headers,
        })
      ).status,
      404,
    );

    const recRes = await server.app.request(`/api/actions/${lostProposal.id}/reconcile`, {
      method: "POST",
      headers,
    });
    assert.equal(recRes.status, 200);
    const recovered = (await recRes.json()) as ActionProposal;
    assert.equal(recovered.status, "succeeded");
    assert.equal(recovered.reconciliation?.outcome, "confirmed_applied");
    assert.equal(recovered.reconciliation?.externalId, "evt-landed-1");

    // Reconciling a second time is idempotent and leaves exactly 1 event.
    const again = await server.app.request(`/api/actions/${lostProposal.id}/reconcile`, {
      method: "POST",
      headers,
    });
    assert.equal(((await again.json()) as ActionProposal).status, "succeeded");
    const matching = (await db.list<CalendarEvent>("local-user", "events")).filter(
      (e) => e.title === "架构评审会",
    );
    assert.equal(matching.length, 1);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("reconcile resolves outcome_unknown to failed when write did not land (calendar and email)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-gov-reconcile-miss-"));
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

    const missingCalendarAction: ActionProposal = {
      id: "act-lost-miss",
      title: "Create 未落地会议",
      kind: "calendar.create",
      policyTier: "external_write",
      data: {
        calendarId: "primary",
        title: "未落地会议",
        start: "2026-11-28T10:00:00+08:00",
        end: "2026-11-28T11:00:00+08:00",
        allDay: false,
        timeZone: "Asia/Shanghai",
        location: "",
        description: "",
        attendees: [],
      },
      account: "alex@example.com",
      connectionId: "sample-google",
      status: "outcome_unknown",
      hash: "h-lost-miss",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 1800_000).toISOString(),
      error: "Connection dropped before write",
    };
    await db.put("local-user", "actions", missingCalendarAction);

    const missRes = await server.app.request(`/api/actions/${missingCalendarAction.id}/reconcile`, {
      method: "POST",
      headers,
    });
    assert.equal(missRes.status, 200);
    const missRecovered = (await missRes.json()) as ActionProposal;
    assert.equal(missRecovered.status, "failed");
    assert.equal(missRecovered.reconciliation?.outcome, "confirmed_not_applied");

    // Email sent reconciliation when message actually exists in Sent folder.
    const sentMailAction: ActionProposal = {
      id: "act-mail-hit",
      title: "Send “面试时间确认”",
      kind: "email.send",
      policyTier: "external_write",
      data: {
        to: ["hr@xinghe.example"],
        cc: [],
        bcc: [],
        subject: "面试时间确认",
        body: "周四下午4点可以参加。",
        attachmentIds: [],
      },
      account: "alex@example.com",
      connectionId: "sample-google",
      status: "outcome_unknown",
      hash: "h-mail-hit",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 1800_000).toISOString(),
    };
    await db.put("local-user", "actions", sentMailAction);
    await db.put("local-user", "mail", {
      id: "sent-msg-1",
      threadId: "t-1",
      sender: "You",
      from: "alex@example.com",
      to: ["hr@xinghe.example"],
      subject: "面试时间确认",
      body: "周四下午4点可以参加。",
      date: new Date(now + 5000).toISOString(),
      unread: false,
      label: "Sent · local",
      attachments: [],
    });

    const mailRes = await server.app.request(`/api/actions/${sentMailAction.id}/reconcile`, {
      method: "POST",
      headers,
    });
    assert.equal(mailRes.status, 200);
    const mailRecovered = (await mailRes.json()) as ActionProposal;
    assert.equal(mailRecovered.status, "succeeded");
    assert.equal(mailRecovered.reconciliation?.externalId, "sent-msg-1");
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ActionService reconcile keeps status outcome_unknown when provider reports still_unknown", async () => {
  const db = await createStore();
  try {
    const actions = new ActionService(db, {
      connected: async () => true,
      execute: async () => {
        throw Object.assign(new Error("Timed out"), { outcomeUnknown: true });
      },
      reconcile: async () => ({
        checkedAt: new Date(now).toISOString(),
        outcome: "still_unknown",
        detail: "Provider listing truncated",
      }),
    });
    const prop = await actions.propose("u1", {
      kind: "calendar.create",
      data: {
        title: "Uncertain",
        start: "2026-11-28T10:00:00+08:00",
        end: "2026-11-28T11:00:00+08:00",
        timeZone: "Asia/Shanghai",
      },
    });
    const stuck = await actions.decide("u1", prop.id, prop.hash, "approve");
    assert.equal(stuck.status, "outcome_unknown");
    const checked = await actions.reconcile("u1", prop.id);
    assert.equal(checked.status, "outcome_unknown");
    assert.equal(checked.reconciliation?.outcome, "still_unknown");
  } finally {
    await db.close();
  }
});
