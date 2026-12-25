import net from "node:net";
import tls from "node:tls";

/**
 * Minimal zero-dependency RESP2 client over `node:net` / `node:tls`.
 * Works with standard `redis://` (local/Aliyun/Tencent) and `rediss://` TLS (Upstash).
 * Designed for low-command-count event-driven usage (locks, rate limits, Pub/Sub stop).
 */
export interface RedisConfig {
  url: string;
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
}

type RespValue = string | number | null | RespValue[] | Error;

function encodeCommand(args: readonly (string | number)[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    const bytes = Buffer.byteLength(str, "utf8");
    out += `$${bytes}\r\n${str}\r\n`;
  }
  return out;
}

/** Incrementally parse complete RESP2 frames from a rolling buffer. */
export function parseRespFrames(buf: Buffer): { frames: RespValue[]; rest: Buffer } {
  const frames: RespValue[] = [];
  let offset = 0;

  function readLine(start: number): { line: string; next: number } | null {
    const idx = buf.indexOf("\r\n", start);
    if (idx === -1) return null;
    return { line: buf.toString("utf8", start, idx), next: idx + 2 };
  }

  function parseAt(pos: number): { value: RespValue; next: number } | null {
    if (pos >= buf.length) return null;
    const prefix = String.fromCharCode(buf[pos]);
    const head = readLine(pos + 1);
    if (!head) return null;
    if (prefix === "+") return { value: head.line, next: head.next };
    if (prefix === "-") return { value: new Error(head.line), next: head.next };
    if (prefix === ":") return { value: Number(head.line), next: head.next };
    if (prefix === "$") {
      const len = Number(head.line);
      if (len === -1) return { value: null, next: head.next };
      if (!Number.isInteger(len) || len < 0) {
        return { value: new Error(`Invalid RESP bulk length: ${head.line}`), next: head.next };
      }
      if (head.next + len + 2 > buf.length) return null;
      return {
        value: buf.toString("utf8", head.next, head.next + len),
        next: head.next + len + 2,
      };
    }
    if (prefix === "*") {
      const count = Number(head.line);
      if (count === -1) return { value: null, next: head.next };
      if (!Number.isInteger(count) || count < 0) {
        return { value: new Error(`Invalid RESP array length: ${head.line}`), next: head.next };
      }
      const items: RespValue[] = [];
      let cur = head.next;
      for (let i = 0; i < count; i++) {
        const parsed = parseAt(cur);
        if (!parsed) return null;
        items.push(parsed.value);
        cur = parsed.next;
      }
      return { value: items, next: cur };
    }
    return { value: new Error(`Unsupported RESP prefix: ${prefix}`), next: head.next };
  }

  while (offset < buf.length) {
    const parsed = parseAt(offset);
    if (!parsed) break;
    frames.push(parsed.value);
    offset = parsed.next;
  }
  return { frames, rest: buf.subarray(offset) };
}

function parseRedisUrl(raw: string) {
  const parsed = new URL(raw);
  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error(
      `Unsupported REDIS_URL protocol "${parsed.protocol}". Use redis:// or rediss://.`,
    );
  }
  return {
    tls: parsed.protocol === "rediss:",
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    username: parsed.username ? decodeURIComponent(parsed.username) : "",
    password: parsed.password ? decodeURIComponent(parsed.password) : "",
    db: parsed.pathname && parsed.pathname !== "/" ? Number(parsed.pathname.slice(1)) : 0,
  };
}

function openSocket(
  target: ReturnType<typeof parseRedisUrl>,
  connectTimeoutMs: number,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = target.tls
      ? tls.connect({
          host: target.host,
          port: target.port,
          servername: target.host,
        })
      : net.connect({ host: target.host, port: target.port });
    const timer = setTimeout(() => {
      sock.destroy(new Error(`Redis connect timeout after ${connectTimeoutMs}ms`));
    }, connectTimeoutMs);
    const onError = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
    sock.once("error", onError);
    sock.once(target.tls ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      sock.off("error", onError);
      sock.setKeepAlive(true, 30_000);
      resolve(sock);
    });
  });
}

class RespConnection {
  private buffer: Buffer = Buffer.alloc(0);
  private pending: Array<{
    resolve: (v: RespValue) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private closed = false;

  constructor(
    private readonly socket: net.Socket,
    private readonly commandTimeoutMs: number,
    private readonly onMessage?: (channel: string, payload: string) => void,
  ) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      const { frames, rest } = parseRespFrames(this.buffer);
      this.buffer = Buffer.from(rest);
      for (const frame of frames) {
        if (
          Array.isArray(frame) &&
          frame.length === 3 &&
          frame[0] === "message" &&
          typeof frame[1] === "string" &&
          typeof frame[2] === "string" &&
          this.onMessage
        ) {
          this.onMessage(frame[1], frame[2]);
          continue;
        }
        const waiter = this.pending.shift();
        if (!waiter) continue;
        clearTimeout(waiter.timer);
        if (frame instanceof Error) waiter.reject(frame);
        else waiter.resolve(frame);
      }
    });
    socket.on("error", (err) => this.failAll(err));
    socket.on("close", () => this.failAll(new Error("Redis connection closed")));
  }

  get isOpen() {
    return !this.closed && !this.socket.destroyed;
  }

  private failAll(err: Error) {
    if (this.closed) return;
    this.closed = true;
    while (this.pending.length) {
      const waiter = this.pending.shift();
      if (!waiter) break;
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  send(...args: (string | number)[]): Promise<RespValue> {
    if (!this.isOpen) return Promise.reject(new Error("Redis connection is closed"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.pending.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.pending.splice(idx, 1);
        reject(new Error(`Redis command timeout (${String(args[0])})`));
      }, this.commandTimeoutMs);
      this.pending.push({ resolve, reject, timer });
      this.socket.write(encodeCommand(args));
    });
  }

  close() {
    this.failAll(new Error("Redis client closed"));
    this.socket.destroy();
  }
}

export class RedisClient {
  private readonly target: ReturnType<typeof parseRedisUrl>;
  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private cmdConn: RespConnection | null = null;
  private cmdConnecting: Promise<RespConnection> | null = null;
  private subConn: RespConnection | null = null;
  private handlers = new Map<string, Set<(message: string) => void>>();

  constructor(config: RedisConfig) {
    this.target = parseRedisUrl(config.url);
    this.connectTimeoutMs = config.connectTimeoutMs ?? 10_000;
    this.commandTimeoutMs = config.commandTimeoutMs ?? 5_000;
  }

  private async authenticate(conn: RespConnection) {
    if (this.target.password) {
      if (this.target.username) {
        await conn.send("AUTH", this.target.username, this.target.password);
      } else {
        await conn.send("AUTH", this.target.password);
      }
    }
    if (this.target.db > 0) {
      await conn.send("SELECT", this.target.db);
    }
  }

  private async ensureCmdConn(): Promise<RespConnection> {
    if (this.cmdConn?.isOpen) return this.cmdConn;
    if (this.cmdConnecting) return this.cmdConnecting;
    this.cmdConnecting = (async () => {
      const sock = await openSocket(this.target, this.connectTimeoutMs);
      const conn = new RespConnection(sock, this.commandTimeoutMs);
      try {
        await this.authenticate(conn);
      } catch (err) {
        conn.close();
        throw err;
      }
      this.cmdConn = conn;
      return conn;
    })();
    try {
      return await this.cmdConnecting;
    } finally {
      this.cmdConnecting = null;
    }
  }

  async command(...args: (string | number)[]): Promise<RespValue> {
    const conn = await this.ensureCmdConn();
    return conn.send(...args);
  }

  async ping(): Promise<string> {
    return String(await this.command("PING"));
  }

  async get(key: string): Promise<string | null> {
    const value = await this.command("GET", key);
    return typeof value === "string" ? value : null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<"OK"> {
    if (ttlSeconds !== undefined) {
      return String(await this.command("SET", key, value, "EX", ttlSeconds)) as "OK";
    }
    return String(await this.command("SET", key, value)) as "OK";
  }

  /** Acquire a distributed lock only if absent; returns true if acquired. */
  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const res = await this.command("SET", key, value, "EX", ttlSeconds, "NX");
    return res === "OK";
  }

  async del(key: string): Promise<number> {
    return Number(await this.command("DEL", key));
  }

  /** Release a distributed lock only if the caller still owns the token (Lua CAS). */
  async releaseLock(key: string, token: string): Promise<number> {
    const script =
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
    return Number(await this.command("EVAL", script, 1, key, token));
  }

  /** Atomic fixed-window counter increment in 1 Redis command (saves Upstash quota & prevents stuck keys). */
  async incrWithWindow(key: string, windowMs: number): Promise<number> {
    const script =
      "local c = redis.call('INCR', KEYS[1]); if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end; return c";
    return Number(await this.command("EVAL", script, 1, key, windowMs));
  }

  async publish(channel: string, message: string): Promise<number> {
    return Number(await this.command("PUBLISH", channel, message));
  }

  /** Subscribe lazily on a dedicated socket so regular commands stay unblocked. */
  async subscribe(channel: string, handler: (message: string) => void): Promise<() => void> {
    let set = this.handlers.get(channel);
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(handler);
    if (!this.subConn?.isOpen) {
      const sock = await openSocket(this.target, this.connectTimeoutMs);
      const conn = new RespConnection(sock, this.commandTimeoutMs, (ch, payload) => {
        const listeners = this.handlers.get(ch);
        if (!listeners) return;
        for (const fn of listeners) fn(payload);
      });
      try {
        await this.authenticate(conn);
      } catch (err) {
        conn.close();
        throw err;
      }
      this.subConn = conn;
    }
    await this.subConn.send("SUBSCRIBE", channel);
    return () => {
      const current = this.handlers.get(channel);
      current?.delete(handler);
      if (current && current.size === 0) {
        this.handlers.delete(channel);
        void this.subConn?.send("UNSUBSCRIBE", channel).catch(() => undefined);
      }
    };
  }

  async close(): Promise<void> {
    this.cmdConn?.close();
    this.subConn?.close();
    this.cmdConn = null;
    this.subConn = null;
  }
}

export function createRedisFromUrl(url?: string): RedisClient | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  return new RedisClient({ url: trimmed });
}
