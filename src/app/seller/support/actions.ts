"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { replyTicket } from "@/modules/support/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The shop's owner or a manager answers a customer ticket about one of the shop's orders; the database re-checks the role and that the ticket belongs to the shop. */
export async function sellerReplyAction(form: FormData) {
  const ctx = await getShopCtx("/seller/support"); const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) redirect("/seller/support");
  const r = await replyTicket(ctx.pool, ctx.claims, id, String(form.get("body") ?? ""));
  revalidatePath(`/seller/support/${id}`);
  redirect(`/seller/support/${id}?${r.ok ? "msg" : "err"}=${encodeURIComponent(r.ok ? "Reply sent." : r.error)}`);
}
