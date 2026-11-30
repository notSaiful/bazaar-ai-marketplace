import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { toCsv } from "@/modules/seller-catalogue/csv";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Administrator-only CSV downloads built from the same records and filters as the pages: orders, ledger entries, settlements, commission rules.
 * Money is exported in rupees with two decimals. Text cells are protected against spreadsheet formula injection.
 */
export async function GET(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) return NextResponse.json({ error: "Administrators only" }, { status: 403 });
  const { kind } = await ctx.params; const u = new URL(req.url).searchParams;
  const shop = u.get("shop") && UUID.test(u.get("shop")!) ? u.get("shop") : null;
  const inr = (n: unknown) => (Number(n) / 100).toFixed(2);
  const run = async <T,>(sql: string, args: unknown[] = []) => (await withUser(pool, a.claims!, (c) => c.query(sql, args))).rows as T[];
  let header: string[], body: unknown[][];
  if (kind === "orders") {
    const r = (await run<{ r: { rows: Record<string, unknown>[] } }>("select admin_orders_page($1, $2, $3::uuid, $4, $5, 1, 100) as r", [u.get("q"), u.get("status"), shop, u.get("exception"), u.get("sort") ?? "new"]))[0].r;
    header = ["order_id", "checkout_id", "placed_at", "shop", "customer", "city", "status", "items", "total_inr", "commission_inr", "seller_payout_inr", "refunded_inr", "shipment_status", "carrier", "tracking", "exceptions", "paid_out"];
    body = r.rows.map((o) => { const s = o.shipment as { carrier: string; tracking: string; status: string } | null; return [o.id, o.group_id, o.created_at, o.vendor, o.customer_name, o.city, o.status, o.items, inr(o.gross), inr(o.commission), inr(o.payout), inr(o.refunded), s?.status, s?.carrier, s?.tracking, (o.flags as string[]).join(" "), o.settled ? "yes" : "no"]; });
  } else if (kind === "ledger") {
    const r = (await run<{ r: { rows: Record<string, unknown>[] } }>("select admin_ledger_entries($1, $2::uuid, $3, 1, 200) as r", [u.get("type"), shop, u.get("q")]))[0].r;
    header = ["entry_id", "at", "event", "type", "account", "shop", "debit_inr", "credit_inr", "order_id", "memo"];
    body = r.rows.map((l) => [l.id, l.at, l.event_id, l.event_type, String(l.account).startsWith("seller_payable") ? "seller_payable" : l.account, l.vendor, inr(l.debit), inr(l.credit), l.order_id, l.memo]);
  } else if (kind === "settlements") {
    const rows = await run<Record<string, unknown>>("select s.id, v.name as shop, s.amount_paise::float8 as amount, s.order_count, s.status::text as status, s.mode, s.provider_ref, s.failure_reason, s.created_at, s.paid_at from settlements s join vendors v on v.id = s.vendor_id order by s.created_at desc limit 1000");
    header = ["settlement_id", "shop", "amount_inr", "orders", "status", "mode", "bank_reference", "failure_reason", "requested_at", "paid_at"];
    body = rows.map((s) => [s.id, s.shop, inr(s.amount), s.order_count, s.status, s.mode, s.provider_ref, s.failure_reason, s.created_at, s.paid_at]);
  } else if (kind === "commission-rules") {
    const rows = await run<Record<string, unknown>>("select r.id, r.scope, v.name as shop, r.category, r.bps, r.effective_from, r.note, r.created_at from commission_rules r left join vendors v on v.id = r.vendor_id order by r.id");
    header = ["rule_id", "applies_to", "shop", "category", "rate_percent", "effective_from", "note", "created_at"];
    body = rows.map((r) => [r.id, r.scope, r.shop, r.category, (Number(r.bps) / 100).toFixed(2), r.effective_from, r.note, r.created_at]);
  } else return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  return new NextResponse(toCsv([header, ...body]), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="bazaar-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
