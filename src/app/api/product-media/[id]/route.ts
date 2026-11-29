import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { fetchMedia } from "@/modules/seller-catalogue/pg";

export const dynamic = "force-dynamic";
/** Product pictures. Photos of live products are public and cacheable; drafts are visible to the shop's team and admins only. */
export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params; const pool = getPool();
  if (!pool) return new NextResponse("Not found", { status: 404 });
  const a = await getAuth();
  const m = await fetchMedia(pool, a.claims, id);
  if (!m) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(m.bytes), { headers: {
    "Content-Type": m.content_type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Content-Disposition": "inline",
    "Cache-Control": m.is_public ? "public, max-age=31536000, immutable" : "private, no-store" } });
}
