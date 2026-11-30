"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { adminCtx, adminError, call } from "@/modules/admin/pg";

/** Server actions for the Admin Control Centre's money screens. Each runs as the signed-in administrator; the database function checks the role and the state again. */
function back(to: string, kind: "msg" | "err", text: string): never { redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`); }
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function createSettlementAction(form: FormData) {
  const ctx = await adminCtx("/admin/settlements");
  try { await call(ctx, "admin_create_settlement", str(form, "vendor")); } catch (e) { back("/admin/settlements", "err", adminError(e)); }
  revalidatePath("/admin/settlements");
  back("/admin/settlements", "msg", "Settlement created and waiting for approval. No money has moved.");
}
export async function approveSettlementAction(form: FormData) {
  const ctx = await adminCtx("/admin/settlements");
  try { await call(ctx, "admin_approve_settlement", str(form, "id")); } catch (e) { back("/admin/settlements", "err", adminError(e)); }
  revalidatePath("/admin/settlements");
  back("/admin/settlements", "msg", "Approved. Send the transfer, then confirm it here with the bank reference. Nothing is booked until you confirm.");
}
export async function confirmSettlementAction(form: FormData) {
  const ctx = await adminCtx("/admin/settlements");
  try { await call(ctx, "admin_confirm_settlement_paid", str(form, "id"), str(form, "mode"), str(form, "ref")); } catch (e) { back("/admin/settlements", "err", adminError(e)); }
  revalidatePath("/admin/settlements"); revalidatePath("/admin/ledger");
  back("/admin/settlements", "msg", "Recorded as paid. The payout is now in the ledger.");
}
export async function failSettlementAction(form: FormData) {
  const ctx = await adminCtx("/admin/settlements");
  try { await call(ctx, "admin_fail_settlement", str(form, "id"), str(form, "reason")); } catch (e) { back("/admin/settlements", "err", adminError(e)); }
  revalidatePath("/admin/settlements");
  back("/admin/settlements", "msg", "Marked failed. The orders are eligible again and nothing was booked.");
}
export async function financeSettingsAction(form: FormData) {
  const ctx = await adminCtx("/admin/settlements");
  const days = Number(str(form, "hold_days"));
  try { await call(ctx, "admin_set_finance_settings", Number.isInteger(days) ? days : -1, form.get("four_eyes") === "on"); } catch (e) { back("/admin/settlements", "err", adminError(e)); }
  revalidatePath("/admin/settlements");
  back("/admin/settlements", "msg", "Settings saved and written to the audit log.");
}

export async function commissionRuleAction(form: FormData) {
  const ctx = await adminCtx("/admin/commissions");
  const scope = str(form, "scope"), pct = Number(str(form, "pct")), when = str(form, "effective");
  const eff = when ? new Date(when) : null;
  if (!Number.isFinite(pct)) back("/admin/commissions", "err", "Enter the commission as a percentage, for example 12.5.");
  if (eff && Number.isNaN(eff.getTime())) back("/admin/commissions", "err", "That date is not valid.");
  try { await call(ctx, "admin_set_commission_rule", scope, str(form, "vendor") || null, str(form, "category") || null, Math.round(pct * 100), eff?.toISOString() ?? null, str(form, "note") || null); }
  catch (e) { back("/admin/commissions", "err", adminError(e)); }
  revalidatePath("/admin/commissions");
  back("/admin/commissions", "msg", "Rule added. It applies to orders placed from its effective date; existing orders keep the rate they were bought at.");
}

export interface RevealState { error?: string; contact?: { name: string | null; phone: string | null; address: string | null; city: string | null; pincode: string | null } }
export async function revealContactAction(_: RevealState, form: FormData): Promise<RevealState> {
  const ctx = await adminCtx("/admin/orders");
  try { return { contact: await call(ctx, "admin_reveal_contact", str(form, "order"), str(form, "reason")) }; } catch (e) { return { error: adminError(e) }; }
}
