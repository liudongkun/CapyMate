import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { Hono } from "hono";
import { createPool } from "../apps/server/src/db.ts";
import { AppError } from "../apps/server/src/errors.ts";
import { rateLimit } from "../apps/server/src/rate-limit.ts";
import { parseRespFrames, RedisClient } from "../apps/server/src/redis.ts";

function createTestApp(redis: RedisClient, maxRequests: number) {
  const app = new Hono();
  app.onError((err, c) =>
    c.json({ error: err.message }, err instanceof AppError ? err.status : 500),
  );
  app.use("*", rateLimit(true, { redis, maxRequests, windowMs: 60_000 }));
  app.get("/ping", (c) => c.json({ ok: true }));
  return app;
}

/** Tiny in-process RESP2 server speaking AUTH/PING/GET/SET/DEL/INCR/PEXPIRE/PUBLISH/SUBSCRIBE. */
async function startMockRedis() {
  const kv = new Map<string, string>();
  const subscribers = new Map<string, Set<net.Socket>>();
  const write = (sock: net.Socket, raw: string) => {
    if (!sock.destroyed) sock.write(raw);
  };
  const bulk = (s: string) => `$${Buffer.byteLength(s, "utf8")}\r\n${s}\r\n`;

  const server = net.createServer((sock) => {
    sock.on("error", () => undefined);
    let buf: Buffer = Buffer.alloc(0);
    sock.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, rest } = parseRespFrames(buf);
      buf = Buffer.from(rest);
      for (const frame of frames) {
        if (!Array.isArray(frame)) continue;
        const cmd = String(frame[0]).toUpperCase();
        if (cmd === "AUTH") {
          write(sock, "+OK\r\n");
        } else if (cmd === "PING") {
          write(sock, "+PONG\r\n");
        } else if (cmd === "GET") {
          const v = kv.get(String(frame[1]));
          write(sock, v === undefined ? "$-1\r\n" : bulk(v));
        } else if (cmd === "SET") {
          const key = String(frame[1]);
          const val = String(frame[2]);
          const opts = frame.slice(3).map((x) => String(x).toUpperCase());
          if (opts.includes("NX") && kv.has(key)) {
            write(sock, "$-1\r\n");
          } else {
            kv.set(key, val);
            write(sock, "+OK\r\n");
          }
        } else if (cmd === "DEL") {
          const existed = kv.delete(String(frame[1]));
          write(sock, `:${existed ? 1 : 0}\r\n`);
        } else if (cmd === "INCR") {
          const key = String(frame[1]);
          const next = Number(kv.get(key) ?? "0") + 1;
          kv.set(key, String(next));
          write(sock, `:${next}\r\n`);
        } else if (cmd === "PEXPIRE") {
          write(sock, ":1\r\n");
        } else if (cmd === "EVAL") {
          const script = String(frame[1]);
          const key = String(frame[3]);
          const arg1 = String(frame[4] ?? "");
          if (script.includes("INCR")) {
            const next = Number(kv.get(key) ?? "0") + 1;
            kv.set(key, String(next));
            write(sock, `:${next}\r\n`);
          } else if (script.includes("DEL")) {
            if (kv.get(key) === arg1) {
              kv.delete(key);
              write(sock, ":1\r\n");
            } else {
              write(sock, ":0\r\n");
            }
          } else {
            write(sock, "-ERR unsupported script\r\n");
          }
        } else if (cmd === "SUBSCRIBE") {
          const ch = String(frame[1]);
          let set = subscribers.get(ch);
          if (!set) {
            set = new Set();
            subscribers.set(ch, set);
          }
          set.add(sock);
          write(sock, `*3\r\n${bulk("subscribe")}${bulk(ch)}:1\r\n`);
        } else if (cmd === "UNSUBSCRIBE") {
          const ch = String(frame[1]);
          subscribers.get(ch)?.delete(sock);
          write(sock, `*3\r\n${bulk("unsubscribe")}${bulk(ch)}:0\r\n`);
        } else if (cmd === "PUBLISH") {
          const ch = String(frame[1]);
          const msg = String(frame[2]);
          const targets = subscribers.get(ch) ?? new Set();
          for (const sub of targets) {
            write(sub, `*3\r\n${bulk("message")}${bulk(ch)}${bulk(msg)}`);
          }
          write(sock, `:${targets.size}\r\n`);
        } else {
          write(sock, "-ERR unsupported\r\n");
        }
      }
    });
    sock.on("close", () => {
      for (const set of subscribers.values()) set.delete(sock);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as net.AddressInfo;
  return {
    url: `redis://default:testpw@127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("RedisClient handles AUTH, distributed locks, rate-limit windows, and Pub/Sub", async () => {
  const mock = await startMockRedis();
  const a = new RedisClient({ url: mock.url });
  const b = new RedisClient({ url: mock.url });
  try {
    assert.equal(await a.ping(), "PONG");
    assert.equal(await a.setIfAbsent("lock:1", "run-a", 60), true);
    assert.equal(await b.setIfAbsent("lock:1", "run-b", 60), false);
    assert.equal(await a.get("lock:1"), "run-a");
    assert.equal(await b.releaseLock("lock:1", "run-b"), 0);
    assert.equal(await a.get("lock:1"), "run-a");
    assert.equal(await a.releaseLock("lock:1", "run-a"), 1);
    assert.equal(await b.setIfAbsent("lock:1", "run-b", 60), true);

    const app = createTestApp(a, 2);
    const headers = { "x-forwarded-for": "203.0.113.9" };
    assert.equal((await app.request("/ping", { headers })).status, 200);
    assert.equal((await app.request("/ping", { headers })).status, 200);
    assert.equal((await app.request("/ping", { headers })).status, 429);

    let received = "";
    const unsub = await a.subscribe("capymate:stop", (msg) => {
      received = msg;
    });
    const delivered = await b.publish("capymate:stop", '{"key":"owner:t1"}');
    assert.equal(delivered, 1);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(received, '{"key":"owner:t1"}');
    unsub();
  } finally {
    await a.close();
    await b.close();
    await mock.close();
  }
});

test("rateLimit gracefully falls back to in-memory limiter if Redis is unavailable", async () => {
  const broken = new RedisClient({
    url: "redis://127.0.0.1:1",
    connectTimeoutMs: 150,
    commandTimeoutMs: 150,
  });
  try {
    const app = createTestApp(broken, 1);
    const headers = { "x-forwarded-for": "203.0.113.10" };
    assert.equal((await app.request("/ping", { headers })).status, 200);
    assert.equal((await app.request("/ping", { headers })).status, 429);
  } finally {
    await broken.close();
  }
});

test("createPool enables strict SSL for Neon URLs and keeps local URLs clean", async () => {
  const neon = createPool(
    "postgres://u:p@ep-cool-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  );
  const local = createPool("postgres://u:p@127.0.0.1:5432/capymate");
  try {
    assert.deepEqual((neon.options as { ssl?: unknown }).ssl, { rejectUnauthorized: true });
    assert.equal((local.options as { ssl?: unknown }).ssl, undefined);
  } finally {
    await neon.end();
    await local.end();
  }
});
