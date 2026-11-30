"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { addReturnPhoto, cancelReturn, requestReturn, shipReturn } from "@/modules/returns/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
async function ctx(next: string) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(next)}`);
  return { pool, claims: a.claims };
}
function go(to: string, kind: "msg" | "err", text: string): never { redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`); }

/** A customer asks to return some items of one seller's order. The database checks ownership, delivery, the return window and the quantities. */
export async function requestReturnAction(form: FormData) {
  const order = str(form, "order"); const back = `/account/returns/new?order=${order}`;
  const { pool, claims } = await ctx(back);
  if (!UUID.test(order)) redirect("/account/orders");
  const items = form.getAll("item").map(String).filter((id) => UUID.test(id)).map((id) => ({ order_item_id: id, qty: Number(str(form, `qty_${id}`)) || 1 }));
  const r = await requestReturn(pool, claims, order, items, str(form, "reason"), str(form, "details"));
  if (!r.ok) go(back, "err", r.error);
  const id = r.value as string;
  const problems: string[] = [];
  for (const f of form.getAll("photos")) {
    if (!(f instanceof File) || f.size === 0) continue;
    const p = await addReturnPhoto(pool, claims, id, Buffer.from(await f.arrayBuffer()), f.type);
    if (!p.ok) problems.push(`${f.name}: ${p.error}`);
  }
  revalidatePath("/account/returns");
  go(`/account/returns/${id}`, problems.length ? "err" : "msg", problems.length ? `Your return was sent, but some photos were not added. ${problems.join(" ")}` : "Your return request was sent to the seller. We will tell you when they respond.");
}

export async function shipReturnAction(form: FormData) {
  const id = str(form, "id"); const { pool, claims } = await ctx(`/account/returns/${id}`);
  if (!UUID.test(id)) redirect("/account/returns");
  const r = await shipReturn(pool, claims, id, str(form, "carrier"), str(form, "tracking"));
  revalidatePath(`/account/returns/${id}`);
  if (!r.ok) go(`/account/returns/${id}`, "err", r.error);
  go(`/account/returns/${id}`, "msg", "Thanks. The seller has been told your parcel is on its way.");
}

export async function cancelReturnAction(form: FormData) {
  const id = str(form, "id"); const { pool, claims } = await ctx(`/account/returns/${id}`);
  if (!UUID.test(id)) redirect("/account/returns");
  const r = await cancelReturn(pool, claims, id);
  revalidatePath(`/account/returns/${id}`);
  if (!r.ok) go(`/account/returns/${id}`, "err", r.error);
  go(`/account/returns/${id}`, "msg", "Return cancelled.");
}
