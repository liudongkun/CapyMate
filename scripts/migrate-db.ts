import { existsSync } from "node:fs";
import { createPool } from "../apps/server/src/db.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

async function migrate() {
  const directUrl = process.env.DIRECT_URL?.trim();
  const runtimeUrl = process.env.DATABASE_URL?.trim();
  const url = directUrl || runtimeUrl;
  const source = directUrl ? "DIRECT_URL" : "DATABASE_URL";

  if (!url) {
    console.error("Migration skipped: neither DIRECT_URL nor DATABASE_URL is set.");
    process.exitCode = 1;
    return;
  }

  const t0 = Date.now();
  const pool = createPool(url);
  try {
    await pool.query("SELECT 1");
    await pool.query("CREATE EXTENSION IF NOT EXISTS vector;");
    await pool.query(
      "CREATE TABLE IF NOT EXISTS records(owner text NOT NULL,kind text NOT NULL,id text NOT NULL,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner,kind,id))",
    );
    const extRes = await pool.query<{ installed_version: string | null }>(
      "SELECT installed_version FROM pg_available_extensions WHERE name = 'vector'",
    );
    const countRes = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM records",
    );
    console.log("MIGRATE: OK", {
      source,
      latencyMs: Date.now() - t0,
      pgvectorVersion: extRes.rows[0]?.installed_version ?? null,
      recordsCount: Number(countRes.rows[0]?.count ?? 0),
    });
  } finally {
    await pool.end();
  }
}

await migrate();
