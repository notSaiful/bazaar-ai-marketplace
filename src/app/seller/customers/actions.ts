"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { saveCustomerNote } from "@/modules/shopops/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function saveNoteAction(form: FormData) {
  const ctx = await getShopCtx("/seller/customers"); const id = String(form.get("customer") ?? "");
  if (!UUID.test(id)) redirect("/seller/customers");
  const tags = String(form.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const r = await saveCustomerNote(ctx.pool, ctx.claims, ctx.shop.id, id, String(form.get("note") ?? ""), tags);
  revalidatePath(`/seller/customers/${id}`);
  redirect(`/seller/customers/${id}?${r.ok ? "msg" : "err"}=${encodeURIComponent(r.ok ? "Saved." : r.error)}`);
}
