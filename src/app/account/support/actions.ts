"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { addTicketPhoto, createTicket, replyTicket } from "@/modules/support/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
async function ctx(next: string) { const a = await getAuth(); const pool = getPool(); if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(next)}`); return { pool, claims: a.claims }; }
function go(to: string, kind: "msg" | "err", text: string): never { redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`); }
async function photos(c: Awaited<ReturnType<typeof ctx>>, id: string, form: FormData) {
  const problems: string[] = [];
  for (const f of form.getAll("photos")) { if (!(f instanceof File) || f.size === 0) continue; const p = await addTicketPhoto(c.pool, c.claims, id, Buffer.from(await f.arrayBuffer()), f.type); if (!p.ok) problems.push(`${f.name}: ${p.error}`); }
  return problems;
}

export async function createTicketAction(form: FormData) {
  const order = str(form, "order"); const back = `/account/support/new${order ? `?order=${order}` : ""}`; const c = await ctx(back);
  const r = await createTicket(c.pool, c.claims, UUID.test(order) ? order : null, str(form, "category"), str(form, "subject"), str(form, "body"));
  if (!r.ok) go(back, "err", r.error);
  const id = r.value as string; const problems = await photos(c, id, form);
  revalidatePath("/account/support");
  go(`/account/support/${id}`, problems.length ? "err" : "msg", problems.length ? `Your ticket was opened, but some photos were not added. ${problems.join(" ")}` : "Your ticket was opened. We will reply here and send you an alert.");
}

export async function customerReplyAction(form: FormData) {
  const id = str(form, "id"); const c = await ctx(`/account/support/${id}`);
  if (!UUID.test(id)) redirect("/account/support");
  const r = await replyTicket(c.pool, c.claims, id, str(form, "body"));
  if (!r.ok) go(`/account/support/${id}`, "err", r.error);
  const problems = await photos(c, id, form);
  revalidatePath(`/account/support/${id}`);
  go(`/account/support/${id}`, problems.length ? "err" : "msg", problems.length ? `Reply sent, but some photos were not added. ${problems.join(" ")}` : "Reply sent.");
}
