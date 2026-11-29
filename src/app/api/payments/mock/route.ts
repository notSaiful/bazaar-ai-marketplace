import { NextResponse } from "next/server";
import { z } from "zod";
import { emitMockEvent } from "@/lib/webhook";
import { beginMutation, persistState } from "@/lib/persist";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getSql } from "@/lib/pg";
import { pgMockPay } from "@/modules/payments/pg";

export const dynamic = "force-dynamic";
const Body = z.object({ groupId: z.string(), outcome: z.enum(["success", "failure"]) });

export async function POST(req: Request) {
  if (authMode() === "supabase") {
    const a = await getAuth(); const sql = getSql();
    if (!a.user || !sql) return NextResponse.json({ error: "Sign in to pay." }, { status: 401 });
    const r = await pgMockPay(sql, { id: a.user.id }, (await req.json().catch(() => ({}))) as { groupId?: string; outcome?: string });
    return NextResponse.json(r.body, { status: r.status });
  }
  await beginMutation();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const paymentId = `pay_mock_${p.data.groupId.slice(4)}`; // deterministic: a retry is idempotent
  const r = emitMockEvent(p.data.outcome === "success" ? "payment.captured" : "payment.failed", p.data.groupId, paymentId);
  await persistState();
  return NextResponse.json({ ...r.body, paymentId }, { status: r.status });
}
