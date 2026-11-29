import { NextResponse } from "next/server";
import { z } from "zod";
import { getSql } from "@/lib/pg";
import { recordEvent } from "@/modules/growth/repo";
import { visitorFrom, withVisitor } from "@/modules/growth/visitor";

export const dynamic = "force-dynamic";
// Browsers may only report these two. add_to_cart / checkout_start are recorded by the server during checkout; purchase by the database.
const Body = z.object({ funnelId: z.string().uuid(), event: z.enum(["visit", "product_view"]), productId: z.string().uuid().optional(), utm: z.record(z.string(), z.string()).optional() });

export async function POST(req: Request) {
  const sql = getSql();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!sql || !p.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const v = visitorFrom(req.headers.get("cookie"));
  const { funnelId, event, productId, utm } = p.data;
  if (event === "visit") {
    const recent = await sql.query("select 1 from funnel_events where funnel_id = $1::uuid and visitor = $2 and event = 'visit' and at > now() - interval '30 minutes' limit 1", [funnelId, v.id]);
    if (recent.length) return withVisitor(NextResponse.json({ ok: true, deduped: true }), v);
  }
  try { await recordEvent(sql, funnelId, v.id, event, productId ?? null, utm ?? {}); } catch { return NextResponse.json({ error: "unknown page" }, { status: 404 }); }
  return withVisitor(NextResponse.json({ ok: true }), v);
}
