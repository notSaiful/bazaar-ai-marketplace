import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { myShops, type Shop } from "@/modules/seller-catalogue/pg";
import type { UserClaims } from "@/lib/db-user";
import type pg from "pg";

export const SHOP_COOKIE = "bz_shop";
export interface ShopCtx { pool: pg.Pool; claims: UserClaims; shops: Shop[]; shop: Shop; canEdit: boolean }

/** The signed-in seller's workspace: their shops, and the one they are working in (a cookie, always re-checked against membership). */
export async function getShopCtx(next: string): Promise<ShopCtx> {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(next)}`);
  const shops = await myShops(pool, a.claims);
  if (!shops.length) redirect("/seller/onboarding");
  const want = (await cookies()).get(SHOP_COOKIE)?.value;
  const shop = shops.find((s) => s.id === want) ?? shops[0];
  return { pool, claims: a.claims, shops, shop, canEdit: shop.role === "owner" || shop.role === "manager" };
}
