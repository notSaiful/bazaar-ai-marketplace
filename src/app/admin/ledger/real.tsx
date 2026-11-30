import Link from "next/link";
import { CheckCircle2, Download, XCircle } from "lucide-react";
import { adminCtx, call, shopOptions, type LedgerOverview, type LedgerRow, type Reconciliation } from "@/modules/admin/pg";
import { formatINRExact } from "@/lib/money";
import { Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Chips, Pager, TD, TH, href } from "@/components/admin/list-ui";

const SIZE = 50;
const TYPES = [["", "All"], ["payment_captured", "Payments"], ["refund", "Refunds"], ["payout", "Payouts"]] as const;
const ACCOUNT_NOTE: Record<string, string> = {
  gateway_clearing: "Customer money held with the payment provider",
  platform_commission: "Marketplace commission earned",
  seller_payable: "Owed to sellers",
  bank_settlement: "Paid out to sellers' banks",
};
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The real double-entry ledger: account totals, the reconciliation checks, and every entry. Entries are append-only; corrections are new reversing entries. */
export async function RealAdminLedger({ sp }: { sp: Record<string, string> }) {
  const ctx = await adminCtx("/admin/ledger");
  const page = Math.max(1, Number(sp.page) || 1);
  const shop = sp.shop && UUID.test(sp.shop) ? sp.shop : "";
  const type = TYPES.some(([k]) => k === sp.type) ? sp.type : "";
  const params = { type, shop, q: sp.q };
  const [ov, rec, list, shops] = await Promise.all([
    call<LedgerOverview>(ctx, "admin_ledger_overview"), call<Reconciliation>(ctx, "admin_reconciliation"),
    call<{ total: number; rows: LedgerRow[] }>(ctx, "admin_ledger_entries", type || null, shop || null, sp.q || null, page, SIZE), shopOptions(ctx)]);
  const failing = rec.checks.filter((c) => Number(c.bad) > 0).length;
  return (
    <div className="space-y-8">
      <PageHeader title="Money" sub="The ledger behind every payment, commission, refund and payout. Nothing here is typed in: it is booked by the order and settlement functions." action={<a href={href("/api/admin/export/ledger", params)} className={btn("outline", "md")}><Download className="size-4" aria-hidden /> Download CSV</a>} />

      <section aria-labelledby="acc" className="space-y-3">
        <h2 id="acc" className="font-display text-2xl">Accounts</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ov.accounts.map((a) => {
            const net = a.account === "gateway_clearing" ? a.debit - a.credit : a.credit - a.debit;
            return <div key={a.account} className="rounded-xl border-2 border-ink bg-surface p-4"><p className="text-xs font-semibold text-muted">{ACCOUNT_NOTE[a.account] ?? a.account}</p><p className="mt-1 font-display text-2xl tabular-nums">{formatINRExact(net)}</p><p className="mt-1 font-mono text-[11px] text-muted">{a.account} · in {formatINRExact(a.credit)} · out {formatINRExact(a.debit)}</p></div>;
          })}
          {!ov.accounts.length && <p className="text-sm text-muted">No entries yet.</p>}
        </div>
        <p className={`text-sm ${Number(ov.difference) === 0 ? "text-muted" : "font-semibold text-bad"}`}>Debits minus credits across {ov.entries} entries: {formatINRExact(ov.difference)}.</p>
      </section>

      <section aria-labelledby="rec" className={`rounded-xl border-2 p-5 ${failing ? "border-bad" : "border-ink"}`}>
        <h2 id="rec" className="font-display text-2xl">Reconciliation</h2>
        <p className="mt-1 text-sm text-muted">Independent checks run just now ({when(rec.as_of)}). Each counts the records that disagree; zero is the goal.</p>
        <ul className="mt-3 divide-y divide-line text-sm">{rec.checks.map((c) => <li key={c.check} className="flex items-center justify-between gap-3 py-2"><span className="flex items-center gap-2">{Number(c.bad) === 0 ? <CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden /> : <XCircle className="size-4 shrink-0 text-bad" aria-hidden />}{c.check}</span><span className={`tabular-nums ${Number(c.bad) ? "font-semibold text-bad" : "text-muted"}`}>{Number(c.bad) === 0 ? "agrees" : `${c.bad} disagree`}</span></li>)}</ul>
      </section>

      <section aria-labelledby="ent" className="space-y-4">
        <h2 id="ent" className="font-display text-2xl">Entries</h2>
        <form action="/admin/ledger" className="flex flex-wrap items-end gap-3">
          {type && <input type="hidden" name="type" value={type} />}
          <label className="min-w-56 flex-1 text-sm"><span className="mb-1 block font-semibold">Search</span><input name="q" defaultValue={sp.q} placeholder="Event, memo or order id" className={inputCls} /></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Shop</span><select name="shop" defaultValue={shop} className={`${inputCls} w-48`}><option value="">All shops</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <button className={btn("primary", "md")}>Apply</button>
        </form>
        <Chips items={TYPES} current={type} base="/admin/ledger" params={params} name="type" />
        {!list.rows.length ? <EmptyState emoji="📒" title="No entries match" /> : (
          <Card className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm"><caption className="sr-only">Ledger entries</caption>
            <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>When</th><th className={TH}>Type</th><th className={TH}>Account</th><th className={TH}>Shop</th><th className={`${TH} text-right`}>Debit</th><th className={`${TH} text-right`}>Credit</th><th className={TH}>Order</th></tr></thead>
            <tbody className="divide-y divide-line">{list.rows.map((l) => <tr key={l.id}><td className={`${TD} text-xs text-muted`}>{when(l.at)}</td><td className={`${TD} capitalize`}>{l.event_type.replace("_", " ")}</td><td className={`${TD} font-mono text-xs`}>{l.account.startsWith("seller_payable") ? "seller_payable" : l.account}</td><td className={TD}>{l.vendor ?? ""}</td><td className={`${TD} text-right tabular-nums`}>{l.debit ? formatINRExact(l.debit) : ""}</td><td className={`${TD} text-right tabular-nums`}>{l.credit ? formatINRExact(l.credit) : ""}</td><td className={TD}>{l.order_id ? <Link href={`/admin/orders/${l.order_id}`} className="font-mono text-xs underline-offset-4 hover:underline">#{l.order_id.slice(0, 8)}</Link> : ""}</td></tr>)}</tbody></table></Card>)}
        <Pager base="/admin/ledger" params={params} page={page} total={list.total} size={SIZE} />
      </section>
    </div>
  );
}
