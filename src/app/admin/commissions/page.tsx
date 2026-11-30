import { authMode } from "@/lib/auth/config";
import { adminCtx, call, categoryOptions, rules, shopOptions } from "@/modules/admin/pg";
import { formatINR } from "@/lib/money";
import { Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { TD, TH } from "@/components/admin/list-ui";
import { commissionRuleAction } from "../finance-actions";

export const metadata = { title: "Commissions" };
const SCOPE: Record<string, string> = { platform: "Whole platform", category: "Category", vendor: "Shop", vendor_category: "Shop and category" };
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Commission rules: what applies today, what is scheduled, the full history, and what the marketplace actually earned. Rules are append-only and never change an existing order. */
export default async function Commissions({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Commissions" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Commission rules with effective dates, per-shop and per-category rates and an append-only history run on real accounts (PostgreSQL). The labelled demo uses one fixed platform rate.</p></div>;
  const ctx = await adminCtx("/admin/commissions");
  const [list, shops, cats, report] = await Promise.all([rules(ctx), shopOptions(ctx), categoryOptions(ctx), call<{ by_month: { month: string; gmv: number; commission: number; orders: number }[]; by_category: { category: string; gmv: number; commission: number; effective_bps: number }[] }>(ctx, "admin_commission_report", 6)]);
  return (
    <div className="space-y-8">
      <PageHeader title="Commissions" sub="The most specific rule in force on the day of purchase applies: shop and category, then shop, then category, then the platform rate." />
      <Flash sp={sp} />
      <Card className="space-y-4 border-2 border-ink p-5">
        <h2 className="font-display text-2xl">Add a rule</h2>
        <form action={commissionRuleAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm"><span className="mb-1 block font-semibold">Applies to</span><select name="scope" className={inputCls} defaultValue="category">{Object.entries(SCOPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Shop <span className="font-normal text-muted">(shop rules)</span></span><select name="vendor" className={inputCls} defaultValue=""><option value="">None</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Category <span className="font-normal text-muted">(category rules)</span></span><select name="category" className={inputCls} defaultValue=""><option value="">None</option>{cats.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Commission (%)</span><input name="pct" type="number" step="0.01" min="0" max="30" required className={inputCls} placeholder="12.5" /></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Effective from <span className="font-normal text-muted">(blank = now)</span></span><input name="effective" type="datetime-local" className={inputCls} /></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">Note</span><input name="note" maxLength={200} className={inputCls} placeholder="Why this rate" /></label>
          <div className="sm:col-span-2 lg:col-span-3"><button className={btn("primary", "lg")}>Add rule</button><p className="mt-2 text-xs text-muted">Rules are never edited or deleted. To change a rate, add a rule with a later date. Orders already placed keep the rate they were bought at.</p></div>
        </form>
      </Card>

      <section aria-labelledby="hist" className="space-y-3"><h2 id="hist" className="font-display text-2xl">Rules and history</h2>
        {!list.length ? <EmptyState emoji="%" title="No rules" /> : (
          <Card className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><caption className="sr-only">Commission rules, newest first</caption>
            <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Applies to</th><th className={`${TH} text-right`}>Rate</th><th className={TH}>Effective from</th><th className={TH}>Status</th><th className={TH}>Note</th></tr></thead>
            <tbody className="divide-y divide-line">{list.map((r) => <tr key={r.id}><td className={TD}>{SCOPE[r.scope]}{r.vendor ? `: ${r.vendor}` : ""}{r.category ? `: ${r.category}` : ""}</td><td className={`${TD} text-right font-semibold tabular-nums`}>{pct(r.bps)}</td><td className={`${TD} text-xs`}>{when(r.effective_from)}</td><td className={TD}>{r.in_force ? <span className="text-ok">In force</span> : <span className="font-semibold text-warn">Scheduled</span>}</td><td className={`${TD} text-muted`}>{r.note}</td></tr>)}</tbody></table></Card>)}
        <p className="text-xs text-muted">&ldquo;In force&rdquo; means the date has passed; a more specific or later rule may still take priority for a given order.</p>
      </section>

      <section aria-labelledby="earn" className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-3"><h2 id="earn" className="font-display text-2xl">Earned by month</h2>
          {report.by_month.length ? <Card className="overflow-x-auto"><table className="w-full text-sm"><thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Month</th><th className={`${TH} text-right`}>Sales</th><th className={`${TH} text-right`}>Commission</th><th className={`${TH} text-right`}>Orders</th></tr></thead><tbody className="divide-y divide-line">{report.by_month.map((m) => <tr key={m.month}><td className={TD}>{m.month}</td><td className={`${TD} text-right tabular-nums`}>{formatINR(m.gmv)}</td><td className={`${TD} text-right tabular-nums`}>{formatINR(m.commission)}</td><td className={`${TD} text-right tabular-nums`}>{m.orders}</td></tr>)}</tbody></table></Card> : <p className="text-sm text-muted">No paid orders yet.</p>}</div>
        <div className="space-y-3"><h2 className="font-display text-2xl">By category (rate actually charged)</h2>
          {report.by_category.length ? <Card className="overflow-x-auto"><table className="w-full text-sm"><thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Category</th><th className={`${TH} text-right`}>Sales</th><th className={`${TH} text-right`}>Commission</th><th className={`${TH} text-right`}>Effective rate</th></tr></thead><tbody className="divide-y divide-line">{report.by_category.map((c) => <tr key={c.category}><td className={`${TD} capitalize`}>{c.category}</td><td className={`${TD} text-right tabular-nums`}>{formatINR(c.gmv)}</td><td className={`${TD} text-right tabular-nums`}>{formatINR(c.commission)}</td><td className={`${TD} text-right tabular-nums`}>{pct(c.effective_bps)}</td></tr>)}</tbody></table></Card> : <p className="text-sm text-muted">No paid orders yet.</p>}</div>
      </section>
    </div>
  );
}
