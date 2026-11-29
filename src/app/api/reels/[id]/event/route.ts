import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sameOrigin } from "@/lib/same-origin";
import { recordEvent } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";

/**
 * An anonymous viewer is identified by a hash of network address and browser, rotated every day, never by anything the client sends or a cookie it could drop.
 * (A cookie-based id would let a script mint a new "viewer" per request.) The database counts each actor once per day, so repeated requests, cookie clearing
 * and cross-site requests cannot inflate the numbers. Shoppers behind one shared address and browser count once: the figure is a conservative count of unique viewer-days.
 * Nothing about the person is stored: the hash cannot be reversed to an address and changes daily, so it cannot follow someone across days.
 */
function anonymousActor(req: Request): string {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  return createHash("sha256").update(`${day}|${ip}|${req.headers.get("user-agent") ?? ""}|${process.env.REEL_EVENT_SALT ?? "bazaar-reels"}`).digest("hex").slice(0, 32);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  const pool = getPool(); if (!pool) return NextResponse.json({ ok: false }, { status: 503 });
  const body = await req.json().catch(() => ({})) as { kind?: string; product?: string };
  if (body.kind !== "view" && body.kind !== "product_click" && body.kind !== "share") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const a = await getAuth();
  await recordEvent(pool, a.claims, (await ctx.params).id, body.kind, a.user ? null : anonymousActor(req), body.product ?? null);
  return NextResponse.json({ ok: true });
}
