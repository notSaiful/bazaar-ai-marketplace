"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { inviteMember, leaveShop, removeMember, revokeInvite, setMemberRole } from "@/modules/shopops/pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function go(kind: "msg" | "err", text: string): never { redirect(`/seller/team?${kind}=${encodeURIComponent(text)}`); }
export interface InviteState { error?: string; token?: string; email?: string }

/** The invitation token is returned to the owner's browser once (not put in a URL); only its hash is stored. Bazaar does not send e-mail yet, so the owner shares the link. */
export async function inviteAction(_: InviteState, form: FormData): Promise<InviteState> {
  const ctx = await getShopCtx("/seller/team");
  const r = await inviteMember(ctx.pool, ctx.claims, ctx.shop.id, str(form, "email"), str(form, "role"));
  if (!r.ok) return { error: r.error };
  revalidatePath("/seller/team"); return { token: r.value as string, email: str(form, "email").toLowerCase() };
}
export async function revokeAction(form: FormData) { const ctx = await getShopCtx("/seller/team"); const id = str(form, "id"); if (!UUID.test(id)) go("err", "Not found."); const r = await revokeInvite(ctx.pool, ctx.claims, id); revalidatePath("/seller/team"); if (!r.ok) go("err", r.error); go("msg", "Invitation cancelled."); }
export async function roleAction(form: FormData) { const ctx = await getShopCtx("/seller/team"); const u = str(form, "user"); if (!UUID.test(u)) go("err", "Not found."); const r = await setMemberRole(ctx.pool, ctx.claims, ctx.shop.id, u, str(form, "role")); revalidatePath("/seller/team"); if (!r.ok) go("err", r.error); go("msg", "Role changed. It applies immediately."); }
export async function removeAction(form: FormData) { const ctx = await getShopCtx("/seller/team"); const u = str(form, "user"); if (!UUID.test(u)) go("err", "Not found."); const r = await removeMember(ctx.pool, ctx.claims, ctx.shop.id, u); revalidatePath("/seller/team"); if (!r.ok) go("err", r.error); go("msg", "Team member removed. Their access ended immediately."); }
export async function leaveAction() { const ctx = await getShopCtx("/seller/team"); const r = await leaveShop(ctx.pool, ctx.claims, ctx.shop.id); if (!r.ok) go("err", r.error); redirect("/seller"); }
