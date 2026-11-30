"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { adminCtx, call } from "@/modules/admin/pg";
import { discardDraft, noteTicket, replyTicket, sendDraft, updateTicket } from "@/modules/support/pg";
import { runTriage, type TicketContext } from "@/modules/support/agent";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(id: string, kind: "msg" | "err", text: string): never { redirect(`/admin/support/${id}?${kind}=${encodeURIComponent(text)}`); }
async function setup(form: FormData) { const id = str(form, "id"); if (!UUID.test(id)) redirect("/admin/support"); const ctx = await adminCtx(`/admin/support/${id}`); return { id, ctx }; }

export async function adminReplyAction(form: FormData) {
  const { id, ctx } = await setup(form); const r = await replyTicket(ctx.pool, ctx.claims, id, str(form, "body"));
  revalidatePath(`/admin/support/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Reply sent to the customer.");
}
export async function adminNoteAction(form: FormData) {
  const { id, ctx } = await setup(form); const r = await noteTicket(ctx.pool, ctx.claims, id, str(form, "body"));
  revalidatePath(`/admin/support/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Internal note added. Only administrators can see it.");
}
export async function adminUpdateAction(form: FormData) {
  const { id, ctx } = await setup(form); const assign = str(form, "assign");
  const r = await updateTicket(ctx.pool, ctx.claims, id, str(form, "status") || null, str(form, "priority") || null, assign === "me" ? ctx.userId : null, assign === "none");
  revalidatePath(`/admin/support/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Ticket updated.");
}

/** Asks the AI Support Agent for a draft. It reads the order facts (no contact details), classifies the ticket and proposes a reply; nothing reaches the customer until a person sends it. */
export async function draftWithAiAction(form: FormData) {
  const { id, ctx } = await setup(form);
  let facts: TicketContext;
  try { facts = await call<TicketContext>(ctx, "ticket_context", id); } catch { go(id, "err", "Could not load the ticket facts."); }
  const r = await runTriage(facts);
  if (!r.ok) go(id, "err", `The assistant could not produce a draft (${r.error}). You can still reply yourself.`);
  const m = r.meta;
  try {
    await call(ctx, "ticket_draft_save", id, r.data.draft_reply, r.data.category, r.data.priority, r.data.summary, r.data.needs_human, JSON.stringify(r.data.warnings), m.provider, m.model, m.mocked, m.promptId, m.promptVersion);
  } catch { go(id, "err", "The draft could not be saved."); }
  revalidatePath(`/admin/support/${id}`);
  go(id, "msg", m.mocked ? "Draft ready (rule-based sample: no AI model is connected). Read it before sending." : "Draft ready. Read it carefully before sending.");
}
export async function sendDraftAction(form: FormData) {
  const { id, ctx } = await setup(form); const r = await sendDraft(ctx.pool, ctx.claims, str(form, "draft"), str(form, "body"), str(form, "confirmed") === "1");
  revalidatePath(`/admin/support/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Reply sent to the customer.");
}
export async function discardDraftAction(form: FormData) {
  const { id, ctx } = await setup(form); const r = await discardDraft(ctx.pool, ctx.claims, str(form, "draft"));
  revalidatePath(`/admin/support/${id}`); if (!r.ok) go(id, "err", r.error); go(id, "msg", "Draft discarded.");
}
