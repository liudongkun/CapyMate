import { existsSync } from "node:fs";
import { createPool } from "../apps/server/src/db.ts";
import { createRedisFromUrl } from "../apps/server/src/redis.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

async function checkPostgres(label: "DATABASE_URL" | "DIRECT_URL", url?: string) {
  const trimmed = url?.trim();
  if (!trimmed) {
    console.log(`PG (${label}): SKIPPED (${label} not set)`);
    return;
  }
  const pool = createPool(trimmed);
  try {
    const tPing = Date.now();
    const pingRes = await pool.query<{ ok: number }>("SELECT 1 AS ok");
    const select1LatencyMs = Date.now() - tPing;

    const versionRes = await pool.query<{ version: string }>("SELECT version()");
    const extRes = await pool.query<{ name: string; installed_version: string | null }>(
      "SELECT name, installed_version FROM pg_available_extensions WHERE name = 'vector'",
    );
    const tableRes = await pool.query<{ exists: string | null }>(
      "SELECT to_regclass('public.records')::text AS exists",
    );
    let recordsCount: number | null = null;
    if (tableRes.rows[0]?.exists) {
      const countRes = await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM records",
      );
      recordsCount = Number(countRes.rows[0]?.count ?? 0);
    }

    console.log(`PG (${label}): OK`, {
      select1: pingRes.rows[0]?.ok === 1,
      select1LatencyMs,
      version: versionRes.rows[0]?.version.split(" ").slice(0, 2).join(" "),
      pgvectorAvailable: extRes.rows.length > 0,
      pgvectorVersion: extRes.rows[0]?.installed_version ?? null,
      recordsTableExists: Boolean(tableRes.rows[0]?.exists),
      recordsCount,
    });
  } finally {
    await pool.end();
  }
}

async function checkRedis() {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    console.log("REDIS: SKIPPED (REDIS_URL not set)");
    return;
  }
  const redis = createRedisFromUrl(url);
  if (!redis) return;
  try {
    const tPing = Date.now();
    const pong = await redis.ping();
    const pingLatencyMs = Date.now() - tPing;

    const probeKey = `capymate:healthcheck:${Date.now()}`;
    const locked = await redis.setIfAbsent(probeKey, "tok-1", 30);
    const val = await redis.get(probeKey);
    const wrongRelease = await redis.releaseLock(probeKey, "wrong-tok");
    const rightRelease = await redis.releaseLock(probeKey, "tok-1");

    const rlKey = `capymate:healthcheck:rl:${Date.now()}`;
    const rlCount1 = await redis.incrWithWindow(rlKey, 30_000);
    const rlCount2 = await redis.incrWithWindow(rlKey, 30_000);
    await redis.del(rlKey);

    console.log("REDIS: OK", {
      tls: url.startsWith("rediss://"),
      ping: pong,
      pingLatencyMs,
      lockOk: locked,
      roundTripOk: val === "tok-1",
      casReleaseOk: wrongRelease === 0 && rightRelease === 1,
      luaRateLimitOk: rlCount1 === 1 && rlCount2 === 2,
    });
  } finally {
    await redis.close();
  }
}

await checkPostgres("DATABASE_URL", process.env.DATABASE_URL);
await checkPostgres("DIRECT_URL", process.env.DIRECT_URL);
await checkRedis();
