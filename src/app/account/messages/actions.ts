"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { reportConversation, sendMessage, startConversation } from "@/modules/messaging/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
async function ctx(next: string) { const a = await getAuth(); const pool = getPool(); if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(next)}`); return { pool, claims: a.claims }; }
function go(to: string, kind: "msg" | "err", text: string): never { redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`); }

export async function startConversationAction(form: FormData) {
  const shop = str(form, "shop"), order = str(form, "order"); const back = `/account/messages/new?shop=${shop}${order ? `&order=${order}` : ""}`; const c = await ctx(back);
  if (!UUID.test(shop)) redirect("/account/messages");
  const r = await startConversation(c.pool, c.claims, shop, UUID.test(order) ? order : null, str(form, "subject"), str(form, "body"));
  if (!r.ok) go(back, "err", r.error);
  revalidatePath("/account/messages"); go(`/account/messages/${r.value}`, "msg", "Message sent. The shop will reply here and you will get an alert.");
}
export async function buyerReplyAction(form: FormData) {
  const id = str(form, "id"); const c = await ctx(`/account/messages/${id}`); if (!UUID.test(id)) redirect("/account/messages");
  const r = await sendMessage(c.pool, c.claims, id, str(form, "body")); revalidatePath(`/account/messages/${id}`);
  if (!r.ok) go(`/account/messages/${id}`, "err", r.error); go(`/account/messages/${id}`, "msg", "Message sent.");
}
export async function buyerReportAction(form: FormData) {
  const id = str(form, "id"); const c = await ctx(`/account/messages/${id}`); if (!UUID.test(id)) redirect("/account/messages");
  const r = await reportConversation(c.pool, c.claims, id, str(form, "reason"));
  if (!r.ok) go(`/account/messages/${id}`, "err", r.error); go(`/account/messages/${id}`, "msg", "Thank you. Bazaar support will look at this conversation.");
}
