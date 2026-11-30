/**
 * Checkout and payments for real accounts, on PostgreSQL. Plain functions returning { status, body }, so route handlers stay thin and the
 * rules are testable on a real database. Prices, stock and totals are recomputed by the database; the browser only names products and quantities.
 * The test gateway exists only while no Razorpay keys are configured; with keys, only a correctly signed event for THIS order and amount can capture.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { postgresCommerce, type Sql } from "@/lib/commerce/postgres";
import { checkPincode } from "@/lib/delivery";
import { razorpayConfigured, verifyCheckoutSignature, verifySignature } from "@/lib/razorpay";

export interface Result { status: number; body: object }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CheckoutBody = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().regex(/^[0-9+ -]{8,15}$/),
  address: z.string().trim().min(5).max(200),
  city: z.string().trim().min(2).max(60),
  pincode: z.string(),
  saveAddress: z.string().optional(),
  coupon: z.string().trim().max(24).optional(),
  lines: z.array(z.object({ productId: z.string(), variantId: z.string().optional(), qty: z.number().int().min(1).max(99) })).min(1).max(50),
});

interface GroupRow { id: string; buyer_id: string | null; total: number; status: string; razorpay_order_id: string | null }
async function group(sql: Sql, id: string): Promise<GroupRow | undefined> {
  if (!UUID.test(id)) return undefined;
  return (await sql.query<GroupRow>("select id, buyer_id, total_paise::float8 as total, status, razorpay_order_id from order_groups where id = $1::uuid", [id]))[0];
}
/** Someone else's checkout looks exactly like one that does not exist. */
const owned = async (sql: Sql, userId: string, id: string) => { const g = await group(sql, id); return g && g.buyer_id === userId ? g : undefined; };
const notFound: Result = { status: 404, body: { error: "Order not found" } };

export async function pgCheckout(sql: Sql, user: { id: string }, raw: unknown, opts: { createGatewayOrder?: (amountPaise: number, receipt: string) => Promise<{ id: string } | null> } = {}): Promise<Result> {
  const p = CheckoutBody.safeParse(raw);
  if (!p.success) return { status: 400, body: { error: "Please fill in all fields correctly." } };
  const b = p.data; const pc = checkPincode(b.pincode);
  if (!pc.ok) return { status: 409, body: { error: pc.reason } };
  const commerce = postgresCommerce(sql);
  // A double click or a retry within two minutes returns the same checkout instead of reserving stock twice.
  const base = createHash("sha256").update(JSON.stringify([user.id, b.coupon ?? "", [...b.lines].sort((x, y) => (x.productId + (x.variantId ?? "")).localeCompare(y.productId + (y.variantId ?? ""))), b.address, b.pincode, Math.floor(Date.now() / 120_000)])).digest("hex");
  const attempt = (key: string) => commerce.createCheckout({ buyerId: user.id, customerName: b.name, phone: b.phone, address: b.address, city: b.city, pincode: b.pincode, lines: b.lines, idempotencyKey: key, couponCode: b.coupon || undefined });
  let r = await attempt(`chk:${base}`);
  if (!("error" in r) && r.replayed) { const g = await group(sql, r.group.id); if (!g || g.status !== "pending_payment") r = await attempt(`chk:${base}:${Date.now()}`); } // the earlier one was paid, cancelled or expired
  if ("error" in r) return { status: 409, body: { error: r.error } };
  if (!r.replayed) {
    if (opts.createGatewayOrder) { const rz = await opts.createGatewayOrder(r.group.total, r.group.id); if (rz) await sql.query("update order_groups set razorpay_order_id = $2 where id = $1::uuid", [r.group.id, rz.id]); }
    if (b.saveAddress) {
      const dup = await sql.query("select 1 from addresses where user_id = $1::uuid and line1 = $2 and pincode = $3", [user.id, b.address, b.pincode]);
      if (!dup.length) { const first = !(await sql.query("select 1 from addresses where user_id = $1::uuid", [user.id])).length; await sql.query("insert into addresses (user_id, name, phone, line1, city, pincode, is_default) values ($1::uuid,$2,$3,$4,$5,$6,$7)", [user.id, b.name, b.phone, b.address, b.city, b.pincode, first]); }
    }
  }
  return { status: 200, body: { groupId: r.group.id, total: r.group.total, sellers: r.orders.length } };
}

/** The labelled test gateway: refused outright while real Razorpay keys exist; only the buyer can use it; a double click is idempotent. */
export async function pgMockPay(sql: Sql, user: { id: string }, raw: { groupId?: string; outcome?: string }, env: { gatewayConfigured: boolean } = { gatewayConfigured: razorpayConfigured() }): Promise<Result> {
  if (env.gatewayConfigured) return { status: 403, body: { error: "The test gateway is disabled while Razorpay keys are configured" } };
  if (!raw.groupId || !["success", "failure"].includes(raw.outcome ?? "")) return { status: 400, body: { error: "Bad request" } };
  const g = await owned(sql, user.id, raw.groupId); if (!g) return notFound;
  const commerce = postgresCommerce(sql);
  if (raw.outcome === "failure") { const r = await commerce.failPayment(g.id); return "error" in r ? { status: 409, body: r } : { status: 200, body: { ok: true } }; }
  const paymentId = `pay_test_${g.id}`;
  const r = await commerce.capturePayment(g.id, paymentId);
  return "error" in r ? { status: 409, body: r } : { status: 200, body: { ok: true, paymentId, duplicate: !!r.duplicate } };
}

/** The Razorpay widget's browser-side confirmation: signature over order_id|payment_id, bound to THIS group and to its buyer. */
export async function pgConfirm(sql: Sql, user: { id: string }, b: { groupId?: string; razorpay_order_id?: string; razorpay_payment_id?: string; razorpay_signature?: string }): Promise<Result> {
  if (!b.groupId || !b.razorpay_order_id || !b.razorpay_payment_id || !b.razorpay_signature || !verifyCheckoutSignature(b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature)) return { status: 400, body: { error: "Invalid signature" } };
  const g = await owned(sql, user.id, b.groupId);
  if (!g || !g.razorpay_order_id || g.razorpay_order_id !== b.razorpay_order_id) return { status: 400, body: { error: "This payment does not belong to this order" } };
  const r = await postgresCommerce(sql).capturePayment(g.id, b.razorpay_payment_id);
  return "error" in r ? { status: 409, body: r } : { status: 200, body: r };
}

/** Razorpay's server-to-server events. Signed with the webhook secret (no demo fallback when keys exist); must match the group's amount and gateway order. */
export async function pgWebhook(sql: Sql, body: string, signature: string | null): Promise<Result> {
  if (!verifySignature(body, signature)) return { status: 401, body: { error: "invalid signature" } };
  let evt: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; notes?: { group_id?: string } } } } };
  try { evt = JSON.parse(body); } catch { return { status: 400, body: { error: "bad json" } }; }
  const pay = evt.payload?.payment?.entity; const gid = pay?.notes?.group_id;
  if (!pay?.id || !gid) return { status: 400, body: { error: "missing payment" } };
  const g = await group(sql, gid);
  const commerce = postgresCommerce(sql);
  if (evt.event === "payment.captured") {
    if (!g) return { status: 404, body: { error: "order not found" } };
    if (razorpayConfigured() && pay.amount === undefined) return { status: 400, body: { error: "amount missing" } };
    if (pay.amount !== undefined && pay.amount !== g.total) return { status: 400, body: { error: "amount mismatch" } };
    if (pay.order_id && g.razorpay_order_id && pay.order_id !== g.razorpay_order_id) return { status: 400, body: { error: "order mismatch" } };
    const r = await commerce.capturePayment(g.id, pay.id);
    return { status: 200, body: r }; // a repeat or late event is acknowledged, not retried
  }
  if (evt.event === "payment.failed" && g) { await commerce.failPayment(g.id); return { status: 200, body: { ok: true } }; }
  return { status: 200, body: { ignored: true } };
}
