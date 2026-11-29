/**
 * Runs database work AS the signed-in user: the connection is switched to the `authenticated` (or `anon`) role and the verified JWT claims
 * are set for this transaction only, so PostgreSQL row-level security applies to the query exactly as it would through the Supabase API.
 * Settings are transaction-local, so a pooled connection can never carry one user's identity into another request.
 */
import type pg from "pg";

export interface UserClaims { sub: string; role?: string; app_metadata?: { role?: string; [k: string]: unknown }; [k: string]: unknown }

export async function withUser<T>(pool: pg.Pool, claims: UserClaims | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : ""]);
    await c.query(`set local role ${claims ? "authenticated" : "anon"}`);
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}
