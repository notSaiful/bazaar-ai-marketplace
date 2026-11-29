import { NextResponse } from "next/server";
import { confirmCheckoutPayment } from "@/lib/webhook";
import { beginMutation, persistState } from "@/lib/persist";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  await beginMutation();
  const r = confirmCheckoutPayment((await req.json().catch(() => ({}))) as Parameters<typeof confirmCheckoutPayment>[0]);
  await persistState();
  return NextResponse.json(r.body, { status: r.status });
}
