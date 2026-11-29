"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sellerFulfil, UUID, type SellerAction } from "@/modules/fulfilment/pg";

const ACTIONS: SellerAction[] = ["accept", "pack", "reject", "ship", "track", "deliver", "returned"];

/**
 * One server action for every seller step. The browser sends only the order id and what the seller typed; the database decides
 * whether this person may act on this order and whether the move is allowed. `back` says where to return (list or detail).
 */
export async function fulfilAction(form: FormData) {
  const order = String(form.get("order") ?? ""), action = String(form.get("action") ?? "") as SellerAction;
  const back = form.get("back") === "detail" ? `/seller/orders/${order}` : `/seller/orders?tab=${encodeURIComponent(String(form.get("tab") ?? "new"))}`;
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!UUID.test(order) || !ACTIONS.includes(action)) redirect("/seller/orders");
  const f = (k: string) => (form.get(k) == null ? undefined : String(form.get(k)));
  const r = await sellerFulfil(pool, a.claims, action, { order, reason: f("reason"), carrier: f("carrier"), tracking: f("tracking"), status: f("status"), note: f("note"), location: f("location") });
  revalidatePath("/seller/orders"); revalidatePath(`/seller/orders/${order}`); revalidatePath("/account/orders");
  const sep = back.includes("?") ? "&" : "?";
  // "r" makes every result URL distinct, so repeating the same step never shows a stale cached page.
  redirect(`${back}${sep}${r.ok ? "msg" : "err"}=${encodeURIComponent(r.ok ? r.message : r.error)}&r=${Date.now().toString(36)}`);
}
