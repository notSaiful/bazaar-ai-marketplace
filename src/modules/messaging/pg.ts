import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";

/** Buyer and seller messages on PostgreSQL. Messages cannot be edited or deleted; limits, duplicates and blocking are enforced by the database. */
const MESSAGES: [RegExp, string][] = [
  [/sign_in_required/, "Sign in first."], [/shop_not_found/, "That shop is not available."], [/own_shop/, "You cannot message your own shop as a customer."],
  [/blocked/, "You cannot send messages to this shop."], [/bad_subject/, "Give the conversation a short title (3 to 120 characters)."], [/bad_message/, "Write a message (up to 2,000 characters)."],
  [/order_not_found/, "We could not find that order on your account."], [/rate_limited/, "You are sending messages too quickly. Please wait a while."],
  [/duplicate_message/, "You already sent that message. Please wait for a reply."], [/conversation_not_found/, "We could not find that conversation."],
  [/insufficient_role/, "Only the shop owner or a manager can do that."], [/reason_required/, "Tell us briefly what is wrong."], [/admin_only/, "Only a marketplace administrator can do that."],
];
export function messageError(raw: string): string { for (const [re, m] of MESSAGES) if (re.test(raw)) return m; return "That did not work. Please try again."; }
type Ok<T> = { ok: true; value: T }; type Bad = { ok: false; error: string };
async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<Ok<T> | Bad> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; } catch (e) { return { ok: false, error: messageError((e as Error).message) }; }
}
export interface ConversationRow { id: string; subject: string; order_id: string | null; last_message_at: string; unread: number; preview: string | null; shop?: string; customer?: string; blocked?: boolean }
export interface ConversationView { role: "buyer" | "shop" | "admin"; blocked: boolean; conversation: { id: string; subject: string; order_id: string | null; shop: string; vendor_id: string; customer: string | null; created_at: string }; messages: { id: number; role: string; body: string; at: string }[] }
export const startConversation = (pool: pg.Pool, claims: UserClaims, vendor: string, order: string | null, subject: string, body: string) => run<string>(pool, claims, "select message_start($1::uuid, $2::uuid, $3, $4) as r", [vendor, order, subject, body]);
export const sendMessage = (pool: pg.Pool, claims: UserClaims, id: string, body: string) => run<null>(pool, claims, "select message_send($1::uuid, $2) as r", [id, body]);
export const openConversation = (pool: pg.Pool, claims: UserClaims, id: string) => run<ConversationView>(pool, claims, "select conversation_open($1::uuid) as r", [id]);
export const myConversations = (pool: pg.Pool, claims: UserClaims) => run<ConversationRow[]>(pool, claims, "select my_conversations() as r", []);
export const shopConversations = (pool: pg.Pool, claims: UserClaims, vendor: string) => run<ConversationRow[]>(pool, claims, "select shop_conversations($1::uuid) as r", [vendor]);
export const blockCustomer = (pool: pg.Pool, claims: UserClaims, id: string, block: boolean, reason: string) => run<null>(pool, claims, "select shop_block($1::uuid, $2, $3) as r", [id, block, reason || null]);
export const reportConversation = (pool: pg.Pool, claims: UserClaims, id: string, reason: string) => run<string>(pool, claims, "select message_report($1::uuid, $2) as r", [id, reason]);
export const adminConversation = (pool: pg.Pool, claims: UserClaims, id: string) => run<{ conversation: { id: string; subject: string; shop: string; customer: string; blocked: boolean }; messages: ConversationView["messages"] }>(pool, claims, "select admin_conversation($1::uuid) as r", [id]);
