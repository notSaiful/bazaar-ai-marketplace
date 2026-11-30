"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { adminCtx } from "@/modules/admin/pg";
import { confirmRefundProvider, decideReturn, receiveReturn } from "@/modules/returns/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(kind: "msg" | "err", text: string): never { redirect(`/admin/returns?${kind}=${encodeURIComponent(text)}`); }

export async function adminDecideAction(form: FormData) {
  const ctx = await adminCtx("/admin/returns"); const id = str(form, "id");
  if (!UUID.test(id)) redirect("/admin/returns");
  const decision = str(form, "decision") === "reject" ? "reject" : "approve";
  const r = await decideReturn(ctx.pool, ctx.claims, id, decision, str(form, "note"));
  revalidatePath("/admin/returns");
  if (!r.ok) go("err", r.error);
  go("msg", decision === "approve" ? "Return approved." : "Return declined.");
}

export async function adminReceiveAction(form: FormData) {
  const ctx = await adminCtx("/admin/returns"); const id = str(form, "id");
  if (!UUID.test(id)) redirect("/admin/returns");
  const inspection = str(form, "inspection"); const amount = str(form, "refund");
  const paise = inspection === "ok" || amount === "" ? null : Math.round(Number(amount) * 100);
  if (paise !== null && (!Number.isFinite(paise) || paise < 0)) go("err", "Enter the refund as a number of rupees.");
  const r = await receiveReturn(ctx.pool, ctx.claims, id, inspection, str(form, "restock") === "1", paise, str(form, "note"));
  revalidatePath("/admin/returns");
  if (!r.ok) go("err", r.error);
  go("msg", Number(r.value) > 0 ? "Refund recorded." : "Return closed without a refund.");
}

/** "Confirmed" means the payment provider returned the money (checked outside Bazaar); "simulated" is for test refunds. Bazaar has no provider refund API connected. */
export async function confirmRefundAction(form: FormData) {
  const ctx = await adminCtx("/admin/returns"); const id = str(form, "id");
  if (!UUID.test(id)) redirect("/admin/returns");
  const r = await confirmRefundProvider(ctx.pool, ctx.claims, id, str(form, "mode") === "simulated" ? "simulated" : "confirmed", str(form, "ref"));
  revalidatePath("/admin/returns");
  if (!r.ok) go("err", r.error);
  go("msg", "Refund marked as returned by the payment provider.");
}
