import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSql } from "@/lib/pg";
import { getPublishedFunnel } from "@/modules/growth/repo";
import { TrackVisit } from "./track";
import { Card, btn, inputCls } from "@/components/ui";
import { formatINR } from "@/lib/money";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const sql = getSql(); const f = sql ? await getPublishedFunnel(sql, (await params).slug) : null;
  return { title: f ? `${f.title} · ${f.shop.name}` : "Page not found", robots: { index: false } };
}

export default async function Landing({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { slug } = await params; const q = await searchParams;
  const sql = getSql();
  const f = sql ? await getPublishedFunnel(sql, slug) : null;
  if (!f) notFound();
  const utm = Object.entries(q).filter(([k, v]) => k.startsWith("utm_") && v) as [string, string][];
  const hero = f.sections.find((s) => s.type === "hero");
  return (
    <div className="mx-auto max-w-3xl space-y-10">
      <TrackVisit funnelId={f.id} />
      <header className="space-y-3 pt-4"><p className="text-sm text-muted">{f.shop.name}{f.shop.city ? ` · ${f.shop.city}` : ""}</p><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{hero?.heading ?? f.title}</h1>{hero?.body && <p className="text-lg text-muted">{hero.body}</p>}</header>
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      {f.sections.filter((s) => s !== hero).map((s, i) => s.type === "products" ? (
        <section key={i} id="buy" className="space-y-4">
          <h2 className="text-xl font-semibold">{s.heading}</h2>
          {!f.products.length ? <p className="text-muted">These products are not available right now.</p> : (
            <form action="/api/growth/checkout" method="post" className="space-y-5">
              <input type="hidden" name="slug" value={f.slug} />
              {utm.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <div className="space-y-2">{f.products.map((p, idx) => (
                <label key={p.id} className={`flex items-center gap-3 rounded-xl border border-line p-4 ${p.stock <= 0 ? "opacity-50" : "cursor-pointer hover:border-accent"}`}>
                  <input type="radio" name="product" value={p.id} required disabled={p.stock <= 0} defaultChecked={idx === 0 && p.stock > 0} />
                  <span className="flex-1 font-medium">{p.title}</span>
                  <span className="text-sm text-muted">{p.stock <= 0 ? "Sold out" : p.stock <= 5 ? `Only ${p.stock} left` : ""}</span>
                  <span className="font-semibold tabular-nums">{formatINR(p.price_paise)}</span>
                </label>))}</div>
              <Card className="grid gap-3 p-5 sm:grid-cols-2">
                <label className="text-sm"><span className="mb-1 block text-muted">Quantity</span><input name="qty" type="number" min="1" max="10" defaultValue="1" className={inputCls} /></label>
                <label className="text-sm"><span className="mb-1 block text-muted">Your name</span><input name="name" required autoComplete="name" className={inputCls} /></label>
                <label className="text-sm"><span className="mb-1 block text-muted">Phone (10 digits)</span><input name="phone" required inputMode="numeric" pattern="\d{10}" autoComplete="tel" className={inputCls} /></label>
                <label className="text-sm"><span className="mb-1 block text-muted">Pincode</span><input name="pincode" required inputMode="numeric" pattern="\d{6}" autoComplete="postal-code" className={inputCls} /></label>
                <label className="text-sm sm:col-span-2"><span className="mb-1 block text-muted">Address</span><input name="address" required autoComplete="street-address" className={inputCls} /></label>
                <label className="text-sm sm:col-span-2"><span className="mb-1 block text-muted">City</span><input name="city" required autoComplete="address-level2" className={inputCls} /></label>
              </Card>
              <button className={btn("primary", "lg") + " w-full sm:w-auto"}>Continue to payment</button>
              <p className="text-xs text-muted">You pay through the Bazaar checkout. Price and stock are confirmed by the marketplace, not by this page.</p>
            </form>)}
        </section>) : (
        <section key={i} className="space-y-2"><h2 className="text-xl font-semibold">{s.heading}</h2><p className="text-muted">{s.body}</p></section>))}
      <section id="updates" className="space-y-3 border-t border-line pt-8">
        <h2 className="text-lg font-semibold">Get updates from {f.shop.name}</h2>
        {q.lead && <p role="status" className="text-sm text-ok">Thanks, you are on the list.</p>}
        <form action="/api/growth/lead" method="post" className="space-y-3">
          <input type="hidden" name="slug" value={f.slug} />
          <input name="email" type="email" required placeholder="you@example.com" className={inputCls} aria-label="Email" />
          <label className="flex items-start gap-2 text-sm text-muted"><input type="checkbox" name="consent" required className="mt-1" /><span>I agree that {f.shop.name} may email me about this collection and I can unsubscribe at any time.</span></label>
          <button className={btn("outline")}>Notify me</button>
        </form>
      </section>
    </div>
  );
}
