import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { CATEGORIES } from "./agent";

/** Support tickets on PostgreSQL. Every transition is a database function that re-checks who is asking; this file only maps results and error codes to words. */
const MESSAGES: [RegExp, string][] = [
  [/sign_in_required/, "Sign in first."],
  [/bad_category/, "Choose what your question is about."],
  [/bad_subject/, "Give your question a short title (3 to 120 characters)."],
  [/bad_message/, "Write a message (up to 4,000 characters)."],
  [/too_many_open/, "You already have 5 open tickets. Please wait for a reply or close one first."],
  [/rate_limited/, "You have opened a lot of tickets today. Please try again tomorrow, or reply on an existing ticket."],
  [/order_not_found/, "We could not find that order on your account."],
  [/ticket_not_found/, "We could not find that ticket."],
  [/ticket_closed/, "This ticket is closed. Please open a new one."],
  [/insufficient_role/, "Only the shop owner or a manager can reply."],
  [/admin_only/, "Only a marketplace administrator can do that."],
  [/empty_file/, "That file was empty."], [/file_too_big/, "Photos can be at most 2 MB each."], [/bad_file_type/, "Photos must be real JPEG, PNG or WebP images."], [/too_many_photos/, "A ticket can hold up to 6 photos."],
  [/bad_priority|bad_status/, "That value is not allowed."], [/assignee_not_admin/, "Tickets can only be assigned to administrators."],
  [/draft_not_found/, "That draft no longer exists."], [/wrong_state/, "That draft was already handled."],
  [/confirmation_required/, "This draft needs a human decision. Tick the box to confirm you checked it."],
];
export function supportMessage(raw: string): string { for (const [re, m] of MESSAGES) if (re.test(raw)) return m; return "That did not work. Please try again."; }

export const CATEGORY_LABEL: Record<string, string> = { order_issue: "Problem with an order", delivery: "Delivery", payment: "Payment", refund_return: "Refund or return", product: "A product question", account: "My account", other: "Something else" };
export const CATEGORY_CHOICES = CATEGORIES.map((k) => [k, CATEGORY_LABEL[k]] as const);
export const STATUS_LABEL: Record<string, string> = { open: "Open", waiting_customer: "Waiting for the customer", resolved: "Resolved", closed: "Closed" };
export const STATUS_TONE: Record<string, "warn" | "accent" | "ok" | "neutral"> = { open: "warn", waiting_customer: "accent", resolved: "ok", closed: "neutral" };

export interface TicketRow { id: string; no: number; status: string; category: string; subject: string; created_at: string; updated_at: string; order_id: string | null; messages: number; priority?: string; shop?: string | null; assigned_to?: string | null; ai_category?: string | null; ai_priority?: string | null; last_from?: string | null; customer?: string }
export interface Draft { id: string; body: string; category: string | null; priority: string | null; summary: string | null; needs_human: boolean; warnings: string[]; provider: string; model: string | null; mocked: boolean; status: string; created_at: string; edited: boolean | null }
export interface TicketDetail {
  role: "customer" | "admin" | "seller";
  ticket: { id: string; no: number; status: string; category: string; priority: string; subject: string; created_at: string; updated_at: string; order_id: string | null; order_status: string | null; shop: string | null; assigned_to: string | null; ai_category: string | null; ai_priority: string | null; ai_summary: string | null; customer: string | null };
  messages: { id: number; role: string; body: string; internal: boolean; at: string }[]; photos: string[]; drafts: Draft[] | null; events: { kind: string; detail: string | null; at: string }[] | null;
}
type Ok<T> = { ok: true; value: T }; type Bad = { ok: false; error: string };
async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<Ok<T> | Bad> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; } catch (e) { return { ok: false, error: supportMessage((e as Error).message) }; }
}
export const createTicket = (pool: pg.Pool, claims: UserClaims, order: string | null, category: string, subject: string, body: string) => run<string>(pool, claims, "select ticket_create($1::uuid, $2, $3, $4) as r", [order, category, subject, body]);
export const replyTicket = (pool: pg.Pool, claims: UserClaims, id: string, body: string) => run<null>(pool, claims, "select ticket_reply($1::uuid, $2) as r", [id, body]);
export const addTicketPhoto = (pool: pg.Pool, claims: UserClaims, id: string, data: Buffer, mime: string) => run<string>(pool, claims, "select ticket_media_add($1::uuid, $2::bytea, $3) as r", [id, data, mime]);
export const noteTicket = (pool: pg.Pool, claims: UserClaims, id: string, body: string) => run<null>(pool, claims, "select ticket_note($1::uuid, $2) as r", [id, body]);
export const updateTicket = (pool: pg.Pool, claims: UserClaims, id: string, status: string | null, priority: string | null, assignee: string | null, unassign = false) => run<null>(pool, claims, "select ticket_update($1::uuid, $2, $3, $4::uuid, $5) as r", [id, status, priority, assignee, unassign]);
export const sendDraft = (pool: pg.Pool, claims: UserClaims, id: string, body: string, confirmed: boolean) => run<null>(pool, claims, "select ticket_draft_send($1::uuid, $2, $3) as r", [id, body, confirmed]);
export const discardDraft = (pool: pg.Pool, claims: UserClaims, id: string) => run<null>(pool, claims, "select ticket_draft_discard($1::uuid) as r", [id]);
export const ticketDetail = (pool: pg.Pool, claims: UserClaims, id: string) => run<TicketDetail>(pool, claims, "select ticket_detail($1::uuid) as r", [id]);
export const myTickets = (pool: pg.Pool, claims: UserClaims) => run<TicketRow[]>(pool, claims, "select my_tickets() as r", []);
export const sellerTickets = (pool: pg.Pool, claims: UserClaims, vendor: string) => run<TicketRow[]>(pool, claims, "select seller_tickets($1::uuid) as r", [vendor]);
export interface AdminTickets { counts: Record<string, number>; total: number; rows: TicketRow[] }
export const adminTickets = (pool: pg.Pool, claims: UserClaims, status?: string, mine = false, search?: string, page = 1) => run<AdminTickets>(pool, claims, "select admin_tickets_page($1, $2, $3, $4) as r", [status ?? null, mine, search ?? null, page]);
