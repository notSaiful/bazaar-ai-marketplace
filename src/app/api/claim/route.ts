import { NextResponse } from "next/server";
import { claimCheckout } from "@/lib/agent-tools";
import { beginMutation, persistState } from "@/lib/persist";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A human opens an agent's pay link: bring that checkout into their own session, then go pay. */
export async function GET(req: Request) {
  await beginMutation();
  const u = new URL(req.url);
  const r = claimCheckout(u.searchParams.get("c") ?? "", (await getSession()).customerId);
  if ("error" in r) return NextResponse.redirect(new URL(`/?err=${encodeURIComponent(r.error)}`, u.origin));
  await persistState();
  return NextResponse.redirect(new URL(`/pay/${r.groupId}`, u.origin));
}
