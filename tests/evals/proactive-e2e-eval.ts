import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import { interviewDemoMail } from "../../apps/server/src/interviews/demo.ts";
import { parseInterviewMail } from "../../apps/server/src/interviews/events.ts";
import type { FeedItem } from "../../packages/domain/src/feed.ts";
import type { Mail } from "../../packages/domain/src/index.ts";
import {
  assertSafeWebhookUrl,
  signFeishuWebhook,
} from "../../packages/integrations/src/china-webhook.ts";

/**
 * Reproducible offline evaluation for P2:
 * 1. N1 Natural-language interview email precision/recall (10 positive + negative trap cases)
 * 2. Internal Event Bus auto-linkage (Interview / Feed / Monitor / Calendar Action -> Proactive Loop)
 * 3. Real local HTTP Feishu/WeCom webhook delivery, HMAC signing, SSRF blocking & quiet-hours gating
 */
const now = Date.parse("2026-11-23T12:00:00+08:00");

const receivedWebhooks: Array<{ path: string; body: Record<string, unknown>; receivedAt: number }> =
  [];
const httpServer = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  receivedWebhooks.push({
    path: req.url ?? "/",
    body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    receivedAt: Date.now(),
  });
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ code: 0, msg: "ok" }));
});
await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
const port = (httpServer.address() as AddressInfo).port;

const dir = await mkdtemp(join(tmpdir(), "openfuse-p2-eval-"));
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: dir,
  agentBackend: "sample",
  intelligenceApiKey: "eval-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const server = await createApp(db, config);

try {
  // --- 1. N1 Natural-Language Extractor Benchmark (10 cases: 5 clear positive + 5 ambiguous/invalid negative) ---
  const nlCases: Array<{ id: string; mail: Mail; expectAccept: boolean }> = [
    {
      id: "pos-cn-invite",
      expectAccept: true,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-1",
        body: "您好，邀请您参加星河科技一面，时间是2026年11月25日（周三）15:00至16:00，时区Asia/Shanghai，线上会议。",
      },
    },
    {
      id: "pos-cn-reschedule",
      expectAccept: true,
      mail: {
        ...interviewDemoMail("reschedule"),
        id: "ev-2",
        body: "您好，星河科技原定2026年11月25日的一面改为2026年11月26日（周四）16:00至17:00，时区Asia/Shanghai，面试官和会议地点不变。",
      },
    },
    {
      id: "pos-cn-iso-second",
      expectAccept: true,
      mail: {
        ...interviewDemoMail("second_round"),
        id: "ev-3",
        body: "您好，邀请您参加星河科技二面，时间2026-11-27 14:00-15:00，时区Asia/Shanghai，腾讯会议。",
      },
    },
    {
      id: "pos-cn-cancel",
      expectAccept: true,
      mail: {
        ...interviewDemoMail("cancel"),
        id: "ev-4",
        body: "您好，星河科技一面已取消，感谢理解。",
      },
    },
    {
      id: "pos-en-est",
      expectAccept: true,
      mail: {
        id: "ev-5",
        threadId: "th-en",
        from: "hr@acme.example",
        sender: "Acme Recruiting",
        to: ["me@example.com"],
        subject: "Interview Invitation - Acme Labs - Round 1",
        date: "2026-11-23T09:00:00-05:00",
        unread: true,
        label: "Inbox",
        attachments: [],
        body: "We scheduled your Round 1 interview with Acme Labs on November 25, 2026 from 3:00 PM to 4:00 PM America/New_York via Zoom.",
      },
    },
    {
      id: "neg-relative-date",
      expectAccept: false,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-6",
        body: "您好，邀请您明天下午三点参加星河科技一面，线上会议。",
      },
    },
    {
      id: "neg-missing-tz",
      expectAccept: false,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-7",
        body: "您好，邀请您参加星河科技一面，时间是2026年11月25日15:00至16:00，线上会议。",
      },
    },
    {
      id: "neg-impossible-date",
      expectAccept: false,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-8",
        body: "您好，邀请您参加星河科技一面，时间是2026年2月30日15:00至16:00，时区Asia/Shanghai。",
      },
    },
    {
      id: "neg-invalid-tz",
      expectAccept: false,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-9",
        body: "您好，邀请您参加星河科技一面，时间是2026年11月25日15:00至16:00，时区Invalid/Zone。",
      },
    },
    {
      id: "neg-marketing-noise",
      expectAccept: false,
      mail: {
        ...interviewDemoMail("invite"),
        id: "ev-10",
        subject: "限时优惠券",
        body: "双十二大促，全场五折优惠，点击退订。",
      },
    },
  ];
  let nlCorrect = 0;
  let falsePositives = 0;
  for (const c of nlCases) {
    let accepted = false;
    try {
      parseInterviewMail(c.mail);
      accepted = true;
    } catch {
      accepted = false;
    }
    if (accepted === c.expectAccept) nlCorrect++;
    if (accepted && !c.expectAccept) falsePositives++;
  }

  // --- 2. Internal Event Bus Auto-Linkage + Live Local Feishu Webhook Delivery ---
  const owner = "eval-p2";
  const secret = "eval-feishu-secret-key";
  await server.agent.memory.remember(
    owner,
    { text: "我日常关注 Agent Context Engineering、KV Cache 与个人管家架构实践。" },
    { now, useModel: false },
  );
  await server.agent.proactive.delivery.upsertChannel(
    owner,
    {
      name: "飞书实时推送",
      provider: "feishu",
      webhookUrl: `http://127.0.0.1:${port}/feishu/eval-bot-token`,
      secret,
      enabled: true,
      minLevel: "notify",
      quietHours: {
        enabled: true,
        startHour: 23,
        endHour: 8,
        timeZone: "Asia/Shanghai",
        allowCriticalBreakthrough: true,
      },
    },
    now,
  );

  const t0 = performance.now();
  // Producer 1: InterviewService natural-language reschedule
  await server.agent.interviews.ingest(
    owner,
    "sample-google",
    [nlCases[0].mail, nlCases[1].mail],
    now,
  );
  // Producer 2: FeedService discovery matching user profile memory
  const feedItem: FeedItem = {
    id: "feed-eval-1",
    topic: "Agent Context Engineering",
    title: "2026 Personal Agent Context Engineering 与 KV Cache 实践",
    url: "https://example.com/context-kv-cache",
    source: "InfoQ 中文",
    excerpt: "深入剖析个人管家 Context Engineering 与 KV Cache 命中率优化。",
    foundAt: new Date(now).toISOString(),
    action: true,
  };
  await server.agent.proactive.onFeedItemsDiscovered(owner, [feedItem], now + 1000);
  // Producer 3: Monitor change
  await server.agent.proactive.onMonitorChanged(
    owner,
    {
      monitorId: "mon-eval-1",
      title: "目标岗位投递状态监控",
      url: "https://careers.xinghe.example/status",
      summary: "状态由简历筛选变更为待安排技术一面",
      key: "mon-eval-1:1:abc",
    },
    now + 2000,
  );
  // Producer 4: Approved Calendar Action via ActionService
  const proposal = await server.agent.actions.propose(owner, {
    kind: "calendar.create",
    data: {
      title: "星河一面复盘准备",
      start: "2026-11-26T15:00:00+08:00",
      end: "2026-11-26T16:00:00+08:00",
      timeZone: "Asia/Shanghai",
    },
  });
  await server.agent.actions.decide(owner, proposal.id, proposal.hash, "approve");
  const linkageLatencyMs = Number((performance.now() - t0).toFixed(2));

  // Verify dedup on subsequent poll
  const webhooksBeforePoll = receivedWebhooks.length;
  await db.put(owner, "mail", nlCases[0].mail);
  await db.put(owner, "mail", nlCases[1].mail);
  await server.agent.proactive.poll(owner, async () => {}, now + 30_000);
  const duplicatePushesOnPoll = receivedWebhooks.length - webhooksBeforePoll;

  // Verify Quiet Hours (03:00 AM suppresses notify, allows critical >= 0.90)
  const night = Date.parse("2026-12-22T03:00:00+08:00");
  const nightReg = await server.agent.proactive.delivery.deliver(
    owner,
    { title: "夜间普通消息", summary: "不急", decision: "notify", importance: 0.68 },
    "eval-night-reg",
    night,
  );
  const nightCrit = await server.agent.proactive.delivery.deliver(
    owner,
    { title: "夜间紧急冲突", summary: "紧急", decision: "act_plan", importance: 0.95 },
    "eval-night-crit",
    night,
  );

  // Verify Feishu HMAC on every single received webhook (including quiet-hours breakthrough)
  const validHmacCount = receivedWebhooks.filter((w) => {
    const ts = String(w.body.timestamp ?? "");
    const sig = String(w.body.sign ?? "");
    return Boolean(ts) && sig === signFeishuWebhook(ts, secret);
  }).length;

  // Verify SSRF blocks 4 dangerous URLs
  const ssrfUrls = [
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1/hook",
    "http://192.168.1.10/hook",
    "https://user:pass@open.feishu.cn/hook",
  ];
  const ssrfBlocked = ssrfUrls.filter((u) => {
    try {
      assertSafeWebhookUrl(u);
      return false;
    } catch {
      return true;
    }
  }).length;

  const status = await server.agent.proactive.status(owner);
  const linkedSources = new Set(status.recentDispatches.map((d) => d.event.source));

  console.log(
    JSON.stringify(
      {
        evaluation:
          "P2 端到端主动闭环（N1自然语言抽取 + 4源内部事件总线联动 + 飞书Webhook签名外推）离线评测",
        n1NaturalLanguageExtractor: {
          cases: nlCases.length,
          correct: nlCorrect,
          accuracyPct: Number(((nlCorrect / nlCases.length) * 100).toFixed(1)),
          falsePositives,
        },
        internalEventBusAutoLinkage: {
          linkedSources: [...linkedSources].sort(),
          linkedSourceCount: `${linkedSources.size}/4`,
          totalDispatches: status.stats.totalDispatches,
          endToEndLatencyMs: linkageLatencyMs,
          duplicatePushesAfterPoll: duplicatePushesOnPoll,
        },
        webhookDeliveryAndSecurity: {
          feishuDeliveredCount: receivedWebhooks.length,
          feishuHmacVerified: `${validHmacCount}/${receivedWebhooks.length}`,
          quietHoursRegularStatus: nightReg[0]?.status ?? null,
          quietHoursCriticalBreakthroughStatus: nightCrit[0]?.status ?? null,
          ssrfBlocked: `${ssrfBlocked}/${ssrfUrls.length}`,
        },
      },
      null,
      2,
    ),
  );
} finally {
  httpServer.close();
  await server.agent.stop();
  await db.close();
  await rm(dir, { recursive: true, force: true });
}
