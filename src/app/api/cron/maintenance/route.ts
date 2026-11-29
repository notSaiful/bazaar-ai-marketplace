import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { authMode } from "@/lib/auth/config";
import { getPool } from "@/lib/pg";
import { runMaintenance } from "@/modules/jobs/pg";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Never open: without CRON_SECRET the endpoint refuses everyone. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. */
function authorised(req: Request): "ok" | "unconfigured" | "denied" {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return "unconfigured";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return timingSafeEqual(digest(given), digest(secret)) ? "ok" : "denied";
}

async function handle(req: Request) {
  if (authMode() !== "supabase") return NextResponse.json({ error: "Not found" }, { status: 404 });   // the demo store has no scheduled work
  const a = authorised(req);
  if (a === "unconfigured") return NextResponse.json({ error: "CRON_SECRET is not configured (use at least 16 characters)" }, { status: 503 });
  if (a === "denied") return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "Database is not configured" }, { status: 503 });
  const ran = await runMaintenance(pool);
  return NextResponse.json({ ran }, { status: ran.some((r) => r.status === "error") ? 500 : 200 });
}
export const GET = handle;
export const POST = handle;
