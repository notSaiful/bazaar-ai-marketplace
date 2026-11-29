import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sameOrigin } from "@/lib/same-origin";
import { toggle } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";
/** Like or save a published reel (signed-in shoppers). The database makes it idempotent per user. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) return NextResponse.json({ error: "Sign in to like or save reels.", signIn: true }, { status: 401 });
  const body = await req.json().catch(() => ({})) as { kind?: string };
  if (body.kind !== "like" && body.kind !== "save") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const r = await toggle(pool, a.claims, (await ctx.params).id, body.kind);
  return r.ok ? NextResponse.json({ on: r.value }) : NextResponse.json({ error: r.error }, { status: 422 });
}
