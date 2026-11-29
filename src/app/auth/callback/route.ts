import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authMode, safeNext } from "@/lib/auth/config";

export const dynamic = "force-dynamic";
/** Email links (confirm address, reset password) land here with a one-time code that is exchanged for a session. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  if (authMode() !== "supabase") return NextResponse.redirect(new URL("/auth-not-configured", u.origin));
  const code = u.searchParams.get("code");
  const next = safeNext(u.searchParams.get("next"), "/");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, u.origin));
  }
  return NextResponse.redirect(new URL(`/login?err=${encodeURIComponent("That link is invalid or has expired. Request a new one.")}`, u.origin));
}
