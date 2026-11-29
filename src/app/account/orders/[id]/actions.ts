"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

const back = (id: string, kind: "msg" | "err", text: string): never => { redirect(`/account/orders/${id}?${kind}=${encodeURIComponent(text)}`); };

/** Cancels one seller's order for the signed-in buyer (allowed until it is packed). The database checks ownership and state, refunds and restocks. */
export async function cancelOrderAction(form: FormData) {
  const a = await getAuth(); const pool = getPool();
  const group = String(form.get("group") ?? ""), order = String(form.get("order") ?? "");
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/orders/${group}`);
  if (!/^[0-9a-f-]{36}$/i.test(order) || !/^[0-9a-f-]{36}$/i.test(group)) redirect("/account/orders");
  try { await withUser(pool, a.claims, (c) => c.query("select buyer_cancel_order($1::uuid)", [order])); }
  catch (e) { back(group, "err", /cannot_cancel/.test((e as Error).message) ? "This order has already been packed or shipped, so it can no longer be cancelled. You can request a return after delivery." : "We could not cancel that order."); }
  revalidatePath(`/account/orders/${group}`);
  back(group, "msg", "Order cancelled. The refund has been recorded and the items returned to stock.");
}

/** Abandons an unpaid checkout and releases the reserved stock immediately. */
export async function cancelCheckoutAction(form: FormData) {
  const a = await getAuth(); const pool = getPool(); const group = String(form.get("group") ?? "");
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/orders`);
  if (/^[0-9a-f-]{36}$/i.test(group)) { try { await withUser(pool, a.claims, (c) => c.query("select buyer_cancel_checkout($1::uuid)", [group])); } catch { /* already paid, expired or not theirs */ } }
  redirect("/account/orders");
}
