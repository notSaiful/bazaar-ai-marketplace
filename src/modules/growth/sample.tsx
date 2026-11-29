"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Card } from "@/components/ui";
import { cn } from "@/lib/utils";

const TABS = [["strategy", "Strategy"], ["creatives", "Creatives"], ["page", "Landing page"], ["results", "Results"]] as const;
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * A read-only walk through Growth Studio with SAMPLE data, shown only where there is no database (the hosted preview). Real campaigns
 * are written to PostgreSQL by real signed-in sellers and measured from real orders; nothing here is stored or measured.
 */
export function GrowthSample({ productId }: { productId?: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("strategy");
  return (
    <div className="space-y-6">
      <div role="note" className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">
        <Badge tone="warn">Sample data</Badge>
        <span>This is a guided example of Growth Studio. Creating and measuring real campaigns needs a signed-in seller account and the PostgreSQL database, which this public preview does not have. <Link href="/preview#growth" className="underline">What works where</Link></span>
      </div>
      <Card className="space-y-1 p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><div className="text-lg font-semibold">Diwali lights</div><div className="text-sm text-muted">Goal: sell more · Channel: Instagram · Budget ₹5,000 · Promotes: Brass Diya Set of 6</div></div><div className="flex gap-2"><Badge tone="accent">Strategy: sample</Badge><Badge>Page: draft</Badge></div></div>
      </Card>
      <div role="tablist" aria-label="Campaign sections" className="flex gap-1 border-b border-line">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("-mb-px border-b-2 px-4 py-2.5 text-sm transition", tab === k ? "border-accent font-medium" : "border-transparent text-muted hover:text-fg")}>{l}</button>)}
      </div>
      {tab === "strategy" && (
        <div className="grid gap-4 lg:grid-cols-2" role="tabpanel">
          <Card className="space-y-2 p-5"><h3 className="font-semibold">Who it is for</h3><p className="text-sm text-muted">Gift shoppers in Pune and Mumbai, aged 25–45, buying festive decor for family. They compare on price and delivery date, and trust handmade over mass-produced.</p><h3 className="pt-2 font-semibold">Positioning</h3><p className="text-sm text-muted">Hand-finished brass from Moradabad, delivered before Diwali. Gift-ready, with a care card.</p></Card>
          <Card className="space-y-2 p-5"><h3 className="font-semibold">Three messages</h3><ol className="list-decimal space-y-1 pl-5 text-sm text-muted"><li>Made by hand in Moradabad: every diya is different.</li><li>Arrives before Diwali, or your money back.</li><li>A set of 6 that is already gift-wrapped.</li></ol></Card>
          <Card className="space-y-2 p-5 lg:col-span-2"><h3 className="font-semibold">Seven-day plan</h3><ul className="grid gap-2 text-sm text-muted sm:grid-cols-2 lg:grid-cols-4">{["Mon: reel, lighting the set at dusk", "Tue: carousel, how it is made", "Wed: customer photo, repost", "Thu: offer post, free gift wrap", "Fri: story countdown to the delivery cut-off", "Sat: reel, table styling ideas", "Sun: last-chance reminder"].map((d) => <li key={d} className="rounded-lg bg-surface2 p-3">{d}</li>)}</ul></Card>
        </div>)}
      {tab === "creatives" && (
        <div className="grid gap-4 lg:grid-cols-2" role="tabpanel">
          {[["Caption A", "Light up Diwali the handmade way. 🪔 Set of 6 brass diyas, hand-finished in Moradabad and gift-wrapped. Order by 28 Oct for delivery before the festival.", "#diwali #brassdiya #handmade"], ["Caption B", "Six diyas. Six small hours of craft each. Your table deserves better than mass-produced. Link in bio.", "#festivedecor #madeinindia"]].map(([t, c, h]) => (
            <Card key={t} className="space-y-2 p-5"><div className="flex items-center justify-between"><h3 className="font-semibold">{t}</h3><Badge>draft, not posted</Badge></div><p className="text-sm">{c}</p><p className="text-xs text-muted">{h}</p></Card>))}
          <Card className="space-y-3 p-5 lg:col-span-2"><div className="flex items-center justify-between"><h3 className="font-semibold">Reel storyboard</h3><Badge tone="warn">storyboard, not a video</Badge></div>
            <ol className="grid gap-2 text-sm text-muted sm:grid-cols-5">{["Close-up of the unlit set", "A hand lights the first diya", "Pan across the glowing table", "Gift-wrapped box on a doorstep", "Product and ‘Order by 28 Oct’"].map((s, i) => <li key={s} className="rounded-lg bg-surface2 p-3"><span className="block text-xs font-medium text-fg">Scene {i + 1}</span>{s}</li>)}</ol>
            <p className="text-xs text-muted">A storyboard is a plan. Turning it into a video needs a video provider that is connected on the real build; none is connected here.</p></Card>
        </div>)}
      {tab === "page" && (
        <div role="tabpanel"><Card className="space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Landing page</h3><Badge>draft</Badge></div>
          <p className="text-sm text-muted">A one-page offer that sells through the normal marketplace checkout, so payment, stock and orders stay in one place. It is a draft until the seller publishes it.</p>
          <div className="rounded-xl border border-line bg-surface2 p-6 text-center"><div className="text-2xl font-semibold">Light up Diwali, the handmade way</div><div className="mx-auto mt-2 max-w-md text-sm text-muted">Set of 6 brass diyas, hand-finished in Moradabad. Gift-wrapped. Delivered before the festival.</div><div className="mt-4 text-xl font-semibold tabular-nums">{inr(699)}</div></div>
          <div className="flex flex-wrap gap-2"><Link href="/c/sample" className="inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-fg">Open the full sample page</Link>{productId && <Link href={`/product/${productId}`} className="inline-flex h-9 items-center rounded-lg border border-line px-3.5 text-sm hover:bg-surface2">See the product it sells</Link>}</div></Card></div>)}
      {tab === "results" && (
        <div className="space-y-4" role="tabpanel">
          <div className="grid gap-3 sm:grid-cols-4">{[["Page views", "1,240", "measured"], ["Clicks to checkout", "310", "measured"], ["Orders", "38", "measured"], ["Revenue", inr(26562), "measured"]].map(([l, n, s]) => <Card key={l} className="p-4"><div className="text-sm text-muted">{l}</div><div className="text-2xl font-semibold tabular-nums">{n}</div><div className="text-xs text-muted">{s} (sample)</div></Card>)}</div>
          <Card className="space-y-2 p-5"><h3 className="font-semibold">How trustworthy is each number?</h3><ul className="space-y-1 text-sm text-muted"><li><Badge tone="ok">measured</Badge> Views, clicks and orders come from this page and real paid orders.</li><li><Badge tone="warn">seller-reported</Badge> Ad spend and reach typed in by the seller are labelled as such.</li><li><Badge>unavailable</Badge> Return on ad spend shows as unavailable until spend is recorded, never as a guess.</li></ul></Card>
        </div>)}
    </div>
  );
}
