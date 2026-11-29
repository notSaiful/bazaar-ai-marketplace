import { NextResponse } from "next/server";
import { getSql } from "@/lib/pg";
import { postgresCommerce } from "@/lib/commerce/postgres";
import { razorpayConfigured } from "@/lib/razorpay";
import { redirectTo, visitorFrom } from "@/modules/growth/visitor";

export const dynamic = "force-dynamic";

/** Test-mode gateway for funnel orders. Disabled when real Razorpay keys are configured (the real flow is not wired to this path yet). */
export async function POST(req: Request) {
  const sql = getSql();
  const f = await req.formData();
  const slug = String(f.get("slug") ?? ""), group = String(f.get("group") ?? "");
  if (!sql || !/^[0-9a-f-]{36}$/.test(group)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  if (razorpayConfigured()) return NextResponse.json({ error: "The test gateway is disabled while Razorpay keys are configured" }, { status: 403 });
  const v = visitorFrom(req.headers.get("cookie"));
  const row = (await sql.query<{ status: string; visitor: string | null }>("select status, attribution->>'visitor' as visitor from order_groups where id = $1::uuid", [group]))[0];
  if (!row || row.visitor !== v.id) return NextResponse.json({ error: "not your order" }, { status: 403 }); // only the visitor who started this checkout can pay it
  if (row.status === "pending_payment") {
    const r = await postgresCommerce(sql).capturePayment(group, `pay_test_${group}`); // deterministic id: a double click is idempotent
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 409 });
  }
  return redirectTo(req, `/c/${encodeURIComponent(slug)}/thanks/${group}`);
}
