import Link from "next/link";
import type { Metadata } from "next";
import { growthContext } from "@/modules/growth/session";
import { getCatalogue } from "@/modules/catalogue";
import { GrowthSample } from "@/modules/growth/sample";
import { listCampaigns } from "@/modules/growth/repo";
import { createCampaignAction } from "./actions";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata: Metadata = { title: "Growth Studio" };

export default async function Growth({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const { err } = await searchParams;
  const c = await growthContext();
  if (c.status === "no_db") {
    // No database (the hosted preview): show a clearly labelled sample instead of a dead end.
    const cat = await getCatalogue(); const diya = (await cat.liveProducts()).find((p) => /Brass Diya/.test(p.title));
    return (<div className="space-y-8"><PageHeader title="Growth Studio" sub="Plan a campaign from your products, publish a page that sells through the marketplace checkout, and see what it earned." /><GrowthSample productId={diya?.id} /></div>);
  }
  if (c.status !== "ok") return <EmptyState emoji="🏪" title="Choose an active shop" hint="Switch to Selling and pick a shop that exists in the database." />;
  const [campaigns, products] = await Promise.all([
    listCampaigns(c.sql, c.vendorId),
    c.sql.query<{ id: string; title: string; price_paise: number; stock: number }>("select id, title, price_paise::float8 as price_paise, stock from products where vendor_id = $1::uuid and status = 'live' order by title", [c.vendorId]),
  ]);
  return (
    <div className="space-y-8">
      <PageHeader title="Growth Studio" sub="Plan a campaign from your real products, publish a page that sells through the marketplace checkout, and see what it earned." />
      {err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{err}</p>}
      {!campaigns.length ? <EmptyState emoji="📣" title="No campaigns yet" hint="Create your first one below." /> : (
        <ul className="space-y-3">{campaigns.map((x) => (
          <li key={x.id}><Link href={`/seller/growth/${x.id}`}><Card className="flex flex-wrap items-center justify-between gap-3 p-4 transition hover:border-accent">
            <div><div className="font-medium">{x.name}</div><div className="text-xs text-muted">{x.objective} · {x.channel} · {x.products} product{x.products === 1 ? "" : "s"}{x.budget_paise ? ` · budget ${formatINR(x.budget_paise)}` : ""}</div></div>
            <div className="flex gap-2">{x.ai_meta && "provider" in x.ai_meta ? <Badge tone={x.ai_meta.mocked ? "warn" : "accent"}>{x.ai_meta.mocked ? "sample strategy" : "AI strategy"}</Badge> : <Badge>no strategy</Badge>}<Badge tone={x.status === "active" ? "ok" : "neutral"}>{x.status}</Badge></div>
          </Card></Link></li>))}</ul>
      )}
      <Card className="p-6">
        <h2 className="mb-4 text-base font-semibold">New campaign</h2>
        {!products.length ? <p className="text-sm text-muted">Publish at least one product first.</p> : (
          <form action={createCampaignAction} className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm sm:col-span-2"><span className="mb-1 block text-muted">Name</span><input name="name" required minLength={2} maxLength={120} className={inputCls} placeholder="Diwali lights" /></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Goal</span><select name="objective" className={inputCls}><option value="sales">Sell more</option><option value="launch">Launch something new</option><option value="clearance">Clear stock</option><option value="awareness">Be discovered</option></select></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Where you will post</span><select name="channel" className={inputCls}>{["instagram", "facebook", "youtube", "whatsapp", "email", "other"].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Who is it for (optional)</span><input name="audience" maxLength={300} className={inputCls} placeholder="Gift shoppers in Pune" /></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Budget in ₹ (optional)</span><input name="budget" type="number" min="0" step="1" className={inputCls} /></label>
            <fieldset className="sm:col-span-2"><legend className="mb-2 text-sm text-muted">Products to promote</legend>
              <div className="grid gap-2 sm:grid-cols-2">{products.map((p) => <label key={p.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm"><input type="checkbox" name="products" value={p.id} /><span className="flex-1">{p.title}</span><span className="text-xs text-muted">{formatINR(p.price_paise)} · {p.stock} in stock</span></label>)}</div></fieldset>
            <div className="sm:col-span-2"><button className={btn("primary")}>Create campaign</button></div>
          </form>)}
      </Card>
    </div>
  );
}
