"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

export async function markNotificationsReadAction() {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/notifications");
  await withUser(pool, a.claims, (c) => c.query("select mark_notifications_read()"));
  revalidatePath("/account/notifications");
}
