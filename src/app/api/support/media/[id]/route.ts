import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A support photo. Row security lets only the customer, the shop on an order ticket and administrators read it; anyone else gets the same 404 as a missing file. */
export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool || !UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const r = await withUser(pool, a.claims, (c) => c.query("select mime, data from ticket_media where id = $1::uuid", [id]));
  const row = r.rows[0] as { mime: string; data: Buffer } | undefined;
  if (!row) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(row.data), { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
