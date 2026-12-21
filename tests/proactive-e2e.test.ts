import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import { applyInterviewMails, parseInterviewMail } from "../apps/server/src/interviews/events.ts";
import { isInsideQuietHours } from "../apps/server/src/proactive/delivery.ts";
import type { ActionProposal, CalendarEvent, Mail } from "../packages/domain/src/index.ts";
import type { InterviewBook } from "../packages/domain/src/interviews.ts";
import {
  assertSafeWebhookUrl,
  buildWebhookRequest,
  signDingTalkWebhook,
  signFeishuWebhook,
  signGenericWebhook,
} from "../packages/integrations/src/china-webhook.ts";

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

function emptyBook(): InterviewBook {
  return {
    id: "nl-book",
    revision: 0,
    connectionId: "sample-google",
    items: [],
    issues: [],
    receipts: [],
  };
}

test("N1 natural-language interview parser handles CN/EN emails and strictly rejects ambiguous traps with candidate drafts", () => {
  const nlInvite: Mail = {
    ...interviewDemoMail("invite"),
    id: "nl-inv-1",
    body: "您好，邀请您参加星河科技一面，时间是2026年11月25日（周三）15:00至16:00，时区Asia/Shanghai，线上会议。",
  };
  const nlReschedule: Mail = {
    ...interviewDemoMail("reschedule"),
    id: "nl-res-1",
    body: "您好，星河科技原定2026年11月25日的一面改为2026年11月26日（周四）16:00至17:00，时区Asia/Shanghai，面试官和会议地点不变。",
  };
  const nlSecondRound: Mail = {
    ...interviewDemoMail("second_round"),
    id: "nl-r2-1",
    body: "您好，邀请您参加星河科技二面，时间2026-11-27 14:00-15:00，时区Asia/Shanghai，腾讯会议。",
  };
  const nlCancel: Mail = {
    ...interviewDemoMail("cancel"),
    id: "nl-can-1",
    body: "您好，星河科技一面已取消，感谢理解。",
  };

  const book = applyInterviewMails(emptyBook(), [nlInvite, nlReschedule, nlSecondRound], now);
  assert.equal(book.issues.length, 0);
  assert.equal(book.items.length, 2);
  const r1 = book.items.find((i) => i.round === "一面");
  const r2 = book.items.find((i) => i.round === "二面");
  assert.equal(r1?.start, "2026-11-26T16:00:00+08:00");
  assert.equal(
    r1?.location,
    "线上会议",
    "reschedule stating location unchanged preserves location",
  );
  assert.equal(r2?.start, "2026-11-27T14:00:00+08:00");

  const afterCancel = applyInterviewMails(book, [nlCancel], now + 60_000);
  assert.equal(afterCancel.items.find((i) => i.round === "一面")?.status, "cancelled");
  assert.equal(afterCancel.items.find((i) => i.round === "二面")?.status, "scheduled");

  // English natural-language email with EST (-05:00) DST resolution
  const enMail: Mail = {
    id: "nl-en-1",
    threadId: "th-en-acme",
    from: "recruiting@acme.example",
    sender: "Acme Recruiting",
    to: ["me@example.com"],
    subject: "Interview Invitation - Acme Labs - Round 1",
    date: "2026-11-23T09:00:00-05:00",
    unread: true,
    label: "Inbox",
    attachments: [],
    body: "Hi, we are pleased to schedule your Round 1 interview with Acme Labs on November 25, 2026 from 3:00 PM to 4:00 PM America/New_York via Zoom.",
  };
  const parsedEn = parseInterviewMail(enMail);
  assert.equal(parsedEn.company, "Acme Labs");
  assert.equal(parsedEn.round, "Round 1");
  assert.equal(parsedEn.start, "2026-11-25T15:00:00-05:00");
  assert.equal(parsedEn.end, "2026-11-25T16:00:00-05:00");
  assert.equal(parsedEn.timeZone, "America/New_York");

  // Ambiguous / invalid traps MUST stay in issues (never silently fabricated)
  const traps: Mail[] = [
    {
      ...nlInvite,
      id: "trap-relative",
      body: "您好，邀请您明天下午三点参加星河科技一面，线上会议。",
    },
    {
      ...nlInvite,
      id: "trap-no-tz",
      body: "您好，邀请您参加星河科技一面，时间是2026年11月25日15:00至16:00，线上会议。",
    },
    {
      ...nlInvite,
      id: "trap-impossible-date",
      body: "您好，邀请您参加星河科技一面，时间是2026年2月30日15:00至16:00，时区Asia/Shanghai。",
    },
    {
      ...nlInvite,
      id: "trap-invalid-tz",
      body: "您好，邀请您参加星河科技一面，时间是2026年11月25日15:00至16:00，时区Mars/Olympus。",
    },
  ];
  const trappedBook = applyInterviewMails(emptyBook(), traps, now);
  assert.equal(trappedBook.items.length, 0);
  assert.equal(trappedBook.issues.length, traps.length);
  const missingTzIssue = trappedBook.issues.find((i) => i.id === "trap-no-tz");
  assert.equal(missingTzIssue?.candidate?.company, "星河科技");
  assert.equal(missingTzIssue?.candidate?.round, "一面");
  assert.ok(missingTzIssue?.candidate?.missingFields.includes("timeZone"));
});

test("webhook signatures, SSRF blocking, and quiet-hours checks are exact", () => {
  // SSRF blocks cloud metadata, private LAN, embedded creds, and loopback by default
  assert.throws(() => assertSafeWebhookUrl("http://169.254.169.254/latest/meta-data"), /SSRF/);
  assert.throws(() => assertSafeWebhookUrl("http://10.0.0.8/webhook"), /SSRF/);
  assert.throws(() => assertSafeWebhookUrl("http://192.168.1.20/hook"), /SSRF/);
  assert.throws(() => assertSafeWebhookUrl("http://127.0.0.1:8080/hook"), /SSRF/);
  assert.throws(() => assertSafeWebhookUrl("https://user:pass@open.feishu.cn/hook"), /credentials/);

  const msg = {
    title: "星河一面改期",
    summary: "周四 16:00",
    decision: "act_plan" as const,
    importance: 0.92,
    source: "mail",
    reasons: ["面试改期高优变更"],
    actionId: "act-123",
  };
  const tsMs = Date.parse("2026-12-21T19:00:00+08:00");

  // Feishu v2 HMAC
  const feishu = buildWebhookRequest(
    "feishu",
    "https://open.feishu.cn/open-apis/bot/v2/hook/abc123456789",
    msg,
    { secret: "feishu-sec", nowMs: tsMs },
  );
  const feishuBody = JSON.parse(feishu.body);
  assert.equal(feishuBody.msg_type, "interactive");
  assert.equal(feishuBody.timestamp, String(Math.floor(tsMs / 1000)));
  assert.equal(feishuBody.sign, signFeishuWebhook(feishuBody.timestamp, "feishu-sec"));

  // DingTalk URL HMAC
  const ding = buildWebhookRequest(
    "dingtalk",
    "https://oapi.dingtalk.com/robot/send?access_token=tok123456789",
    msg,
    { secret: "ding-sec", nowMs: tsMs },
  );
  const dingUrl = new URL(ding.url);
  assert.equal(dingUrl.searchParams.get("timestamp"), String(tsMs));
  assert.equal(dingUrl.searchParams.get("sign"), signDingTalkWebhook(String(tsMs), "ding-sec"));

  // Generic header HMAC
  const generic = buildWebhookRequest("generic", "https://hooks.example.com/openfuse", msg, {
    secret: "gen-sec",
    nowMs: tsMs,
  });
  assert.equal(
    generic.headers["X-OpenFuse-Signature-256"],
    signGenericWebhook(generic.body, "gen-sec"),
  );

  // Quiet hours overnight window (23:00 -> 08:00 Asia/Shanghai)
  const quiet = {
    enabled: true,
    startHour: 23,
    endHour: 8,
    timeZone: "Asia/Shanghai",
    allowCriticalBreakthrough: true,
  };
  assert.equal(isInsideQuietHours(Date.parse("2026-12-21T23:30:00+08:00"), quiet), true);
  assert.equal(isInsideQuietHours(Date.parse("2026-12-22T03:15:00+08:00"), quiet), true);
  assert.equal(isInsideQuietHours(Date.parse("2026-12-22T09:00:00+08:00"), quiet), false);
});

test("end-to-end internal event bus auto-links Interview, Feed, Calendar Action, and Feishu/WeCom HTTP delivery", async (t) => {
  // Start a real local HTTP webhook receiver to verify actual Feishu/WeCom delivery over HTTP.
  const received: Array<{
    path: string;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
  }> = [];
  let rejectNext = false;
  const webhookServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString("utf8");
    received.push({
      path: req.url ?? "/",
      headers: req.headers,
      body: JSON.parse(text),
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    if (rejectNext) {
      rejectNext = false;
      res.end(JSON.stringify({ code: 19021, msg: "sign match fail" }));
    } else {
      res.end(JSON.stringify({ code: 0, msg: "ok" }));
    }
  });
  await new Promise<void>((resolve) => webhookServer.listen(0, "127.0.0.1", resolve));
  t.after(() => webhookServer.close());
  const port = (webhookServer.address() as AddressInfo).port;

  const dir = await mkdtemp(join(tmpdir(), "openfuse-p2-e2e-"));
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

    // 1. Register Feishu channel via REST API and verify secret is encrypted & never echoed back.
    const chRes = await server.app.request("/api/proactive/channels", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "个人飞书机器人",
        provider: "feishu",
        webhookUrl: `http://127.0.0.1:${port}/feishu/bot-secret-token-9999`,
        secret: "my-feishu-signing-secret",
        minLevel: "notify",
        quietHours: {
          enabled: true,
          startHour: 23,
          endHour: 8,
          timeZone: "Asia/Shanghai",
          allowCriticalBreakthrough: true,
        },
      }),
    });
    assert.equal(chRes.status, 201, await chRes.clone().text());
    const channel = await chRes.json();
    assert.equal(channel.hasSecret, true);
    assert.ok(!JSON.stringify(channel).includes("my-feishu-signing-secret"));
    assert.ok(channel.webhookUrlMasked.includes("****"));

    // 2. Test channel endpoint delivers live HTTP request.
    const testRes = await server.app.request(`/api/proactive/channels/${channel.id}/test`, {
      method: "POST",
      headers,
    });
    assert.equal(testRes.status, 200);
    const testDelivery = await testRes.json();
    assert.equal(testDelivery.status, "sent");
    assert.equal(received.length, 1);

    // 3. Ingest natural-language reschedule email -> AUTOMATICALLY fires Proactive Loop ->
    //    creates T3 governed calendar proposal + pushes signed Feishu card! (Zero manual pushEvents!)
    const nlInvite: Mail = {
      ...interviewDemoMail("invite"),
      id: "e2e-nl-inv",
      body: "您好，邀请您参加星河科技一面，时间是2026年11月25日（周三）15:00至16:00，时区Asia/Shanghai，线上会议。",
    };
    const nlReschedule: Mail = {
      ...interviewDemoMail("reschedule"),
      id: "e2e-nl-res",
      body: "您好，星河科技原定2026年11月25日的一面改为2026年11月26日（周四）16:00至17:00，时区Asia/Shanghai，面试官和会议地点不变。",
    };
    await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [nlInvite, nlReschedule],
      now,
    );

    // Verify Proactive Loop auto-triaged both mails AND created a T3-governed calendar proposal for reschedule!
    const statusRes = await server.app.request("/api/proactive/status", { headers });
    const proactiveStatus = await statusRes.json();
    assert.ok(proactiveStatus.stats.totalDispatches >= 2);
    const proposals = await db.list<ActionProposal>("local-user", "actions");
    const autoProposal = proposals.find(
      (p) => p.kind === "calendar.create" && p.status === "awaiting_review",
    );
    assert.ok(autoProposal, "reschedule automatically prepared a governed calendar proposal");
    assert.equal(autoProposal.resourceGuard?.kind, "interview");

    // Verify Feishu receiver actually got the signed interactive cards!
    const feishuCards = received.slice(1);
    assert.ok(feishuCards.length >= 2);
    const lastCard = feishuCards.at(-1)?.body as {
      msg_type: string;
      timestamp: string;
      sign: string;
      card: { elements: Array<{ content: string }> };
    };
    assert.equal(lastCard.msg_type, "interactive");
    assert.equal(lastCard.sign, signFeishuWebhook(lastCard.timestamp, "my-feishu-signing-secret"));

    // 4. Subsequent poll() on the same mails MUST NOT duplicate dispatches or Feishu pushes!
    await db.put("local-user", "mail", nlInvite);
    await db.put("local-user", "mail", nlReschedule);
    const pushesBeforePoll = received.length;
    await server.agent.proactive.poll("local-user", async () => {}, now + 30_000);
    assert.equal(
      received.length,
      pushesBeforePoll,
      "shared fingerprint prevents duplicate Feishu pushes",
    );

    // 5. Confirming an ambiguous issue via REST API promotes it & triggers Proactive Loop!
    const ambiguousMail: Mail = {
      ...interviewDemoMail("second_round"),
      id: "e2e-ambiguous-1",
      body: "您好，邀请您下周参加星河科技二面，请确认具体时间。",
    };
    const withIssue = await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [ambiguousMail],
      now + 60_000,
    );
    assert.equal(withIssue.issues.length, 1);
    const confirmRes = await server.app.request(
      `/api/interviews/issues/${ambiguousMail.id}/confirm`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          company: "星河科技",
          round: "二面",
          reference: "XH-2026-002",
          action: "invite",
          start: "2026-11-28T15:00:00+08:00",
          end: "2026-11-28T16:00:00+08:00",
          timeZone: "Asia/Shanghai",
          location: "腾讯会议",
        }),
      },
    );
    assert.equal(confirmRes.status, 200, await confirmRes.clone().text());
    const confirmedJson = await confirmRes.json();
    assert.equal(confirmedJson.book.issues.length, 0);
    assert.equal(confirmedJson.book.items.length, 2);

    // 6. Quiet hours suppresses ordinary notify at 02:30 AM, while critical conflict (importance >= 0.9) breaks through!
    const nightMs = Date.parse("2026-12-22T02:30:00+08:00");
    const countBeforeNight = received.length;
    await server.agent.proactive.delivery.deliver(
      "local-user",
      { title: "普通夜间通知", summary: "低紧迫提示", decision: "notify", importance: 0.7 },
      "night-regular-1",
      nightMs,
    );
    assert.equal(received.length, countBeforeNight, "regular notify suppressed during quiet hours");
    await server.agent.proactive.delivery.deliver(
      "local-user",
      { title: "紧急日程冲突", summary: "上午面试冲突", decision: "act_plan", importance: 0.94 },
      "night-critical-1",
      nightMs,
    );
    assert.equal(
      received.length,
      countBeforeNight + 1,
      "critical alert breaks through quiet hours",
    );

    // 7. Approving an external calendar action emits calendar.created automatically into Proactive Loop!
    const conflictEvent: CalendarEvent = {
      id: "evt-existing-1",
      calendarId: "primary",
      title: "架构评审",
      start: "2026-11-26T16:00:00+08:00",
      end: "2026-11-26T17:00:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      location: "会议室A",
      description: "",
      attendees: [],
    };
    await db.put("local-user", "events", conflictEvent);
    const approveRes = await server.app.request(`/api/actions/${autoProposal.id}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ hash: autoProposal.hash, decision: "approve" }),
    });
    assert.equal(approveRes.status, 200);
    const afterApproveStatus = await (
      await server.app.request("/api/proactive/status", { headers })
    ).json();
    assert.ok(
      afterApproveStatus.recentDispatches.some(
        (d: { event: { type: string } }) => d.event.type === "calendar.created",
      ),
      "approved calendar action auto-emitted calendar.created into Proactive Loop",
    );

    // 8. Platform JSON error (code != 0 on HTTP 200) is isolated as status="failed" without throwing!
    rejectNext = true;
    const failedTest = await server.agent.proactive.delivery.testChannel(
      "local-user",
      channel.id,
      now + 120_000,
    );
    assert.equal(failedTest.status, "failed");
    assert.match(failedTest.error ?? "", /19021/);

    // 9. Delete channel cleanly.
    const delRes = await server.app.request(`/api/proactive/channels/${channel.id}`, {
      method: "DELETE",
      headers,
    });
    assert.equal(delRes.status, 200);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
