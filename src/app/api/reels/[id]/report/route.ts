import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sameOrigin } from "@/lib/same-origin";
import { report } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";
/** Report a published reel to the moderators (signed-in shoppers, one report each). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) return NextResponse.json({ error: "Sign in to report a reel.", signIn: true }, { status: 401 });
  const body = await req.json().catch(() => ({})) as { reason?: string };
  const r = await report(pool, a.claims, (await ctx.params).id, String(body.reason ?? "").slice(0, 500));
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 422 });
}
