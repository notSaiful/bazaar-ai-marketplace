"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { blockCustomer, reportConversation, sendMessage } from "@/modules/messaging/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(id: string, kind: "msg" | "err", text: string): never { redirect(`/seller/messages/${id}?${kind}=${encodeURIComponent(text)}`); }
async function setup(form: FormData) { const id = str(form, "id"); if (!UUID.test(id)) redirect("/seller/messages"); return { id, ctx: await getShopCtx(`/seller/messages/${id}`) }; }
export async function shopReplyAction(form: FormData) { const { id, ctx } = await setup(form); const r = await sendMessage(ctx.pool, ctx.claims, id, str(form, "body")); revalidatePath(`/seller/messages/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Message sent."); }
export async function blockAction(form: FormData) { const { id, ctx } = await setup(form); const block = str(form, "block") === "1"; const r = await blockCustomer(ctx.pool, ctx.claims, id, block, str(form, "reason")); revalidatePath(`/seller/messages/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", block ? "This customer can no longer message your shop." : "This customer can message your shop again."); }
export async function shopReportAction(form: FormData) { const { id, ctx } = await setup(form); const r = await reportConversation(ctx.pool, ctx.claims, id, str(form, "reason")); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Thank you. Bazaar support will look at this conversation."); }
