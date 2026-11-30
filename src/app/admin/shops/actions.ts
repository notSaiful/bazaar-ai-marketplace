"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

/** Approve, reject, suspend or reinstate a shop. Checked here AND by the database function, and written to the audit log with the admin's identity. */
export async function setShopStatusAction(form: FormData) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) redirect("/admin/sellers?err=" + encodeURIComponent("Administrators only"));
  const id = String(form.get("id") ?? ""), status = String(form.get("status") ?? ""), reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  if (!/^[0-9a-f-]{36}$/.test(id) || !["active", "pending", "suspended"].includes(status)) redirect("/admin/sellers?err=" + encodeURIComponent("Bad request"));
  try { await withUser(pool, a.claims, (c) => c.query("select set_vendor_status($1::uuid, $2::seller_status, $3)", [id, status, reason || null])); }
  catch { redirect("/admin/sellers?err=" + encodeURIComponent("The change was refused")); }
  revalidatePath("/admin/sellers");
  redirect("/admin/sellers?msg=" + encodeURIComponent(`Shop is now ${status}`));
}
