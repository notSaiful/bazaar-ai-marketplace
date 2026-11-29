import { NextResponse } from "next/server";
import { confirmCheckoutPayment } from "@/lib/webhook";
import { beginMutation, persistState } from "@/lib/persist";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getSql } from "@/lib/pg";
import { pgConfirm } from "@/modules/payments/pg";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (authMode() === "supabase") {
    const a = await getAuth(); const sql = getSql();
    if (!a.user || !sql) return NextResponse.json({ error: "Sign in to pay." }, { status: 401 });
    const r = await pgConfirm(sql, { id: a.user.id }, (await req.json().catch(() => ({}))) as Parameters<typeof pgConfirm>[2]);
    return NextResponse.json(r.body, { status: r.status });
  }
  await beginMutation();
  const r = confirmCheckoutPayment((await req.json().catch(() => ({}))) as Parameters<typeof confirmCheckoutPayment>[0]);
  await persistState();
  return NextResponse.json(r.body, { status: r.status });
}
