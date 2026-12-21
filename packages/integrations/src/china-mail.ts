import { createHash } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { z } from "zod";
import { type EmailDraft, emailDraftSchema, type Mail } from "../../domain/src/index.ts";

export const chinaMailProviderSchema = z.enum([
  "qq",
  "163",
  "126",
  "aliyun_exmail",
  "tencent_exmail",
  "custom",
]);
export type ChinaMailProvider = z.infer<typeof chinaMailProviderSchema>;

export interface ChinaMailPreset {
  id: ChinaMailProvider;
  displayName: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  requiresImapId: boolean;
  authHint: string;
}

export const chinaMailPresets: readonly ChinaMailPreset[] = [
  {
    id: "qq",
    displayName: "QQ 邮箱",
    imapHost: "imap.qq.com",
    imapPort: 993,
    smtpHost: "smtp.qq.com",
    smtpPort: 465,
    requiresImapId: false,
    authHint: "需在 QQ 邮箱设置 -> 账户中开启 IMAP/SMTP 并使用 16 位授权码（非登录密码）",
  },
  {
    id: "163",
    displayName: "网易 163 邮箱",
    imapHost: "imap.163.com",
    imapPort: 993,
    smtpHost: "smtp.163.com",
    smtpPort: 465,
    requiresImapId: true,
    authHint: "网易邮箱强制要求发送 RFC 2971 IMAP ID 握手信息，请使用客户端授权密码",
  },
  {
    id: "126",
    displayName: "网易 126 邮箱",
    imapHost: "imap.126.com",
    imapPort: 993,
    smtpHost: "smtp.126.com",
    smtpPort: 465,
    requiresImapId: true,
    authHint: "请开启 IMAP/SMTP 服务并使用客户端授权密码，本适配器自动发送 IMAP ID 握手",
  },
  {
    id: "aliyun_exmail",
    displayName: "阿里企业邮箱",
    imapHost: "imap.qiye.aliyun.com",
    imapPort: 993,
    smtpHost: "smtp.qiye.aliyun.com",
    smtpPort: 465,
    requiresImapId: false,
    authHint: "使用企业邮箱账号及客户端专用密码",
  },
  {
    id: "tencent_exmail",
    displayName: "腾讯企业邮箱",
    imapHost: "imap.exmail.qq.com",
    imapPort: 993,
    smtpHost: "smtp.exmail.qq.com",
    smtpPort: 465,
    requiresImapId: false,
    authHint: "使用微信绑定后生成的客户端专用密码",
  },
  {
    id: "custom",
    displayName: "自定义 IMAP / SMTP 邮箱",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 465,
    requiresImapId: false,
    authHint: "手动指定 IMAP/SMTP 服务器地址与 TLS 端口",
  },
];

export const chinaMailConfigSchema = z
  .object({
    provider: chinaMailProviderSchema,
    email: z.email(),
    authCode: z.string().min(1).max(256),
    imapHost: z.string().trim().min(1).max(255).optional(),
    imapPort: z.number().int().min(1).max(65535).optional(),
    smtpHost: z.string().trim().min(1).max(255).optional(),
    smtpPort: z.number().int().min(1).max(65535).optional(),
    secure: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.provider === "custom" && (!val.imapHost || !val.smtpHost)) {
      ctx.addIssue({
        code: "custom",
        message: "Custom mail provider requires imapHost and smtpHost",
      });
    }
  });
export type ChinaMailConfig = z.infer<typeof chinaMailConfigSchema>;

export interface ResolvedChinaMailConfig {
  provider: ChinaMailProvider;
  email: string;
  authCode: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  secure: boolean;
  requiresImapId: boolean;
}

export function resolveChinaMailConfig(raw: ChinaMailConfig): ResolvedChinaMailConfig {
  const input = chinaMailConfigSchema.parse(raw);
  const preset = chinaMailPresets.find((p) => p.id === input.provider);
  return {
    provider: input.provider,
    email: input.email,
    authCode: input.authCode,
    imapHost: input.imapHost ?? preset?.imapHost ?? "",
    imapPort: input.imapPort ?? preset?.imapPort ?? 993,
    smtpHost: input.smtpHost ?? preset?.smtpHost ?? "",
    smtpPort: input.smtpPort ?? preset?.smtpPort ?? 465,
    secure: input.secure,
    requiresImapId: preset?.requiresImapId ?? false,
  };
}

/** Decode bytes using UTF-8 or GBK/GB18030 (common in Chinese mail servers). */
export function decodeCharsetBytes(bytes: Uint8Array, charset = "utf-8"): string {
  const lower = charset.trim().toLowerCase();
  const normalized =
    lower === "gb2312" || lower === "gbk" || lower === "gb18030" ? "gb18030" : "utf-8";
  try {
    return new TextDecoder(normalized, { fatal: false }).decode(bytes);
  } catch {
    return Buffer.from(bytes).toString("utf8");
  }
}

export function decodeQuotedPrintable(input: string, charset = "utf-8"): string {
  const cleaned = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === "=" && /^[0-9a-fA-F]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
  }
  return decodeCharsetBytes(new Uint8Array(bytes), charset);
}

/** Decode RFC 2047 encoded MIME header words like =?UTF-8?B?...?= or =?GBK?Q?...?=. */
export function decodeMimeHeader(value: string): string {
  const unfolded = value.replace(/\r?\n[ \t]+/g, " ").trim();
  return unfolded.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_full, charset: string, encoding: string, payload: string) => {
      if (encoding.toUpperCase() === "B") {
        const bytes = Buffer.from(payload, "base64");
        return decodeCharsetBytes(bytes, charset);
      }
      return decodeQuotedPrintable(payload.replace(/_/g, " "), charset);
    },
  );
}

function parseAddress(raw: string): { sender: string; email: string } {
  const decoded = decodeMimeHeader(raw);
  const angle = /^(.*)<([^<>@\s]+@[^<>@\s]+)>/.exec(decoded);
  if (angle) {
    const email = angle[2].trim();
    const sender = angle[1].replace(/^["'\s]+|["'\s]+$/g, "").trim() || email;
    return { sender, email };
  }
  const plain = decoded.trim();
  return { sender: plain, email: plain };
}

/** Parse a raw RFC 5322 email message into OpenFuse's normalized `Mail` model. */
export function parseRfc5322Mail(raw: string, fallbackId: string, label = "ChinaMail"): Mail {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerPart = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyPart = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, "") : "";

  const headers = new Map<string, string>();
  const lines = headerPart.split(/\r?\n/);
  let currentKey = "";
  for (const line of lines) {
    if (/^[ \t]/.test(line) && currentKey) {
      headers.set(currentKey, `${headers.get(currentKey) ?? ""} ${line.trim()}`);
      continue;
    }
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    currentKey = line.slice(0, idx).trim().toLowerCase();
    headers.set(currentKey, line.slice(idx + 1).trim());
  }

  const fromParsed = parseAddress(headers.get("from") ?? "unknown@example.com");
  const toHeader = headers.get("to") ?? "";
  const to = toHeader
    .split(",")
    .map((entry) => parseAddress(entry).email)
    .filter(Boolean);
  const subject = decodeMimeHeader(headers.get("subject") ?? "(无主题)");
  const messageId = (headers.get("message-id") ?? fallbackId).replace(/[<>]/g, "").trim();
  const inReplyTo = (headers.get("in-reply-to") ?? "").replace(/[<>]/g, "").trim();
  const threadSeed = inReplyTo || subject.replace(/^(?:Re|Fwd|回复|转发)[:：\s]+/i, "").trim();
  const threadId = createHash("sha256")
    .update(`china-thread:${threadSeed}`)
    .digest("hex")
    .slice(0, 24);

  const dateRaw = headers.get("date");
  const parsedDate = dateRaw ? Date.parse(dateRaw) : Number.NaN;
  const date = Number.isFinite(parsedDate)
    ? new Date(parsedDate).toISOString()
    : new Date().toISOString();

  const contentType = headers.get("content-type") ?? "text/plain; charset=utf-8";
  const charsetMatch = /charset=["']?([^;"'\s]+)/i.exec(contentType);
  const charset = charsetMatch?.[1] ?? "utf-8";
  const transferEncoding = (headers.get("content-transfer-encoding") ?? "").trim().toLowerCase();

  let body = bodyPart.trim();
  if (transferEncoding === "base64") {
    body = decodeCharsetBytes(Buffer.from(body.replace(/\s+/g, ""), "base64"), charset);
  } else if (transferEncoding === "quoted-printable") {
    body = decodeQuotedPrintable(body, charset);
  } else if (/gb2312|gbk|gb18030/i.test(charset)) {
    body = decodeCharsetBytes(Buffer.from(body, "latin1"), charset);
  }

  return {
    id: `cm-${createHash("sha256").update(messageId).digest("hex").slice(0, 20)}`,
    threadId,
    from: fromParsed.email,
    sender: fromParsed.sender,
    to,
    subject,
    body: body.slice(0, 12000),
    date,
    unread: true,
    label,
    attachments: [],
  };
}

class LineSocket {
  private buffer = "";
  private waiters: Array<() => void> = [];
  private ended = false;
  private error: Error | null = null;

  constructor(private readonly socket: net.Socket) {
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      this.flush();
    });
    socket.on("error", (err) => {
      this.error = err;
      this.flush();
    });
    socket.on("end", () => {
      this.ended = true;
      this.flush();
    });
    socket.on("close", () => {
      this.ended = true;
      this.flush();
    });
  }

  private flush() {
    const list = this.waiters.splice(0, this.waiters.length);
    for (const wake of list) wake();
  }

  private waitForData(timeoutMs: number): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    if (this.ended) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Mail socket timed out"));
      }, timeoutMs);
      this.waiters.push(() => {
        clearTimeout(timer);
        if (this.error) reject(this.error);
        else resolve();
      });
    });
  }

  async readLine(timeoutMs = 10_000): Promise<string> {
    while (true) {
      const idx = this.buffer.indexOf("\n");
      if (idx >= 0) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, "");
        this.buffer = this.buffer.slice(idx + 1);
        return line;
      }
      if (this.ended) {
        const rest = this.buffer;
        this.buffer = "";
        return rest;
      }
      await this.waitForData(timeoutMs);
    }
  }

  async readBytes(count: number, timeoutMs = 10_000): Promise<string> {
    while (Buffer.byteLength(this.buffer, "utf8") < count && !this.ended) {
      await this.waitForData(timeoutMs);
    }
    const raw = Buffer.from(this.buffer, "utf8");
    const slice = raw.subarray(0, count).toString("utf8");
    this.buffer = raw.subarray(count).toString("utf8");
    return slice;
  }

  write(data: string) {
    this.socket.write(data, "utf8");
  }

  close() {
    this.socket.end();
    this.socket.destroy();
  }
}

function openMailSocket(
  host: string,
  port: number,
  secure: boolean,
  timeoutMs = 10_000,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Connection to ${host}:${port} timed out`));
    }, timeoutMs);
    socket.once(secure ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function imapQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Lightweight RFC 3501 IMAP + RFC 5321 SMTP client tailored for Chinese mail providers
 * (QQ / 163 / 126 / Aliyun Exmail / Tencent Exmail), including RFC 2971 IMAP ID support.
 */
export class ChinaMailClient {
  private readonly cfg: ResolvedChinaMailConfig;

  constructor(config: ChinaMailConfig) {
    this.cfg = resolveChinaMailConfig(config);
  }

  async fetchInbox(limit = 20): Promise<Mail[]> {
    const socket = await openMailSocket(this.cfg.imapHost, this.cfg.imapPort, this.cfg.secure);
    const reader = new LineSocket(socket);
    let seq = 0;

    const command = async (cmd: string): Promise<{ lines: string[]; literals: string[] }> => {
      const tag = `A${++seq}`;
      reader.write(`${tag} ${cmd}\r\n`);
      const lines: string[] = [];
      const literals: string[] = [];
      while (true) {
        const line = await reader.readLine();
        const litMatch = /\{(\d+)\}$/.exec(line);
        if (litMatch) {
          const byteLen = Number(litMatch[1]);
          literals.push(await reader.readBytes(byteLen));
          lines.push(line);
          continue;
        }
        if (line.startsWith(`${tag} `)) {
          if (!line.startsWith(`${tag} OK`)) {
            throw new Error(`IMAP error on ${cmd.split(" ")[0]}: ${line}`);
          }
          return { lines, literals };
        }
        lines.push(line);
      }
    };

    try {
      const greeting = await reader.readLine();
      if (!greeting.startsWith("* OK")) throw new Error(`Unexpected IMAP greeting: ${greeting}`);

      await command(`LOGIN ${imapQuote(this.cfg.email)} ${imapQuote(this.cfg.authCode)}`);

      // NetEase 163/126 enforces RFC 2971 IMAP ID before SELECT INBOX.
      if (this.cfg.requiresImapId) {
        await command(
          'ID ("name" "OpenFuse" "version" "0.1.0" "vendor" "OpenFuse Personal Agent")',
        );
      }

      const selected = await command("SELECT INBOX");
      const existsLine = selected.lines.find((l) => /\*\s+\d+\s+EXISTS/i.test(l));
      const total = existsLine ? Number(/\*\s+(\d+)\s+EXISTS/i.exec(existsLine)?.[1] ?? 0) : 0;
      if (total <= 0) return [];

      const start = Math.max(1, total - Math.max(1, Math.min(limit, 50)) + 1);
      const fetched = await command(`FETCH ${start}:${total} (BODY.PEEK[])`);
      await command("LOGOUT").catch(() => undefined);

      const label = `Inbox · ${this.cfg.provider}`;
      return fetched.literals
        .map((raw, idx) => parseRfc5322Mail(raw, `${this.cfg.provider}-${start + idx}`, label))
        .sort((a, b) => b.date.localeCompare(a.date));
    } finally {
      reader.close();
    }
  }

  async sendEmail(rawDraft: EmailDraft): Promise<{ id: string }> {
    const draft = emailDraftSchema.parse(rawDraft);
    const socket = await openMailSocket(this.cfg.smtpHost, this.cfg.smtpPort, this.cfg.secure);
    const reader = new LineSocket(socket);

    const readReply = async (expectedCode: string): Promise<string> => {
      const lines: string[] = [];
      while (true) {
        const line = await reader.readLine();
        lines.push(line);
        if (line.length >= 4 && line[3] === " ") break;
        if (line.length < 4) break;
      }
      const last = lines.at(-1) ?? "";
      if (!last.startsWith(expectedCode)) {
        throw new Error(`SMTP expected ${expectedCode}, got: ${last}`);
      }
      return last;
    };

    try {
      await readReply("220");
      reader.write("EHLO openfuse.local\r\n");
      await readReply("250");

      reader.write("AUTH LOGIN\r\n");
      await readReply("334");
      reader.write(`${Buffer.from(this.cfg.email, "utf8").toString("base64")}\r\n`);
      await readReply("334");
      reader.write(`${Buffer.from(this.cfg.authCode, "utf8").toString("base64")}\r\n`);
      await readReply("235");

      reader.write(`MAIL FROM:<${this.cfg.email}>\r\n`);
      await readReply("250");
      for (const recipient of [...draft.to, ...draft.cc, ...draft.bcc]) {
        reader.write(`RCPT TO:<${recipient}>\r\n`);
        await readReply("250");
      }

      reader.write("DATA\r\n");
      await readReply("354");
      const messageId = `<openfuse-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@openfuse.local>`;
      const encodedSubject = `=?UTF-8?B?${Buffer.from(draft.subject, "utf8").toString("base64")}?=`;
      const payload = [
        `Message-ID: ${messageId}`,
        `From: <${this.cfg.email}>`,
        `To: ${draft.to.join(", ")}`,
        ...(draft.cc.length ? [`Cc: ${draft.cc.join(", ")}`] : []),
        `Subject: ${encodedSubject}`,
        `Date: ${new Date().toUTCString()}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(draft.body, "utf8").toString("base64"),
        ".",
        "",
      ].join("\r\n");
      reader.write(payload);
      await readReply("250");

      reader.write("QUIT\r\n");
      await readReply("221").catch(() => undefined);
      return { id: messageId.replace(/[<>]/g, "") };
    } finally {
      reader.close();
    }
  }
}
