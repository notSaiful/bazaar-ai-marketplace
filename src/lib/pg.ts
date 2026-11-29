/** Server-only PostgreSQL access for modules that run on Postgres (Growth Studio today). Null when DATABASE_URL is not set. */
import pg from "pg";
import type { Sql } from "./commerce/postgres";

const G = globalThis as unknown as { __bzPool?: pg.Pool };
export const databaseConfigured = () => !!process.env.DATABASE_URL;

export function getPool(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!G.__bzPool) {
    G.__bzPool = new pg.Pool({ connectionString: url, max: 10 });
    // An idle connection dropped by the database (restart, failover) is logged and replaced on next use; it must never crash the server.
    G.__bzPool.on("error", (e) => console.error("[pg] idle connection error:", e.message));
  }
  return G.__bzPool;
}

export function getSql(): Sql | null {
  const pool = getPool();
  if (!pool) return null;
  return { query: async <T,>(text: string, params?: unknown[]) => (await pool.query(text, params as unknown[])).rows as T[] };
}
