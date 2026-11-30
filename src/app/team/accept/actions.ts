"use server";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { acceptInvitation } from "@/modules/shopops/pg";

export async function acceptInviteAction(form: FormData) {
  const token = String(form.get("token") ?? "").slice(0, 80); const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(`/team/accept?token=${token}`)}`);
  const r = await acceptInvitation(pool, a.claims, token);
  if (!r.ok) redirect(`/team/accept?token=${encodeURIComponent(token)}&err=${encodeURIComponent(r.error)}`);
  redirect("/seller");
}
