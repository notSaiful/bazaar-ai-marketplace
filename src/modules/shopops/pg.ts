import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { describe, type Fail } from "@/modules/seller-catalogue/pg";

/** Team, settings and the customer list on PostgreSQL. Every function re-checks the caller's role; this file maps results and error codes to words. */
const MESSAGES: [RegExp, string][] = [
  [/sign_in_required/, "Sign in first."], [/shop_not_found/, "That shop was not found."], [/only_the_owner/, "Only the shop owner can do that."], [/insufficient_role/, "Your role in this shop does not allow that."],
  [/bad_email/, "Enter a valid e-mail address."], [/bad_role/, "Choose manager or staff."], [/already_member/, "That person is already on this shop's team."],
  [/too_many_invitations/, "You have 20 invitations waiting. Revoke some first."],
  [/invitation_not_found/, "That invitation link is not valid."], [/invitation_revoked/, "That invitation was cancelled by the shop owner."], [/invitation_used/, "That invitation has already been used."],
  [/invitation_expired/, "That invitation has expired. Ask the owner to send a new one."], [/wrong_account/, "This invitation was sent to a different e-mail address. Sign in with the invited address."],
  [/email_not_verified/, "Confirm your e-mail address first (check your inbox), then open the link again."],
  [/wrong_state/, "That invitation is no longer pending."], [/member_not_found/, "That person is not on the team."], [/cannot_change_owner/, "The owner cannot be changed or removed."],
  [/customer_not_found/, "That person has not bought from your shop."], [/note_too_long/, "Keep the note under 1,000 characters."], [/bad_tag/, "Tags can use letters, numbers, spaces and hyphens (up to 20 characters)."], [/too_many_tags/, "Use at most 5 tags."],
];
export function shopopsMessage(raw: string): string { for (const [re, m] of MESSAGES) if (re.test(raw)) return m; return "That did not work. Please try again."; }
type Ok<T> = { ok: true; value: T }; type Bad = { ok: false; error: string; fields?: Record<string, string> };
async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<Ok<T> | Bad> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; }
  catch (e) { const raw = (e as Error).message; if (/validation:/.test(raw)) { const f = describe(raw) as Fail; return { ok: false, error: f.error, fields: f.fields }; } return { ok: false, error: shopopsMessage(raw) }; }
}

export interface Team { role: "owner" | "manager" | "staff"; members: { user_id: string; email: string; role: string; since: string; you: boolean }[];
  invitations: { id: string; email: string; role: string; created_at: string; expires_at: string; status: "pending" | "expired" | "accepted" | "revoked" }[] | null; events: { kind: string; subject: string | null; detail: string | null; at: string }[] | null }
export const teamOverview = (pool: pg.Pool, claims: UserClaims, vendor: string) => run<Team>(pool, claims, "select team_overview($1::uuid) as r", [vendor]);
export const inviteMember = (pool: pg.Pool, claims: UserClaims, vendor: string, email: string, role: string) => run<string>(pool, claims, "select team_invite($1::uuid, $2, $3) as r", [vendor, email, role]);
export const revokeInvite = (pool: pg.Pool, claims: UserClaims, id: string) => run<null>(pool, claims, "select team_revoke_invite($1::uuid) as r", [id]);
export const setMemberRole = (pool: pg.Pool, claims: UserClaims, vendor: string, user: string, role: string) => run<null>(pool, claims, "select team_set_role($1::uuid, $2::uuid, $3) as r", [vendor, user, role]);
export const removeMember = (pool: pg.Pool, claims: UserClaims, vendor: string, user: string) => run<null>(pool, claims, "select team_remove($1::uuid, $2::uuid) as r", [vendor, user]);
export const leaveShop = (pool: pg.Pool, claims: UserClaims, vendor: string) => run<null>(pool, claims, "select team_leave($1::uuid) as r", [vendor]);
export interface InvitePreview { shop: string; role: string; status: string; expires_at: string; email_matches: boolean; verified: boolean; already_member: boolean }
export const invitationPreview = (pool: pg.Pool, claims: UserClaims, token: string) => run<InvitePreview>(pool, claims, "select team_invitation_preview($1) as r", [token]);
export const acceptInvitation = (pool: pg.Pool, claims: UserClaims, token: string) => run<string>(pool, claims, "select team_accept($1) as r", [token]);

export interface ShopSettings { role: string; name: string; tagline: string | null; city: string | null; description: string | null; slug: string; support_email: string | null; support_phone: string | null; handling_days: number; return_note: string | null }
export const getSettings = (pool: pg.Pool, claims: UserClaims, vendor: string) => run<ShopSettings>(pool, claims, "select shop_settings_get($1::uuid) as r", [vendor]);
export const saveSettings = (pool: pg.Pool, claims: UserClaims, vendor: string, data: Record<string, unknown>) => run<null>(pool, claims, "select shop_settings_save($1::uuid, $2::jsonb) as r", [vendor, JSON.stringify(data)]);

export interface CustomerRow { customer: string; first_name: string; city: string | null; orders: number; spent: number; first_order_at: string; last_order_at: string; tags: string[]; note: string | null; kind: string; lapsed: boolean; high_value: boolean }
export const listCustomers = (pool: pg.Pool, claims: UserClaims, vendor: string, segment?: string, search?: string) => run<CustomerRow[]>(pool, claims, "select seller_customers($1::uuid, $2, $3) as r", [vendor, segment ?? null, search ?? null]);
export const saveCustomerNote = (pool: pg.Pool, claims: UserClaims, vendor: string, buyer: string, note: string, tags: string[]) => run<null>(pool, claims, "select seller_customer_note_save($1::uuid, $2::uuid, $3, $4::text[]) as r", [vendor, buyer, note, tags]);
export const customerOrders = (pool: pg.Pool, claims: UserClaims, vendor: string, buyer: string) => run<{ id: string; status: string; gross: number; refunded: number; at: string; items: string }[]>(pool, claims, "select seller_customer_orders($1::uuid, $2::uuid) as r", [vendor, buyer]);
export const SEGMENTS = [["", "Everyone"], ["new", "New"], ["repeat", "Repeat"], ["lapsed", "Lapsed (90+ days)"], ["high_value", "High value (₹5,000+)"]] as const;
