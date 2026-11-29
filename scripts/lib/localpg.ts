/**
 * A real, multi-connection PostgreSQL 17 for development and tests (embedded-postgres, no Docker, no global install).
 * Same Supabase compatibility shim and migrations as the PGlite runner; pgvector statements stripped (not in this build).
 */
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SUPABASE_SHIM, stripVector } from "../db-test";
import type { Sql } from "../../src/lib/commerce/postgres";

const migrationsDir = new URL("../../supabase/migrations/", import.meta.url).pathname;

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer(); s.unref(); s.on("error", reject);
  s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); });
});

export interface LocalPg {
  url: string;
  pool: pg.Pool;
  sql: Sql;
  /** A dedicated connection (for tests that need genuinely separate sessions). */
  connect(): Promise<pg.PoolClient>;
  stop(): Promise<void>;
}

/** Applies supabase/migrations in order (pgvector statements stripped). */
export async function applyMigrations(pool: pg.Pool) {
  for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith(".sql")).sort()) {
    try { await pool.query(stripVector(f, readFileSync(join(migrationsDir, f), "utf8"))); }
    catch (e) { throw new Error(`migration ${f} failed: ${(e as Error).message}`); }
  }
}

export async function startLocalPostgres(opts: { dir?: string; port?: number; persistent?: boolean; maxConnections?: number; skipMigrations?: boolean } = {}): Promise<LocalPg> {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), "bazaar-pg-"));
  const port = opts.port ?? (await freePort());
  const server = new EmbeddedPostgres({ databaseDir: join(dir, "data"), user: "postgres", password: "postgres", port, persistent: opts.persistent ?? false, onLog: () => {}, onError: () => {} });
  const existing = existsSync(join(dir, "data", "PG_VERSION"));
  if (!existing) await server.initialise();
  await server.start();
  if (!existing) await server.createDatabase("bazaar");
  const url = `postgres://postgres:postgres@localhost:${port}/bazaar`;
  const pool = new pg.Pool({ connectionString: url, max: opts.maxConnections ?? 30 });
  pool.on("error", () => {}); // an idle connection ending while the server shuts down must not crash the process
  if (!opts.skipMigrations && !existing) await pool.query(SUPABASE_SHIM);
  if (!opts.skipMigrations && !existing) for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith(".sql")).sort()) {
    try { await pool.query(stripVector(f, readFileSync(join(migrationsDir, f), "utf8"))); }
    catch (e) { await server.stop(); throw new Error(`migration ${f} failed: ${(e as Error).message}`); }
  }
  return {
    url, pool,
    sql: { query: async <T,>(text: string, params?: unknown[]) => (await pool.query(text, params as unknown[])).rows as T[] },
    connect: () => pool.connect(),
    async stop() { await pool.end().catch(() => {}); await server.stop().catch(() => {}); if (!opts.persistent) rmSync(dir, { recursive: true, force: true }); },
  };
}
