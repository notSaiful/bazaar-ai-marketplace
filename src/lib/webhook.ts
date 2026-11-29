import { capturePayment, db, failPayment } from "./store";
import { hmac, razorpayConfigured, verifyCheckoutSignature, verifySignature, WEBHOOK_SECRET } from "./razorpay";

export interface WebhookLogEntry { at: string; event: string; paymentId?: string; result: string }
/** Webhook history is derived from this visitor's state (stateless hosts keep no server-side log). */
export function webhookLog(): WebhookLogEntry[] {
  return db().groups.filter((g) => g.status === "paid" && g.paymentId?.startsWith("pay_mock_")).map((g) => ({ at: g.createdAt, event: "payment.captured", paymentId: g.paymentId, result: "captured; ledger written" })).reverse();
}
const noLog: WebhookLogEntry[] = [];

/** Signed, idempotent webhook handler (Razorpay-compatible payload shape). */
export function handleRazorpayWebhook(body: string, signature: string | null) {
  const log = noLog; // rejected/duplicate events are reported in the response, not stored
  log.length = 0;
  const at = new Date().toISOString();
  if (!verifySignature(body, signature)) {
    log.unshift({ at, event: "?", result: "rejected: invalid signature" });
    return { status: 401, body: { error: "invalid signature" } };
  }
  let evt: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; notes?: { group_id?: string } } } } };
  try { evt = JSON.parse(body); } catch { return { status: 400, body: { error: "bad json" } }; }
  const pay = evt.payload?.payment?.entity;
  const groupId = pay?.notes?.group_id;
  if (!pay?.id || !groupId) return { status: 400, body: { error: "missing payment" } };
  if (evt.event === "payment.captured") {
    // The signed event must describe THIS order: same amount, same gateway order. (Real Razorpay events always carry both.)
    const grp = db().groups.find((x) => x.id === groupId);
    if (grp) {
      if (razorpayConfigured() && pay.amount === undefined) return { status: 400, body: { error: "amount missing" } };
      if (pay.amount !== undefined && pay.amount !== grp.total) return { status: 400, body: { error: "amount mismatch" } };
      if (pay.order_id && grp.razorpayOrderId && pay.order_id !== grp.razorpayOrderId) return { status: 400, body: { error: "order mismatch" } };
    }
    const r = capturePayment(groupId, pay.id);
    log.unshift({ at, event: evt.event, paymentId: pay.id, result: "duplicate" in r && r.duplicate ? "duplicate ignored (idempotent)" : "error" in r ? `error: ${r.error}` : "captured; ledger written" });
    return { status: 200, body: r };
  }
  if (evt.event === "payment.failed") {
    failPayment(groupId);
    log.unshift({ at, event: evt.event, paymentId: pay.id, result: "failed; stock released" });
    return { status: 200, body: { ok: true } };
  }
  log.unshift({ at, event: evt.event ?? "?", result: "ignored" });
  return { status: 200, body: { ignored: true } };
}

/** Used by the mock gateway: builds a correctly signed event and routes it through the real handler. */
export function emitMockEvent(event: "payment.captured" | "payment.failed", groupId: string, paymentId: string) {
  // The mock gateway signs its own events, so it must not exist once real payments are possible.
  if (razorpayConfigured()) return { status: 403, body: { error: "The mock gateway is disabled while Razorpay keys are configured" } };
  const secret = WEBHOOK_SECRET();
  if (!secret) return { status: 403, body: { error: "No webhook secret" } };
  const body = JSON.stringify({ event, payload: { payment: { entity: { id: paymentId, order_id: `order_mock_${groupId}`, notes: { group_id: groupId } } } } });
  const sig = hmac(body, secret);
  return handleRazorpayWebhook(body, sig);
}
/** Re-sends the most recent captured payment event (same id) to prove the handler is idempotent. */
export function replayLastWebhook() {
  const g = [...db().groups].reverse().find((x) => x.status === "paid" && x.paymentId?.startsWith("pay_mock_"));
  if (!g?.paymentId) return null;
  return emitMockEvent("payment.captured", g.id, g.paymentId);
}

/**
 * Browser-side confirmation after the Razorpay Checkout widget. The signature covers `order_id|payment_id`, so it must also be
 * bound to the group being paid: otherwise a valid signature from a cheap order could be replayed against an expensive one.
 */
export function confirmCheckoutPayment(b: { groupId?: string; razorpay_order_id?: string; razorpay_payment_id?: string; razorpay_signature?: string }) {
  if (!b.groupId || !b.razorpay_order_id || !b.razorpay_payment_id || !b.razorpay_signature || !verifyCheckoutSignature(b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature))
    return { status: 400, body: { error: "Invalid signature" } as object };
  const g = db().groups.find((x) => x.id === b.groupId);
  if (!g || !g.razorpayOrderId || g.razorpayOrderId !== b.razorpay_order_id) return { status: 400, body: { error: "This payment does not belong to this order" } as object };
  const r = capturePayment(b.groupId, b.razorpay_payment_id);
  return { status: "error" in r ? 409 : 200, body: r as object };
}
