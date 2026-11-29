/**
 * Who is acting in Growth Studio. TEMPORARY DEMO IDENTITY: the demo role cookie names a memory-store shop, which is mapped to its
 * Postgres vendor by slug. Real Supabase Auth replaces this; every repository call still takes the vendor id explicitly and checks ownership.
 */
import { getSession } from "@/lib/session";
import { getSeller } from "@/lib/store";
import { getSql } from "@/lib/pg";
import type { Sql } from "@/lib/commerce/postgres";

export type GrowthContext =
  | { status: "no_db" } | { status: "not_seller" } | { status: "no_vendor" }
  | { status: "ok"; sql: Sql; vendorId: string; shopName: string };

export async function growthContext(): Promise<GrowthContext> {
  const sql = getSql();
  if (!sql) return { status: "no_db" };
  const s = await getSession();
  if (s.role !== "seller") return { status: "not_seller" };
  const seller = getSeller(s.sellerId);
  if (!seller) return { status: "no_vendor" };
  const row = (await sql.query<{ id: string }>("select id from vendors where slug = $1 and status = 'active'", [seller.slug]))[0];
  return row ? { status: "ok", sql, vendorId: row.id, shopName: seller.name } : { status: "no_vendor" };
}
