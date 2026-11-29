/**
 * Who is acting in Growth Studio. TEMPORARY DEMO IDENTITY: the demo role cookie names a memory-store shop, which is mapped to its
 * Postgres vendor by slug. Real Supabase Auth replaces this; every repository call still takes the vendor id explicitly and checks ownership.
 */
import { getSession } from "@/lib/session";
import { getSeller } from "@/lib/store";
import { getSql } from "@/lib/pg";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import type { Sql } from "@/lib/commerce/postgres";

export type GrowthContext =
  | { status: "no_db" } | { status: "not_seller" } | { status: "no_vendor" }
  | { status: "ok"; sql: Sql; vendorId: string; shopName: string };

export async function growthContext(): Promise<GrowthContext> {
  const sql = getSql();
  if (!sql) return { status: "no_db" };
  if (authMode() === "supabase") {
    // Real identity: the shop comes from the signed-in user's membership; nothing is taken from a cookie.
    const a = await getAuth();
    if (!a.user || !a.user.vendorIds.length) return { status: "not_seller" };
    const v = (await sql.query<{ id: string; name: string }>("select id, name from vendors where id = any($1::uuid[]) and status = 'active' order by created_at limit 1", [a.user.vendorIds]))[0];
    return v ? { status: "ok", sql, vendorId: v.id, shopName: v.name } : { status: "no_vendor" };
  }
  const s = await getSession();
  if (s.role !== "seller") return { status: "not_seller" };
  const seller = getSeller(s.sellerId);
  if (!seller) return { status: "no_vendor" };
  const row = (await sql.query<{ id: string }>("select id from vendors where slug = $1 and status = 'active'", [seller.slug]))[0];
  return row ? { status: "ok", sql, vendorId: row.id, shopName: seller.name } : { status: "no_vendor" };
}
