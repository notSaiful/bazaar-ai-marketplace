"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { describe, UUID } from "@/modules/seller-catalogue/pg";

const f = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const go = (kind: "msg" | "err", text: string): never => redirect(`/admin/products?${kind}=${encodeURIComponent(text)}&r=${Date.now().toString(36)}`);
async function admin() {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) return go("err", "Administrators only.");
  return { pool, claims: a.claims };
}

/** Approve or reject a product waiting for review. Checked here AND by the database function, and written to the audit log with the admin's identity. */
export async function reviewProductAction(fd: FormData) {
  const { pool, claims } = await admin(); const id = f(fd, "id"), decision = f(fd, "decision"), note = f(fd, "note").trim().slice(0, 500);
  if (!UUID.test(id) || !["approve", "reject"].includes(decision)) return go("err", "Bad request.");
  try { await withUser(pool, claims, (c) => c.query("select admin_review_product($1::uuid, $2, $3)", [id, decision, note || null])); }
  catch (e) { return go("err", describe((e as Error).message).error); }
  revalidatePath("/admin/products");
  return go("msg", decision === "approve" ? "Approved. The product is live and the shop has been told." : "Rejected. The shop has been told why.");
}

export async function setReviewRequiredAction(fd: FormData) {
  const { pool, claims } = await admin(); const on = f(fd, "on") === "true";
  try { await withUser(pool, claims, (c) => c.query("select admin_set_setting('product_review_required', $1::jsonb)", [JSON.stringify(on)])); }
  catch (e) { return go("err", describe((e as Error).message).error); }
  revalidatePath("/admin/products");
  return go("msg", on ? "New and edited products now wait for your approval." : "Products now go live as soon as the shop publishes them.");
}
