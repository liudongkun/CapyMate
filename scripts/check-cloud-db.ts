import { existsSync } from "node:fs";
import { createPool } from "../apps/server/src/db.ts";
import { createRedisFromUrl } from "../apps/server/src/redis.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

async function checkPostgres() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.log("PG: SKIPPED (DATABASE_URL not set)");
    return;
  }
  const t0 = Date.now();
  const pool = createPool(url);
  try {
    const versionRes = await pool.query<{ version: string }>("SELECT version()");
    const extRes = await pool.query<{ name: string; installed_version: string | null }>(
      "SELECT name, installed_version FROM pg_available_extensions WHERE name = 'vector'",
    );
    await pool.query(
      "CREATE TABLE IF NOT EXISTS records(owner text NOT NULL,kind text NOT NULL,id text NOT NULL,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner,kind,id))",
    );
    const countRes = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM records",
    );
    console.log("PG: OK", {
      latencyMs: Date.now() - t0,
      version: versionRes.rows[0]?.version.split(" ").slice(0, 2).join(" "),
      pgvectorAvailable: extRes.rows.length > 0,
      pgvectorInstalled: Boolean(extRes.rows[0]?.installed_version),
      recordsCount: Number(countRes.rows[0]?.count ?? 0),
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
  const t0 = Date.now();
  const redis = createRedisFromUrl(url);
  if (!redis) return;
  try {
    const pong = await redis.ping();
    const probeKey = `capymate:healthcheck:${Date.now()}`;
    const locked = await redis.setIfAbsent(probeKey, "ok", 30);
    const val = await redis.get(probeKey);
    await redis.del(probeKey);
    console.log("REDIS: OK", {
      latencyMs: Date.now() - t0,
      ping: pong,
      lockOk: locked,
      roundTripOk: val === "ok",
    });
  } finally {
    await redis.close();
  }
}

await checkPostgres();
await checkRedis();
