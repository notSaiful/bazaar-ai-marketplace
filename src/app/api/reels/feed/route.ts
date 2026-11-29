import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { feed } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";

/** Next page of the Reels feed (newest first). Same visibility rules as the page: only published reels with a live tagged product. */
export async function GET(req: Request) {
  const pool = getPool(); if (!pool) return NextResponse.json({ items: [] });
  const u = new URL(req.url); const a = await getAuth();
  const before = u.searchParams.get("before") ?? undefined;
  if (before && Number.isNaN(Date.parse(before))) return NextResponse.json({ error: "Bad cursor" }, { status: 400 });
  const items = await feed(pool, a.claims, { before, limit: Number(u.searchParams.get("limit")) || 8, product: u.searchParams.get("product") ?? undefined, vendor: u.searchParams.get("shop") ?? undefined, category: u.searchParams.get("category") ?? undefined });
  return NextResponse.json({ items });
}
