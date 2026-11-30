"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { decideReturn, receiveReturn } from "@/modules/returns/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(kind: "msg" | "err", text: string): never { redirect(`/seller/returns?${kind}=${encodeURIComponent(text)}`); }

/** Owners and managers decide and receive returns. The database re-checks the role and that the return belongs to the shop. */
export async function decideReturnAction(form: FormData) {
  const ctx = await getShopCtx("/seller/returns"); const id = str(form, "id"); const decision = str(form, "decision") === "reject" ? "reject" : "approve";
  if (!UUID.test(id)) redirect("/seller/returns");
  const r = await decideReturn(ctx.pool, ctx.claims, id, decision, str(form, "note"));
  revalidatePath("/seller/returns");
  if (!r.ok) go("err", r.error);
  go("msg", decision === "approve" ? "Return approved. The customer can now send it back." : "Return declined. The customer has been told why.");
}

export async function receiveReturnAction(form: FormData) {
  const ctx = await getShopCtx("/seller/returns"); const id = str(form, "id");
  if (!UUID.test(id)) redirect("/seller/returns");
  const inspection = str(form, "inspection"); const amount = str(form, "refund");
  const paise = inspection === "ok" || amount === "" ? null : Math.round(Number(amount) * 100);
  if (paise !== null && (!Number.isFinite(paise) || paise < 0)) go("err", "Enter the refund as a number of rupees.");
  const r = await receiveReturn(ctx.pool, ctx.claims, id, inspection, str(form, "restock") === "1", paise, str(form, "note"));
  revalidatePath("/seller/returns");
  if (!r.ok) go("err", r.error);
  go("msg", Number(r.value) > 0 ? `Refund of ₹${(Number(r.value) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })} recorded.` : "Return closed without a refund. The customer has been told why.");
}
