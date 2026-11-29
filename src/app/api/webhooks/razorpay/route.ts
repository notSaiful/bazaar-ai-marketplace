import { NextResponse } from "next/server";
import { handleRazorpayWebhook } from "@/lib/webhook";
import { beginMutation, persistState } from "@/lib/persist";
import { authMode } from "@/lib/auth/config";
import { getSql } from "@/lib/pg";
import { pgWebhook } from "@/modules/payments/pg";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (authMode() === "supabase") {
    const sql = getSql();
    if (!sql) return NextResponse.json({ error: "database not configured" }, { status: 503 });
    const r = await pgWebhook(sql, await req.text(), req.headers.get("x-razorpay-signature"));
    return NextResponse.json(r.body, { status: r.status });
  }
  await beginMutation();
  const body = await req.text();
  const r = handleRazorpayWebhook(body, req.headers.get("x-razorpay-signature"));
  await persistState();
  return NextResponse.json(r.body, { status: r.status });
}
