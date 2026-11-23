import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore, type Store } from "../apps/server/src/db.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import { applyInterviewMails } from "../apps/server/src/interviews/events.ts";
import { InterviewService } from "../apps/server/src/interviews/service.ts";
import type { Mail } from "../packages/domain/src/index.ts";
import type { InterviewBook } from "../packages/domain/src/interviews.ts";

const now = Date.parse("2026-11-23T12:00:00+08:00");
const invite = () => interviewDemoMail("invite");
const reschedule = () => interviewDemoMail("reschedule");
const cancel = () => interviewDemoMail("cancel");
const empty = (): InterviewBook => ({
  id: "book",
  revision: 0,
  connectionId: "sample-google",
  items: [],
  issues: [],
  receipts: [],
});
const apply = (mails: Mail[], book = empty(), at = now) => applyInterviewMails(book, mails, at);

test("invitation creates one interview with provider-sent time and exact source evidence", () => {
  const book = apply([invite()]);
  assert.equal(book.items.length, 1);
  assert.equal(book.items[0].start, "2026-11-25T15:00:00+08:00");
  assert.equal(book.items[0].history[0].event.mail.body, invite().body);
  assert.equal(book.items[0].reminder?.at, "2026-11-24T07:00:00.000Z");
  assert.equal(book.items[0].version, 1);
});

test("reschedule updates the same item and replaces the old reminder with traced before/after times", () => {
  const original = apply([invite()]);
  const book = apply([reschedule()], original);
  assert.equal(
    original.items[0].start,
    "2026-11-25T15:00:00+08:00",
    "replay does not mutate its input",
  );
  const item = book.items[0];
  assert.equal(book.items.length, 1);
  assert.equal(item.id, original.items[0].id);
  assert.equal(item.version, 2);
  assert.equal(item.start, "2026-11-26T16:00:00+08:00");
  assert.equal(item.history[1].previousStart, original.items[0].start);
  assert.equal(item.history[1].event.mail.id, reschedule().id);
  assert.equal(item.reminder?.at, "2026-11-25T08:00:00.000Z");
  assert.notEqual(item.reminder?.key, original.items[0].reminder?.key);
});

test("duplicate message delivery never adds an item, history entry or reminder", () => {
  const original = apply([invite(), reschedule()]);
  const book = apply([reschedule(), invite(), reschedule()], original);
  assert.deepEqual(book.items, original.items);
  assert.equal(book.receipts.length, 2);
});

test("a second copy with a different message ID advances the watermark without duplicating the reminder", () => {
  const original = apply([invite(), reschedule()]);
  const copy = { ...reschedule(), id: "another-copy", date: "2026-11-23T10:00:00+08:00" };
  const book = apply([copy], original);
  assert.equal(book.items[0].version, 2);
  assert.equal(book.items[0].history.at(-1)?.outcome, "duplicate");
  assert.deepEqual(book.items[0].reminder, original.items[0].reminder);
  const stale = { ...invite(), id: "intermediate-notice", date: "2026-11-23T09:30:00+08:00" };
  assert.equal(apply([stale], book).items[0].start, original.items[0].start);
});

test("a late old notice is recorded but cannot overwrite Thursday with Wednesday", () => {
  const original = apply([invite(), reschedule()]);
  const book = apply([interviewDemoMail("late")], original);
  assert.equal(book.items[0].start, "2026-11-26T16:00:00+08:00");
  assert.equal(book.items[0].history.at(-1)?.outcome, "outdated");
  assert.deepEqual(book.items[0].reminder, original.items[0].reminder);
});

test("reschedule delivered before the original invitation still preserves the latest arrangement", () => {
  const book = apply([reschedule(), invite()]);
  assert.equal(book.items.length, 1);
  assert.equal(book.items[0].start, "2026-11-26T16:00:00+08:00");
  assert.equal(book.items[0].history.at(-1)?.outcome, "outdated");
});

test("the same company and email thread can contain a separate second round", () => {
  const book = apply([invite(), interviewDemoMail("second_round"), reschedule()]);
  assert.equal(book.items.length, 2);
  assert.equal(
    book.items.find((item) => item.round === "一面")?.start,
    "2026-11-26T16:00:00+08:00",
  );
  assert.equal(
    book.items.find((item) => item.round === "二面")?.start,
    "2026-11-26T17:00:00+08:00",
  );
  assert.equal(book.items.find((item) => item.round === "二面")?.history.length, 1);
});

test("two interviews in the same round remain separate when their references differ", () => {
  const other = interviewDemoMail("second_round");
  other.body = other.body.replace("轮次：二面", "轮次：一面");
  const book = apply([invite(), other, reschedule()]);
  assert.equal(book.items.length, 2);
  assert.equal(
    book.items.find((item) => item.reference === "XH-2026-002")?.start,
    "2026-11-26T17:00:00+08:00",
  );
});

test("cancellation removes the reminder and late invitations cannot resurrect it", () => {
  const book = apply([invite(), reschedule(), cancel(), interviewDemoMail("late")]);
  assert.equal(book.items[0].status, "cancelled");
  assert.equal(book.items[0].reminder, null);
  assert.equal(book.items[0].history.at(-1)?.outcome, "outdated");
});

test("a cancellation received first also defeats an older invitation", () => {
  const book = apply([cancel(), invite(), reschedule()]);
  assert.equal(book.items[0].status, "cancelled");
  assert.equal(book.items[0].reminder, null);
});

test("a newer invitation requires confirmation to reopen a cancelled interview", () => {
  const notice = { ...invite(), id: "reopen", date: "2026-11-23T12:00:00+08:00" };
  const book = apply([invite(), cancel(), notice]);
  assert.equal(book.items[0].status, "cancelled");
  assert.equal(book.items[0].history.at(-1)?.outcome, "needs_review");
  assert.equal(book.items[0].reminder, null);
});

test("contradictory notices with equal sent timestamps suspend reminders for confirmation", () => {
  const notice = { ...reschedule(), date: invite().date };
  for (const sequence of [
    [invite(), notice],
    [notice, invite()],
  ]) {
    const book = apply(sequence);
    assert.equal(book.items[0].status, "needs_review");
    assert.equal(book.items[0].reminder, null);
    assert.equal(book.items[0].history.at(-1)?.outcome, "needs_review");
  }
});

test("missing identifiers, ambiguous dates, invalid zones and impossible dates stay for review", () => {
  const bodies = [
    invite().body.replace("面试编号：XH-2026-001", ""),
    invite().body.replace("开始：2026-11-25T15:00:00+08:00", "开始：周三下午三点"),
    invite().body.replace("时区：Asia/Shanghai", "时区：Invalid/Zone"),
    invite().body.replace("2026-11-25T15:00:00+08:00", "2026-02-30T15:00:00+08:00"),
    invite().body.replaceAll("+08:00", "+00:00"),
    `${invite().body}\n公司：另一家公司`,
    `${invite().body}\ncompany: Another company`,
  ];
  const book = apply(bodies.map((body, index) => ({ ...invite(), id: `unclear-${index}`, body })));
  assert.equal(book.items.length, 0);
  assert.equal(book.issues.length, bodies.length);
  assert.ok(book.issues.every((issue) => issue.reason));
});

test("a different sender cannot silently cancel an existing interview", () => {
  const book = apply([invite(), { ...cancel(), from: "someone@other.example" }]);
  assert.equal(book.items[0].status, "scheduled");
  assert.equal(book.items[0].history.at(-1)?.outcome, "needs_review");
});

test("mutating a previously seen message ID creates one issue and preserves the source of truth", () => {
  const original = apply([invite()]);
  const mutation = { ...reschedule(), id: invite().id };
  const book = apply([mutation, mutation], original);
  assert.equal(book.items[0].start, original.items[0].start);
  assert.equal(book.issues.length, 1);
});

test("the reminder clock follows only the currently effective arrangement", () => {
  const first = apply([invite()], empty(), Date.parse("2026-11-24T15:00:00+08:00"));
  assert.equal(first.items[0].reminder?.status, "due");
  assert.equal(
    apply([], first, Date.parse("2026-11-25T16:00:00+08:00")).items[0].reminder?.status,
    "missed",
  );
  const moved = apply([reschedule()], first, Date.parse("2026-11-24T15:00:00+08:00"));
  assert.equal(moved.items[0].reminder?.status, "pending");
  const cancelled = apply([cancel()], moved, Date.parse("2026-11-25T16:00:00+08:00"));
  assert.equal(cancelled.items[0].reminder, null);
  const missed = apply([], moved, Date.parse("2026-11-26T18:00:00+08:00"));
  assert.equal(missed.items[0].reminder?.status, "missed");
});

let db: Store, server: Awaited<ReturnType<typeof createApp>>, directory: string, token: string;
let config: Config;
const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "openfuse-interviews-"));
  db = await createStore({ dataDir: join(directory, "db") });
  config = {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: directory,
    agentBackend: "sample",
    intelligenceApiKey: "test-project-key-never-sent",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
  };
  server = await createApp(db, config);
  const response = await server.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  token = (await response.json()).token;
});
after(async () => {
  await server?.agent.stop();
  await db?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("concurrent ingestion uses CAS to retain separate rounds and the newest schedule", async () => {
  const service = server.agent.interviews;
  await Promise.all([
    service.ingest("concurrent", "sample-google", [invite()], now),
    service.ingest("concurrent", "sample-google", [reschedule()], now),
    service.ingest("concurrent", "sample-google", [interviewDemoMail("second_round")], now),
  ]);
  const book = await service.snapshot("concurrent");
  assert.equal(book.receipts.length, 3);
  assert.equal(book.items.length, 2);
  assert.equal(
    book.items.find((item) => item.round === "一面")?.start,
    "2026-11-26T16:00:00+08:00",
  );
  assert.equal((await service.snapshot("another-owner")).items.length, 0);
});

test("API authorization and sample-only fixture boundaries are enforced", async () => {
  assert.equal((await server.app.request("/api/interviews")).status, 401);
  assert.equal(
    (
      await server.app.request("/api/interviews/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"scenario":"invite"}',
      })
    ).status,
    401,
  );
  const bad = await server.app.request("/api/interviews/demo", {
    method: "POST",
    headers: headers(),
    body: '{"scenario":"unknown"}',
  });
  assert.equal(bad.status, 422);
  const live = await createApp(db, {
    ...config,
    mode: "live",
    agentBackend: "model",
    accessKey: "local-test-access-key-1234567890",
    encryptionKey: Buffer.alloc(32).toString("base64"),
  });
  const session = await live.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessKey: "local-test-access-key-1234567890" }),
  });
  const liveToken = (await session.json()).token;
  const blocked = await live.app.request("/api/interviews/demo", {
    method: "POST",
    headers: { Authorization: `Bearer ${liveToken}`, "Content-Type": "application/json" },
    body: '{"scenario":"invite"}',
  });
  assert.equal(blocked.status, 403);
  await live.agent.stop();
});

test("sample emails traverse the normal inbox and durable worker through invitation, change and cancellation", async () => {
  let taskId = "";
  for (const scenario of ["invite", "reschedule", "duplicate", "late", "second_round", "cancel"]) {
    const response = await server.app.request("/api/interviews/demo", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ scenario }),
    });
    assert.equal(response.status, 202, await response.clone().text());
    const result = await response.json();
    if (taskId) assert.equal(result.task.id, taskId, "one tracker per connected inbox");
    taskId = result.task.id;
    await server.agent.worker.tick();
    const state = await server.app.request("/api/interviews", { headers: headers() });
    const snapshot = await state.json();
    assert.equal(snapshot.task.status, "scheduled");
    assert.ok(snapshot.task.nextRunAt);
    const first = snapshot.book.items.find((item: { round: string }) => item.round === "一面");
    if (scenario === "invite") assert.equal(first.start, "2026-11-25T15:00:00+08:00");
    else if (scenario === "cancel") {
      assert.equal(first.status, "cancelled");
      assert.equal(first.reminder, null);
    } else assert.equal(first.start, "2026-11-26T16:00:00+08:00");
    if (scenario === "duplicate") assert.equal(first.history.length, 2);
    if (scenario === "second_round" || scenario === "cancel")
      assert.equal(snapshot.book.items.length, 2);
  }
  await server.agent.control("local-user", taskId, "pause");
  assert.equal((await server.agent.trackInterviewMail("local-user")).id, taskId);
});

test("persistent evidence and deduplication survive closing and reopening the application database", async () => {
  await server.agent.stop();
  await db.close();
  db = await createStore({ dataDir: join(directory, "db") });
  server = await createApp(db, config);
  const service = new InterviewService(db, server.workspace);
  const before = await service.snapshot("concurrent");
  const after = await service.ingest("concurrent", "sample-google", [invite(), reschedule()], now);
  assert.deepEqual(after.items, before.items);
  assert.equal(after.receipts.length, 3);
  await server.agent.worker.tick();
  const tracker = await server.agent.trackInterviewMail("local-user");
  assert.equal(tracker.kind, "interview");
  assert.equal(
    (await service.snapshot("local-user")).items.find((item) => item.round === "一面")?.status,
    "cancelled",
  );
});

test("model summaries bound source evidence while the full saved history remains available", async () => {
  const mails = Array.from({ length: 25 }, (_, index) => ({
    ...invite(),
    id: `summary-${index}`,
    body: `${invite().body.replace("面试编号：XH-2026-001", `面试编号：SUMMARY-${index}`)}\n${"x".repeat(2500)}`,
  }));
  const service = server.agent.interviews;
  await service.ingest("summary", "sample-google", mails, now);
  const summary = await service.summary("summary");
  assert.equal(summary.total, 25);
  assert.equal(summary.items.length, 20);
  assert.equal(summary.truncated, true);
  assert.equal(summary.items[0].history[0].event.mail.body.length, 2000);
  assert.equal("receipts" in summary, false);
  assert.ok((await service.snapshot("summary")).items[0].history[0].event.mail.body.length > 2500);
});

test("a changed Google connection cannot consume or expose another account's interview state", async (t) => {
  t.mock.method(server.workspace, "connection", async () => ({
    id: "different-account",
    account: "new@example.com",
  }));
  assert.equal((await server.agent.interviews.snapshot("concurrent")).items.length, 0);
  await assert.rejects(
    () => server.agent.interviews.ingest("concurrent", "sample-google", [cancel()], now),
    /connection changed/,
  );
});
