import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import {
  domesticLlmPresets,
  resolveDomesticLlm,
} from "../../apps/server/src/localization/llm-providers.ts";
import { embeddingConfigFromEnv } from "../../apps/server/src/memory/tokens.ts";
import {
  assertSafeFeedUrl,
  parseRssOrAtomXml,
} from "../../packages/integrations/src/china-feeds.ts";
import {
  chinaMailPresets,
  decodeMimeHeader,
  resolveChinaMailConfig,
} from "../../packages/integrations/src/china-mail.ts";

/**
 * Reproducible offline verification benchmark for Chinese LLM gateways & domestic internet
 * service localization (IMAP/SMTP presets, RFC 2971 163 ID, GBK/UTF-8 MIME, AES-256-GCM vault,
 * RSS/Atom media aggregation, and SSRF defense).
 */
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: join(tmpdir(), "openfuse-loc-eval"),
  agentBackend: "sample",
  intelligenceApiKey: "eval-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const server = await createApp(db, config);

interface EvalCheck {
  id: string;
  area: "llm" | "mail" | "media" | "security";
  check: string;
  pass: boolean;
  observed: unknown;
}

const checks: EvalCheck[] = [];
try {
  // L1: All 6 domestic LLM gateways resolve to OpenAI-compatible Chat Completions endpoints.
  const fakeEnv = {
    DEEPSEEK_API_KEY: "k1",
    DASHSCOPE_API_KEY: "k2",
    ARK_API_KEY: "k3",
    ZHIPU_API_KEY: "k4",
    MOONSHOT_API_KEY: "k5",
    SILICONFLOW_API_KEY: "k6",
    MEMORY_EMBEDDING_AUTO: "true",
  };
  const resolvedLlms = domesticLlmPresets.map((p) =>
    resolveDomesticLlm(p.id, p.defaultModel, fakeEnv),
  );
  checks.push({
    id: "LOC-1",
    area: "llm",
    check: "6 家主流国产大模型网关（DeepSeek/通义/豆包/智谱/Kimi/硅基流动）原生路由解析",
    pass: resolvedLlms.every((r) => Boolean(r?.baseURL && r?.apiKey)),
    observed: resolvedLlms.map((r) => ({ id: r?.preset.id, baseURL: r?.baseURL })),
  });

  // L2: Domestic embedding auto-resolution for T2 Memory vector recall.
  const embed = embeddingConfigFromEnv(fakeEnv);
  checks.push({
    id: "LOC-2",
    area: "llm",
    check: "国产 Embedding 网关自动识别（DashScope text-embedding-v3）",
    pass: embed?.model === "text-embedding-v3" && embed?.apiKey === "k2",
    observed: { model: embed?.model, baseUrl: embed?.baseUrl },
  });

  // L3: Domestic mail presets (QQ / 163 / 126 / Aliyun / Tencent) & 163 RFC 2971 ID flag.
  const mail163 = resolveChinaMailConfig({
    provider: "163",
    email: "user@163.com",
    authCode: "code",
    secure: true,
  });
  const mailQQ = resolveChinaMailConfig({
    provider: "qq",
    email: "user@qq.com",
    authCode: "code",
    secure: true,
  });
  checks.push({
    id: "LOC-3",
    area: "mail",
    check: "国内主流邮箱预设（QQ/163/126/阿里/腾讯企业邮）及 163 RFC 2971 ID 强制握手标记",
    pass:
      chinaMailPresets.length >= 5 &&
      mail163.requiresImapId === true &&
      mail163.imapHost === "imap.163.com" &&
      mailQQ.imapHost === "imap.qq.com",
    observed: {
      presets: chinaMailPresets.map((p) => p.id),
      imap163IdRequired: mail163.requiresImapId,
    },
  });

  // L4: UTF-8 and GBK MIME header decoding.
  const utf8 = decodeMimeHeader(
    `=?UTF-8?B?${Buffer.from("面试邀约确认", "utf8").toString("base64")}?=`,
  );
  const gbk = decodeMimeHeader(
    `=?GBK?B?${Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]).toString("base64")}?=`,
  );
  checks.push({
    id: "LOC-4",
    area: "mail",
    check: "中文邮件头 RFC 2047 UTF-8 与 GBK 编码解码准确",
    pass: utf8 === "面试邀约确认" && gbk === "中文测试",
    observed: { utf8, gbk },
  });

  // L5: AES-256-GCM encrypted credential vault (no plaintext leakage).
  const rawAuthCode = "PLAIN_AUTH_SECRET_9988";
  const status = await server.agent.localization.connectMail("eval-loc-user", {
    provider: "qq",
    email: "demo@qq.com",
    authCode: rawAuthCode,
    secure: true,
  });
  const rawRow = await db.get<{ secret: string }>("eval-loc-user", "credentials", "china-mail");
  const encryptedOk =
    Boolean(rawRow?.secret.startsWith("v1.")) &&
    !rawRow?.secret.includes(rawAuthCode) &&
    !JSON.stringify(status).includes(rawAuthCode);
  checks.push({
    id: "LOC-5",
    area: "security",
    check: "邮箱授权码经 AES-256-GCM 加密落库，响应与存储均无明文泄露",
    pass: encryptedOk,
    observed: { envelopeVersion: rawRow?.secret.slice(0, 2), connected: status.connected },
  });

  // L6: SSRF private-IP & metadata protection on custom domestic RSS/Atom feeds.
  const ssrfTargets = [
    "http://127.0.0.1/rss",
    "http://localhost:8787/feed",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1/internal",
  ];
  let blockedCount = 0;
  for (const url of ssrfTargets) {
    try {
      assertSafeFeedUrl(url);
    } catch {
      blockedCount++;
    }
  }
  checks.push({
    id: "LOC-6",
    area: "security",
    check: "自定义国内 RSS/Atom 源 SSRF 防护（拦截环回、内网与云元数据地址）",
    pass: blockedCount === ssrfTargets.length,
    observed: { blocked: `${blockedCount}/${ssrfTargets.length}` },
  });

  // L7: Domestic RSS/Atom parsing & Proactive Loop T2 memory personalization.
  const rssXml = `<rss version="2.0"><channel>
    <item><title><![CDATA[LLM Agent 上下文工程实践]]></title><link>https://sspai.com/post/1</link><description>深度解析 LLM Agent 上下文工程与分布式系统</description></item>
    <item><title><![CDATA[周末烘焙甜品指南]]></title><link>https://sspai.com/post/2</link><description>草莓蛋糕做法</description></item>
  </channel></rss>`;
  const parsed = parseRssOrAtomXml(rssXml, { id: "sspai", name: "少数派" });
  await server.agent.memory.remember(
    "eval-loc-user",
    { text: "我日常关注 LLM Agent、上下文工程和分布式系统方向的技术动态。", source: "You" },
    { useModel: false },
  );
  const feedSync = await server.agent.localization.syncDomesticFeeds(
    "eval-loc-user",
    { presetIds: ["sspai"] },
    { fetchImpl: async () => new Response(rssXml, { status: 200 }) },
  );
  const techDecision = feedSync.dispatches.find((d) => d.event.title.includes("LLM Agent"))?.triage
    .decision;
  const noiseDecision = feedSync.dispatches.find((d) => d.event.title.includes("烘焙"))?.triage
    .decision;
  checks.push({
    id: "LOC-7",
    area: "media",
    check: "国内 RSS/Atom 解析并接入 Proactive Loop + T2 记忆个性化分流",
    pass: parsed.length === 2 && techDecision === "act_plan" && noiseDecision === "ignore",
    observed: { parsed: parsed.length, techDecision, noiseDecision },
  });

  const passed = checks.filter((c) => c.pass).length;
  console.log(
    JSON.stringify(
      {
        evaluation: "国产大模型接口与国内互联网服务本土化适配离线评测",
        total: checks.length,
        passed,
        passRatePct: Number(((passed / checks.length) * 100).toFixed(1)),
        checks,
      },
      null,
      2,
    ),
  );
} finally {
  await server.agent.stop();
  await db.close();
}
