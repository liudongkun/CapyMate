import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { agentConfigured } from "../apps/server/src/agent.ts";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { resolveModelAdapter } from "../apps/server/src/engine/tanstack-agent.ts";
import {
  domesticLlmPresets,
  resolveDomesticLlm,
} from "../apps/server/src/localization/llm-providers.ts";
import { embeddingConfigFromEnv } from "../apps/server/src/memory/tokens.ts";
import type { ActionProposal } from "../packages/domain/src/index.ts";
import { assertSafeFeedUrl, parseRssOrAtomXml } from "../packages/integrations/src/china-feeds.ts";
import { decodeMimeHeader, parseRfc5322Mail } from "../packages/integrations/src/china-mail.ts";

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

/** Spin up an in-process TCP IMAP server that enforces 163's RFC 2971 ID command before SELECT. */
async function startMock163ImapServer(messages: string[]) {
  let receivedIdCommand = false;
  const server = net.createServer((socket) => {
    socket.write("* OK Mock 163 IMAP4rev1 Server Ready\r\n");
    let buf = "";
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (buf.includes("\r\n")) {
        const idx = buf.indexOf("\r\n");
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const [tag, cmd = "", ...rest] = line.split(" ");
        const upper = cmd.toUpperCase();
        if (upper === "LOGIN") {
          socket.write(`${tag} OK LOGIN completed\r\n`);
        } else if (upper === "ID") {
          receivedIdCommand = true;
          socket.write('* ID ("name" "163-mock")\r\n');
          socket.write(`${tag} OK ID completed\r\n`);
        } else if (upper === "SELECT") {
          if (!receivedIdCommand) {
            socket.write(`${tag} NO Unsafe Login. Please contact kefu@188.com\r\n`);
          } else {
            socket.write(`* ${messages.length} EXISTS\r\n`);
            socket.write(`${tag} OK [READ-WRITE] SELECT completed\r\n`);
          }
        } else if (upper === "FETCH") {
          messages.forEach((raw, i) => {
            const bytes = Buffer.byteLength(raw, "utf8");
            socket.write(`* ${i + 1} FETCH (BODY[] {${bytes}}\r\n${raw})\r\n`);
          });
          socket.write(`${tag} OK FETCH completed\r\n`);
        } else if (upper === "LOGOUT") {
          socket.write("* BYE Mock IMAP logging out\r\n");
          socket.write(`${tag} OK LOGOUT completed\r\n`);
          socket.end();
        } else {
          socket.write(`${tag} BAD Unknown command ${rest.join(" ")}\r\n`);
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as net.AddressInfo;
  return {
    port: address.port,
    didReceiveId: () => receivedIdCommand,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Spin up an in-process TCP SMTP server recording AUTH LOGIN, envelope, and DATA payload. */
async function startMockSmtpServer() {
  const received: Array<{ from: string; to: string[]; data: string }> = [];
  const server = net.createServer((socket) => {
    socket.write("220 mock.smtp.163.com ESMTP Ready\r\n");
    let buf = "";
    let state: "cmd" | "auth_user" | "auth_pass" | "data" = "cmd";
    let current = { from: "", to: [] as string[], data: "" };

    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (buf.includes("\r\n")) {
        const idx = buf.indexOf("\r\n");
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);

        if (state === "data") {
          if (line === ".") {
            received.push({ ...current, to: [...current.to] });
            current = { from: "", to: [], data: "" };
            state = "cmd";
            socket.write("250 OK Message accepted\r\n");
          } else {
            current.data += `${line}\r\n`;
          }
          continue;
        }
        if (state === "auth_user") {
          state = "auth_pass";
          socket.write("334 UGFzc3dvcmQ6\r\n");
          continue;
        }
        if (state === "auth_pass") {
          state = "cmd";
          socket.write("235 Authentication successful\r\n");
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO")) {
          socket.write("250-mock.smtp.163.com\r\n250 AUTH LOGIN\r\n");
        } else if (upper === "AUTH LOGIN") {
          state = "auth_user";
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (upper.startsWith("MAIL FROM:")) {
          current.from = line.slice("MAIL FROM:".length).trim();
          socket.write("250 OK\r\n");
        } else if (upper.startsWith("RCPT TO:")) {
          current.to.push(line.slice("RCPT TO:".length).trim());
          socket.write("250 OK\r\n");
        } else if (upper === "DATA") {
          state = "data";
          socket.write("354 Start mail input\r\n");
        } else if (upper === "QUIT") {
          socket.write("221 Bye\r\n");
          socket.end();
        } else {
          socket.write("500 Unrecognized command\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as net.AddressInfo;
  return {
    port: address.port,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("domestic LLM registry resolves all 6 Chinese providers, agentConfigured, and auto embeddings", () => {
  assert.equal(domesticLlmPresets.length, 6);
  const env = {
    DEEPSEEK_API_KEY: "ds-key",
    DASHSCOPE_API_KEY: "qwen-key",
    ARK_API_KEY: "ark-key",
    ZHIPU_API_KEY: "glm-key",
    MOONSHOT_API_KEY: "kimi-key",
    SILICONFLOW_API_KEY: "sf-key",
    MEMORY_EMBEDDING_AUTO: "true",
  };

  assert.equal(
    resolveDomesticLlm("deepseek", "deepseek-chat", env)?.baseURL,
    "https://api.deepseek.com/v1",
  );
  assert.equal(
    resolveDomesticLlm("dashscope", "qwen-plus", env)?.baseURL,
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
  );
  assert.equal(
    resolveDomesticLlm("ark", "ep-12345", env)?.baseURL,
    "https://ark.cn-beijing.volces.com/api/v3",
  );
  assert.equal(resolveDomesticLlm("glm", "glm-4-plus", env)?.apiKey, "glm-key");
  assert.equal(resolveDomesticLlm("kimi", "kimi-k2", env)?.apiKey, "kimi-key");
  assert.equal(resolveDomesticLlm("siliconflow", "deepseek-ai/DeepSeek-V3", env)?.apiKey, "sf-key");

  // Adapter instantiation succeeds natively for domestic provider prefixes.
  const prevKey = process.env.DEEPSEEK_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  try {
    delete process.env.OPENAI_API_KEY;
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";
    assert.ok(resolveModelAdapter("deepseek/deepseek-chat"));
    assert.equal(
      agentConfigured({
        ...testConfig(tmpdir()),
        agentBackend: "model",
        model: "deepseek/deepseek-chat",
      }),
      true,
    );
  } finally {
    if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prevKey;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }

  // Domestic embedding auto-resolution picks DashScope text-embedding-v3 when enabled.
  const embed = embeddingConfigFromEnv(env);
  assert.equal(embed?.model, "text-embedding-v3");
  assert.equal(embed?.apiKey, "qwen-key");
});

test("RFC 2047 UTF-8 / GBK MIME header and RFC 5322 email parsing handle Chinese content accurately", () => {
  const utf8Subj = `=?UTF-8?B?${Buffer.from("星河科技一面改期通知", "utf8").toString("base64")}?=`;
  assert.equal(decodeMimeHeader(utf8Subj), "星河科技一面改期通知");

  // GBK bytes for "中文测试" = D6 D0 CE C4 B2 E2 CA D4
  const gbkBase64 = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]).toString(
    "base64",
  );
  assert.equal(decodeMimeHeader(`=?GBK?B?${gbkBase64}?=`), "中文测试");

  const rawMail = [
    "Message-ID: <msg-cn-01@xinghe.example>",
    `From: =?UTF-8?B?${Buffer.from("星河招聘", "utf8").toString("base64")}?= <hr@xinghe.example>`,
    "To: me@163.com",
    `Subject: ${utf8Subj}`,
    "Date: Mon, 23 Nov 2026 09:30:00 +0800",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("公司：星河科技\n轮次：一面\n面试编号：XH-2026-001\n操作：邀请", "utf8").toString(
      "base64",
    ),
  ].join("\r\n");

  const parsed = parseRfc5322Mail(rawMail, "fallback-1", "Inbox · 163");
  assert.equal(parsed.sender, "星河招聘");
  assert.equal(parsed.from, "hr@xinghe.example");
  assert.equal(parsed.subject, "星河科技一面改期通知");
  assert.ok(parsed.body.includes("XH-2026-001"));
});

test("China 163 IMAP/SMTP integrates AES-256-GCM vault, RFC 2971 ID handshake, Proactive Loop and T3 approval", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-china-mail-"));
  const db = await createStore();
  const interviewRaw = [
    "Message-ID: <163-interview-01@xinghe.example>",
    "From: HR <hr@xinghe.example>",
    "To: candidate@163.com",
    `Subject: =?UTF-8?B?${Buffer.from("星河科技一面改期通知", "utf8").toString("base64")}?=`,
    "Date: Mon, 23 Nov 2026 10:00:00 +0800",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(
      [
        "公司：星河科技",
        "轮次：一面",
        "面试编号：XH-2026-001",
        "操作：改期",
        "开始：2026-11-26T16:00:00+08:00",
        "结束：2026-11-26T17:00:00+08:00",
        "时区：Asia/Shanghai",
        "地点：腾讯会议",
      ].join("\n"),
      "utf8",
    ).toString("base64"),
  ].join("\r\n");

  const promoRaw = [
    "Message-ID: <163-promo-01@shop.example>",
    "From: Promo <promo@shop.example>",
    "To: candidate@163.com",
    `Subject: =?UTF-8?B?${Buffer.from("限时特惠促销优惠券（可退订）", "utf8").toString("base64")}?=`,
    "Date: Mon, 23 Nov 2026 10:05:00 +0800",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    "newsletter unsubscribe promotion",
  ].join("\r\n");

  const imap = await startMock163ImapServer([interviewRaw, promoRaw]);
  const smtp = await startMockSmtpServer();
  const server = await createApp(db, testConfig(dir));

  try {
    const session = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const { token } = (await session.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Connect 163 mailbox pointing to local mock IMAP/SMTP ports.
    const authCode = "MY_SECRET_163_AUTH_CODE";
    const connectRes = await server.app.request("/api/localization/mail/connect", {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "163",
        email: "candidate@163.com",
        authCode,
        imapHost: "127.0.0.1",
        imapPort: imap.port,
        smtpHost: "127.0.0.1",
        smtpPort: smtp.port,
        secure: false,
      }),
    });
    assert.equal(connectRes.status, 201);
    const connectedBody = await connectRes.json();
    assert.equal(connectedBody.connected, true);
    assert.equal(connectedBody.provider, "163");
    assert.ok(!JSON.stringify(connectedBody).includes(authCode), "authCode must never be returned");

    // Verify stored credential is AES-256-GCM encrypted (v1.*), never plaintext.
    const storedCred = await db.get<{ secret: string }>("local-user", "credentials", "china-mail");
    assert.ok(storedCred?.secret.startsWith("v1."));
    assert.ok(!storedCred?.secret.includes(authCode));

    // Sync via IMAP -> verifies 163 RFC 2971 ID handshake & pipes into Proactive Loop!
    const syncRes = await server.app.request("/api/localization/mail/sync", {
      method: "POST",
      headers,
      body: JSON.stringify({ limit: 10 }),
    });
    assert.equal(syncRes.status, 200);
    const synced = await syncRes.json();
    assert.equal(imap.didReceiveId(), true, "163 IMAP adapter must send RFC 2971 ID before SELECT");
    assert.equal(synced.fetchedCount, 2);
    assert.equal(synced.newEventsCount, 2);
    assert.ok(
      synced.dispatches.some(
        (d: { event: { type: string }; status: string }) =>
          d.event.type === "mail.interview_change" && d.status === "proposed",
      ),
      "interview mail should automatically trigger T3 governed ActionProposal",
    );
    assert.ok(
      synced.dispatches.some(
        (d: { event: { type: string }; status: string }) =>
          d.event.type === "mail.received" && d.status === "ignored",
      ),
      "promotional mail should be suppressed by Proactive Loop",
    );

    // Outbound email MUST go through T3 ActionProposal approval, then dispatch via ChinaMail SMTP!
    const sendPropRes = await server.app.request("/api/actions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "email.send",
        data: {
          to: ["hr@xinghe.example"],
          subject: "确认周四一面时间",
          body: "您好，周四下午4点准时参加星河科技一面。",
        },
      }),
    });
    assert.equal(sendPropRes.status, 201);
    const sendProp = (await sendPropRes.json()) as ActionProposal;
    assert.equal(smtp.received.length, 0, "SMTP must not send before user approval");

    const approveRes = await server.app.request(`/api/actions/${sendProp.id}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ hash: sendProp.hash, decision: "approve" }),
    });
    assert.equal(approveRes.status, 200);
    const sent = (await approveRes.json()) as ActionProposal;
    assert.equal(sent.status, "succeeded");
    assert.ok(sent.result?.includes("ChinaMail SMTP (163)"));
    assert.equal(smtp.received.length, 1);
    assert.equal(smtp.received[0].from, "<candidate@163.com>");
    assert.deepEqual(smtp.received[0].to, ["<hr@xinghe.example>"]);
  } finally {
    await server.agent.stop();
    await db.close();
    await imap.close();
    await smtp.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("domestic RSS/Atom parser blocks SSRF private hosts and feeds Proactive Loop with memory personalization", async () => {
  // SSRF protection blocks loopback and cloud metadata endpoints.
  for (const badUrl of [
    "http://127.0.0.1:8787/feed",
    "http://localhost/rss.xml",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/internal.xml",
    "http://192.168.1.1/feed",
  ]) {
    assert.throws(() => assertSafeFeedUrl(badUrl), /SSRF/i);
  }
  assert.ok(assertSafeFeedUrl("https://sspai.com/feed"));

  const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel><title>少数派</title>
    <item>
      <title><![CDATA[LLM Agent 上下文工程与分布式系统实战]]></title>
      <link>https://sspai.com/post/99001</link>
      <description><![CDATA[<p>深度解析 LLM Agent 上下文工程、长期记忆分层与分布式系统任务调度。</p>]]></description>
      <pubDate>Mon, 23 Nov 2026 08:00:00 +0800</pubDate>
    </item>
    <item>
      <title><![CDATA[秋季露营装备入门指南]]></title>
      <link>https://sspai.com/post/99002</link>
      <description><![CDATA[帐篷与户外睡袋对比。]]></description>
      <pubDate>Mon, 23 Nov 2026 07:00:00 +0800</pubDate>
    </item>
  </channel></rss>`;

  const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom"><title>阮一峰</title>
    <entry>
      <title>科技爱好者周刊：AI Agent 架构演进</title>
      <link href="https://www.ruanyifeng.com/blog/2026/11/weekly-400.html" />
      <summary>讨论 Personal Agent 权限治理与本地化部署。</summary>
      <updated>2026-11-23T09:00:00+08:00</updated>
    </entry>
  </feed>`;

  const rssItems = parseRssOrAtomXml(sampleRss, { id: "sspai", name: "少数派" });
  assert.equal(rssItems.length, 2);
  assert.equal(rssItems[0].title, "LLM Agent 上下文工程与分布式系统实战");

  const atomItems = parseRssOrAtomXml(sampleAtom, { id: "ruanyifeng", name: "阮一峰的网络日志" });
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].url, "https://www.ruanyifeng.com/blog/2026/11/weekly-400.html");

  const dir = await mkdtemp(join(tmpdir(), "openfuse-china-feed-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));
  try {
    await server.agent.memory.remember(
      "local-user",
      { text: "我日常关注 LLM Agent、上下文工程和分布式系统方向的技术动态。", source: "You" },
      { useModel: false },
    );
    const synced = await server.agent.localization.syncDomesticFeeds(
      "local-user",
      { presetIds: ["sspai"] },
      {
        fetchImpl: async () => new Response(sampleRss, { status: 200 }),
      },
    );
    assert.equal(synced.articlesFetched, 2);
    const agentArticle = synced.dispatches.find((d) => d.event.title.includes("LLM Agent"));
    const campArticle = synced.dispatches.find((d) => d.event.title.includes("露营"));
    assert.equal(agentArticle?.triage.decision, "act_plan");
    assert.equal(campArticle?.triage.decision, "ignore");
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
