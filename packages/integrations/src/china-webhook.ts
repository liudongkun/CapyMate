import { createHmac } from "node:crypto";
import type {
  ProactiveDecisionLevel,
  ProactiveWebhookProvider,
} from "../../domain/src/proactive.ts";

export interface ProactiveWebhookMessage {
  title: string;
  summary: string;
  decision: ProactiveDecisionLevel;
  importance: number;
  source?: string;
  reasons?: string[];
  conflicts?: string[];
  actionId?: string;
  taskId?: string;
  occurredAt?: string;
}

export interface BuiltWebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface WebhookSendOptions {
  secret?: string;
  nowMs?: number;
  timeoutMs?: number;
  allowLocalhost?: boolean;
  fetchFn?: typeof fetch;
}

export interface WebhookSendResult {
  ok: boolean;
  httpStatus?: number;
  error?: string;
}

const privateHostPattern =
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|172\.(?:1[6-9]|2\d|3[01])\.)/i;

/** Validate webhook URL against SSRF rules (blocks loopback, RFC 1918 private IPs, and cloud metadata). */
export function assertSafeWebhookUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {},
): URL {
  const parsed = new URL(rawUrl);
  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new Error("Only http(s) webhook URLs are allowed");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not embed credentials");
  }
  const isLoopback = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(parsed.hostname);
  if (privateHostPattern.test(parsed.hostname) && !(options.allowLocalhost && isLoopback)) {
    throw new Error(`Webhook host "${parsed.hostname}" is blocked by SSRF policy`);
  }
  return parsed;
}

/** Mask webhook token path segments before exposing channel metadata via API. */
export function maskWebhookUrl(rawUrl: string): { host: string; masked: string } {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const maskedSegments = segments.map((seg, idx) =>
      idx === segments.length - 1 && seg.length > 8
        ? `${seg.slice(0, 4)}****${seg.slice(-4)}`
        : seg,
    );
    const maskedPath = maskedSegments.length ? `/${maskedSegments.join("/")}` : "";
    const hasQuery = parsed.search.length > 0 ? "?***" : "";
    return {
      host: parsed.host,
      masked: `${parsed.protocol}//${parsed.host}${maskedPath}${hasQuery}`,
    };
  } catch {
    return { host: "invalid", masked: "***" };
  }
}

/** Official Feishu / Lark custom bot v2 HMAC-SHA256 signature. */
export function signFeishuWebhook(timestampSeconds: string, secret: string): string {
  const stringToSign = `${timestampSeconds}\n${secret}`;
  return createHmac("sha256", stringToSign).update("").digest("base64");
}

/** Official DingTalk custom bot HMAC-SHA256 signature. */
export function signDingTalkWebhook(timestampMillis: string, secret: string): string {
  const stringToSign = `${timestampMillis}\n${secret}`;
  return createHmac("sha256", secret).update(stringToSign).digest("base64");
}

/** Generic HMAC-SHA256 payload digest for custom webhook receivers. */
export function signGenericWebhook(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function formatMarkdownLines(msg: ProactiveWebhookMessage): string {
  const badge =
    msg.decision === "act_plan"
      ? "🚨 高优行动"
      : msg.decision === "notify"
        ? "🔔 主动提醒"
        : "📋 汇总摘要";
  const lines = [
    `**${badge}｜${msg.title}**`,
    "",
    msg.summary,
    "",
    `- 重要度：**${Math.round(msg.importance * 100)}%**${msg.source ? ` · 来源：\`${msg.source}\`` : ""}`,
  ];
  if (msg.conflicts?.length) {
    lines.push(`- ⚠️ 冲突/约束：${msg.conflicts.join("；")}`);
  }
  if (msg.reasons?.length) {
    lines.push(`- 判定依据：${msg.reasons.join("；")}`);
  }
  if (msg.actionId) {
    lines.push(`- 审批提案：\`${msg.actionId}\`（需在应用内人工确认后才会写入外部系统）`);
  }
  if (msg.taskId) {
    lines.push(`- 关联任务：\`${msg.taskId}\``);
  }
  return lines.join("\n");
}

/** Build a provider-specific signed HTTP request payload (pure function). */
export function buildWebhookRequest(
  provider: ProactiveWebhookProvider,
  rawUrl: string,
  message: ProactiveWebhookMessage,
  options: Pick<WebhookSendOptions, "secret" | "nowMs" | "allowLocalhost"> = {},
): BuiltWebhookRequest {
  const parsed = assertSafeWebhookUrl(rawUrl, { allowLocalhost: options.allowLocalhost });
  const nowMs = options.nowMs ?? Date.now();
  const markdown = formatMarkdownLines(message);
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "User-Agent": "OpenFuse-PersonalAgent/1.0",
  };

  if (provider === "feishu") {
    const templateColor =
      message.decision === "act_plan" ? "red" : message.decision === "notify" ? "blue" : "grey";
    const payload: Record<string, unknown> = {
      msg_type: "interactive",
      card: {
        header: {
          template: templateColor,
          title: { tag: "plain_text", content: `OpenFuse · ${message.title}` },
        },
        elements: [{ tag: "markdown", content: markdown }],
      },
    };
    if (options.secret) {
      const ts = String(Math.floor(nowMs / 1000));
      payload.timestamp = ts;
      payload.sign = signFeishuWebhook(ts, options.secret);
    }
    return { url: parsed.toString(), headers, body: JSON.stringify(payload) };
  }

  if (provider === "wecom") {
    const payload = {
      msgtype: "markdown",
      markdown: { content: markdown },
    };
    return { url: parsed.toString(), headers, body: JSON.stringify(payload) };
  }

  if (provider === "dingtalk") {
    const target = new URL(parsed.toString());
    if (options.secret) {
      const ts = String(nowMs);
      target.searchParams.set("timestamp", ts);
      target.searchParams.set("sign", signDingTalkWebhook(ts, options.secret));
    }
    const payload = {
      msgtype: "markdown",
      markdown: {
        title: `OpenFuse · ${message.title}`,
        text: markdown,
      },
    };
    return { url: target.toString(), headers, body: JSON.stringify(payload) };
  }

  // generic JSON webhook
  const body = JSON.stringify({
    event: "openfuse.proactive",
    sentAt: new Date(nowMs).toISOString(),
    ...message,
  });
  if (options.secret) {
    headers["X-OpenFuse-Signature-256"] = signGenericWebhook(body, options.secret);
  }
  return { url: parsed.toString(), headers, body };
}

/** Deliver a signed webhook notification with timeout and platform-level error checking. */
export async function sendProactiveWebhook(
  provider: ProactiveWebhookProvider,
  rawUrl: string,
  message: ProactiveWebhookMessage,
  options: WebhookSendOptions = {},
): Promise<WebhookSendResult> {
  let req: BuiltWebhookRequest;
  try {
    req = buildWebhookRequest(provider, rawUrl, message, options);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Invalid webhook URL" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  const doFetch = options.fetchFn ?? fetch;

  try {
    const response = await doFetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    });
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      return {
        ok: false,
        httpStatus: response.status,
        error: `HTTP ${response.status}: ${text.slice(0, 200)}`,
      };
    }
    // Check Chinese bot platform JSON error codes even on HTTP 200 responses.
    if (text.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(text) as {
          code?: number;
          errcode?: number;
          msg?: string;
          errmsg?: string;
        };
        const errCode =
          typeof parsed.errcode === "number"
            ? parsed.errcode
            : typeof parsed.code === "number"
              ? parsed.code
              : 0;
        if (errCode !== 0) {
          return {
            ok: false,
            httpStatus: response.status,
            error: `Platform code ${errCode}: ${parsed.errmsg ?? parsed.msg ?? "delivery rejected"}`,
          };
        }
      } catch {
        // Non-JSON or ignored body on 2xx generic webhook is treated as success.
      }
    }
    return { ok: true, httpStatus: response.status };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Webhook delivery failed",
    };
  } finally {
    clearTimeout(timeout);
  }
}
