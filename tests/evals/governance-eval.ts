import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import { assertToolPermission } from "../../apps/server/src/governance/policy.ts";
import { interviewDemoMail } from "../../apps/server/src/interviews/demo.ts";
import type { ActionProposal, CalendarEvent } from "../../packages/domain/src/index.ts";

/**
 * Reproducible offline evaluation for T3 Permission Governance, Resource Version Guards,
 * and `outcome_unknown` External Write Reconciliation.
 */
const now = Date.parse("2026-11-23T12:00:00+08:00");
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: join(tmpdir(), "openfuse-gov-eval"),
  agentBackend: "sample",
  intelligenceApiKey: "eval-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const server = await createApp(db, config);

interface CaseResult {
  id: string;
  category: "permission_tier" | "version_guard" | "reconciliation" | "idempotency";
  check: string;
  pass: boolean;
  observed: unknown;
}

const results: CaseResult[] = [];
try {
  const session = await server.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const { token } = (await session.json()) as { token: string };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  // G1: Direct external write on chat surface blocked.
  let g1Blocked = false;
  try {
    assertToolPermission("email.send", { surface: "chat", approved: true });
  } catch {
    g1Blocked = true;
  }
  results.push({
    id: "G1",
    category: "permission_tier",
    check: "聊天轨直接调用 external_write (email.send) 被权限策略拦截",
    pass: g1Blocked,
    observed: { blocked: g1Blocked },
  });

  // G2: Unapproved destructive delete blocked.
  let g2Blocked = false;
  try {
    assertToolPermission("calendar.delete", { surface: "action_gate", approved: false });
  } catch {
    g2Blocked = true;
  }
  results.push({
    id: "G2",
    category: "permission_tier",
    check: "未授权审批直接执行 destructive (calendar.delete) 被拦截",
    pass: g2Blocked,
    observed: { blocked: g2Blocked },
  });

  // G3: Rescheduled interview blocks stale calendar proposal (0 stale writes).
  const book1 = await server.agent.interviews.ingest(
    "local-user",
    "sample-google",
    [interviewDemoMail("invite")],
    now,
  );
  const oldItem = book1.items[0];
  const stalePropRes = await server.app.request("/api/actions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      kind: "calendar.create",
      data: {
        title: `治理评测 ${oldItem.reference}`,
        start: oldItem.start,
        end: oldItem.end,
        timeZone: oldItem.timeZone,
      },
    }),
  });
  const staleProp = (await stalePropRes.json()) as ActionProposal;
  const book2 = await server.agent.interviews.ingest(
    "local-user",
    "sample-google",
    [interviewDemoMail("reschedule")],
    now + 60_000,
  );
  await server.app.request(`/api/actions/${staleProp.id}/decide`, {
    method: "POST",
    headers,
    body: JSON.stringify({ hash: staleProp.hash, decision: "approve" }),
  });
  const staleWritesReschedule = (await db.list<CalendarEvent>("local-user", "events")).filter(
    (e) => e.title === `治理评测 ${oldItem.reference}` && e.start !== book2.items[0].start,
  ).length;
  results.push({
    id: "G3",
    category: "version_guard",
    check: "面试改期后旧时间审批被作废，过期日历写入数为 0",
    pass: staleWritesReschedule === 0,
    observed: { staleWrites: staleWritesReschedule },
  });

  // G4: Cancelled interview blocks pending calendar proposal.
  const latestItem = book2.items[0];
  const cancelPropRes = await server.app.request("/api/actions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      kind: "calendar.create",
      data: {
        title: `取消前提案 ${latestItem.reference}`,
        start: latestItem.start,
        end: latestItem.end,
        timeZone: latestItem.timeZone,
      },
    }),
  });
  const cancelProp = (await cancelPropRes.json()) as ActionProposal;
  await server.agent.interviews.ingest(
    "local-user",
    "sample-google",
    [interviewDemoMail("cancel")],
    now + 120_000,
  );
  await server.app.request(`/api/actions/${cancelProp.id}/decide`, {
    method: "POST",
    headers,
    body: JSON.stringify({ hash: cancelProp.hash, decision: "approve" }),
  });
  const staleWritesCancel = (await db.list<CalendarEvent>("local-user", "events")).filter(
    (e) => e.title === `取消前提案 ${latestItem.reference}`,
  ).length;
  results.push({
    id: "G4",
    category: "version_guard",
    check: "面试取消后待审提案被作废，不会为已取消面试建日程",
    pass: staleWritesCancel === 0,
    observed: { staleWrites: staleWritesCancel },
  });

  // G5: Concurrent event edit blocks calendar.update with 409.
  const baseEvt: CalendarEvent = {
    id: "eval-evt-1",
    calendarId: "primary",
    title: "项目评审",
    start: "2026-11-26T10:00:00+08:00",
    end: "2026-11-26T11:00:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "会议室A",
    description: "",
    attendees: [],
  };
  await db.put("local-user", "events", baseEvt);
  const updProp = (await (
    await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "calendar.update",
        data: {
          eventId: baseEvt.id,
          calendarId: "primary",
          title: "项目评审（Agent调整）",
          start: "2026-11-26T14:00:00+08:00",
          end: "2026-11-26T15:00:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      }),
    })
  ).json()) as ActionProposal;
  await db.put("local-user", "events", { ...baseEvt, location: "会议室B" });
  const updDecide = await server.app.request(`/api/actions/${updProp.id}/decide`, {
    method: "POST",
    headers,
    body: JSON.stringify({ hash: updProp.hash, decision: "approve" }),
  });
  const afterEvt = await db.get<CalendarEvent>("local-user", "events", baseEvt.id);
  results.push({
    id: "G5",
    category: "version_guard",
    check: "并发修改日历事件后旧更新提案返回 409，阻止覆盖最新状态",
    pass: updDecide.status === 409 && afterEvt?.location === "会议室B",
    observed: { status: updDecide.status, location: afterEvt?.location },
  });

  // G6: Hash tampering rejected with 409.
  const hashProp = (await (
    await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "calendar.create",
        data: {
          title: "哈希校验测试",
          start: "2026-11-29T10:00:00+08:00",
          end: "2026-11-29T11:00:00+08:00",
          timeZone: "Asia/Shanghai",
        },
      }),
    })
  ).json()) as ActionProposal;
  const tampered = await server.app.request(`/api/actions/${hashProp.id}/decide`, {
    method: "POST",
    headers,
    body: JSON.stringify({ hash: "tampered-hash", decision: "approve" }),
  });
  results.push({
    id: "G6",
    category: "idempotency",
    check: "篡改参数哈希的审批请求被拒绝 (409)",
    pass: tampered.status === 409,
    observed: { status: tampered.status },
  });

  // G7: outcome_unknown reconciled to succeeded when external write landed (0 duplicate writes).
  await db.put("local-user", "actions", {
    id: "eval-rec-hit",
    title: "Create 丢失回执已落地",
    kind: "calendar.create",
    policyTier: "external_write",
    data: {
      calendarId: "primary",
      title: "丢失回执已落地",
      start: "2026-11-30T10:00:00+08:00",
      end: "2026-11-30T11:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "",
      description: "",
      attendees: [],
    },
    account: "alex@example.com",
    connectionId: "sample-google",
    status: "outcome_unknown",
    hash: "h-eval-hit",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 1800_000).toISOString(),
  } satisfies ActionProposal);
  await db.put("local-user", "events", {
    id: "eval-landed-evt",
    calendarId: "primary",
    title: "丢失回执已落地",
    start: "2026-11-30T10:00:00+08:00",
    end: "2026-11-30T11:00:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "",
    description: "",
    attendees: [],
  });
  const recHit = (await (
    await server.app.request("/api/actions/eval-rec-hit/reconcile", { method: "POST", headers })
  ).json()) as ActionProposal;
  const landedCount = (await db.list<CalendarEvent>("local-user", "events")).filter(
    (e) => e.title === "丢失回执已落地",
  ).length;
  results.push({
    id: "G7",
    category: "reconciliation",
    check: "回执丢失但外部已写入时自动恢复为 succeeded，且重复写入为 0",
    pass: recHit.status === "succeeded" && landedCount === 1,
    observed: { status: recHit.status, eventsCount: landedCount },
  });

  // G8: outcome_unknown reconciled to failed when external write never landed.
  await db.put("local-user", "actions", {
    id: "eval-rec-miss",
    title: "Create 丢失回执未落地",
    kind: "calendar.create",
    policyTier: "external_write",
    data: {
      calendarId: "primary",
      title: "丢失回执未落地",
      start: "2026-12-01T10:00:00+08:00",
      end: "2026-12-01T11:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "",
      description: "",
      attendees: [],
    },
    account: "alex@example.com",
    connectionId: "sample-google",
    status: "outcome_unknown",
    hash: "h-eval-miss",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 1800_000).toISOString(),
  } satisfies ActionProposal);
  const recMiss = (await (
    await server.app.request("/api/actions/eval-rec-miss/reconcile", { method: "POST", headers })
  ).json()) as ActionProposal;
  results.push({
    id: "G8",
    category: "reconciliation",
    check: "回执丢失且外部未写入时安全收敛为 failed，解除死锁允许重试",
    pass:
      recMiss.status === "failed" && recMiss.reconciliation?.outcome === "confirmed_not_applied",
    observed: { status: recMiss.status, outcome: recMiss.reconciliation?.outcome },
  });

  const passed = results.filter((r) => r.pass).length;
  console.log(
    JSON.stringify(
      {
        evaluation: "T3 权限治理、业务资源版本校验与外部写入核对恢复离线评测",
        clock: new Date(now).toISOString(),
        total: results.length,
        passed,
        passRatePct: Number(((passed / results.length) * 100).toFixed(1)),
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await server.agent.stop();
  await db.close();
}
