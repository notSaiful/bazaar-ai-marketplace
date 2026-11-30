import Link from "next/link";
import { AlertTriangle, Boxes, CheckCircle2, Clapperboard, Landmark, PackageSearch, Store } from "lucide-react";
import { adminCtx, call, type Overview, type Reconciliation } from "@/modules/admin/pg";
import { formatINR, formatINRExact } from "@/lib/money";
import { AreaChart, HBars } from "@/components/charts";
import { Flash } from "@/components/flash";
import { PageHeader, Stat } from "@/components/ui";
import { cn } from "@/lib/utils";

const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Executive overview for a real marketplace. Every number is a query over order, payment, settlement and ledger records as of the time shown. */
export async function RealAdminOverview({ sp }: { sp: Record<string, string> }) {
  const ctx = await adminCtx("/admin");
  const [o, rec] = await Promise.all([call<Overview>(ctx, "admin_overview"), call<Reconciliation>(ctx, "admin_reconciliation")]);
  const bad = rec.checks.filter((c) => Number(c.bad) > 0);
  const orders = Object.entries(o.orders ?? {}).reduce((a, [, n]) => a + Number(n), 0);
  const queue: { href: string; label: string; n: number; icon: typeof Store; tone: string }[] = [
    { href: "/admin/sellers", label: "Shops waiting for approval", n: o.pending_shops, icon: Store, tone: "field-sun" },
    { href: "/admin/products", label: "Products in review", n: o.pending_products, icon: Boxes, tone: "field-sun" },
    { href: "/admin/reels", label: "Reels to moderate", n: o.pending_reels, icon: Clapperboard, tone: "field-sun" },
    { href: "/admin/orders?exception=any", label: "Orders with an exception", n: o.exceptions, icon: PackageSearch, tone: "field-gulabi" },
    { href: "/admin/settlements", label: "Open settlements", n: o.open_settlements.count, icon: Landmark, tone: "field-peacock" },
  ];
  const attention = queue.filter((q) => q.n > 0);
  return (
    <div className="space-y-10">
      <Flash sp={sp} />
      <PageHeader title="Executive overview" sub={`Figures as of ${when(o.as_of)}. Revenue counts paid orders that were not cancelled or refunded.`} />

      <section aria-labelledby="att" className="space-y-3">
        <h2 id="att" className="font-display text-2xl">{attention.length ? "Needs your attention" : "All clear"}</h2>
        {attention.length === 0 ? <p className="text-sm text-muted">No shops, products, reels, order exceptions or settlements are waiting.</p> : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{attention.map((q) => (
            <li key={q.href}><Link href={q.href} className={cn("flex items-center gap-4 rounded-xl border-2 border-ink p-4 transition hover:-translate-y-0.5", q.tone)}><q.icon className="size-6 shrink-0" aria-hidden /><span><span className="font-display block text-3xl leading-none tabular-nums">{q.n}</span><span className="text-sm font-semibold">{q.label}</span></span></Link></li>))}</ul>)}
        {o.stock_alerts > 0 && <p className="text-sm text-muted">{o.stock_alerts} live product{o.stock_alerts === 1 ? " is" : "s are"} at or below its low-stock level across all shops.</p>}
      </section>

      <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sales (GMV)" value={formatINR(o.gmv)} hint={`${orders} orders in all`} />
        <Stat label="Commission earned" value={formatINR(o.commission)} hint={o.gmv ? `${((o.commission / o.gmv) * 100).toFixed(1)}% of sales (blended)` : undefined} tone="ok" />
        <Stat label="Refunded to customers" value={formatINR(o.refunded)} tone={o.refunded ? "warn" : undefined} />
        <Stat label="Customers who have paid" value={o.customers} hint={`${o.sellers?.active ?? 0} active shops`} />
      </section>

      <section aria-labelledby="sales" className="space-y-3">
        <h2 id="sales" className="font-display text-2xl">Sales, last 14 days</h2>
        <AreaChart data={o.series.map((s) => ({ label: new Date(s.day).toLocaleDateString("en-IN", { day: "numeric", month: "short" }), value: s.gmv }))} label="Daily sales" />
        <p className="text-xs text-muted">Orders placed per day, by their creation date. Days with no orders show as zero.</p>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="top" className="space-y-3">
          <h2 id="top" className="font-display text-2xl">Top shops by sales</h2>
          {o.top_sellers.length ? <HBars data={o.top_sellers.map((s) => ({ label: s.name, value: s.gmv, sub: `${s.orders} order${s.orders === 1 ? "" : "s"}` }))} /> : <p className="text-sm text-muted">No paid orders yet.</p>}
        </section>
        <section aria-labelledby="orders-by" className="space-y-3">
          <h2 id="orders-by" className="font-display text-2xl">Orders by status</h2>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface text-sm">
            {Object.entries(o.orders ?? {}).sort((a, b) => Number(b[1]) - Number(a[1])).map(([k, n]) => <li key={k} className="flex justify-between px-4 py-2.5"><Link href={`/admin/orders?status=${k}`} className="font-semibold capitalize underline-offset-4 hover:underline">{k.replace("_", " ")}</Link><span className="tabular-nums">{n}</span></li>)}
            {!orders && <li className="px-4 py-3 text-muted">No orders yet.</li>}
          </ul>
        </section>
      </div>

      <section aria-labelledby="books" className={cn("rounded-xl border-2 p-5", bad.length ? "border-bad" : "border-ink")}>
        <h2 id="books" className="flex items-center gap-2 font-display text-2xl">{bad.length ? <AlertTriangle className="size-6 text-bad" aria-hidden /> : <CheckCircle2 className="size-6 text-ok" aria-hidden />}{bad.length ? `${bad.length} reconciliation check${bad.length === 1 ? "" : "s"} failing` : "The books reconcile"}</h2>
        <p className="mt-1 text-sm text-muted">{rec.checks.length} independent checks of the ledger against orders, payments, refunds and settlements, run just now.{" "}
          <Link href="/admin/ledger" className="font-semibold underline underline-offset-4">Open the ledger</Link></p>
        {bad.length > 0 && <ul className="mt-3 space-y-1 text-sm">{bad.map((b) => <li key={b.check} className="text-bad">{b.check}: {b.bad} record{Number(b.bad) === 1 ? "" : "s"} disagree</li>)}</ul>}
        <p className="mt-3 text-xs text-muted">Open settlements: {o.open_settlements.count} ({formatINRExact(o.open_settlements.amount)}).</p>
      </section>
    </div>
  );
}
