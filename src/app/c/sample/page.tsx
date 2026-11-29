import Link from "next/link";
import type { Metadata } from "next";
import { getCatalogue } from "@/modules/catalogue";
import { Badge, btn } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata: Metadata = { title: "Sample landing page", robots: { index: false } };

/** What a seller's published campaign page looks like. A sample: real pages are stored per campaign in the database and measure their own visits. */
export default async function SampleLanding() {
  const p = (await (await getCatalogue()).liveProducts()).find((x) => /Brass Diya/.test(x.title));
  return (
    <div className="mx-auto max-w-2xl space-y-8 py-6 text-center">
      <div role="note" className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-2 text-sm"><Badge tone="warn">Sample page</Badge><span>Example of a Growth Studio landing page. <Link href="/seller/growth" className="underline">Back to Growth Studio</Link></span></div>
      <p className="text-sm font-medium uppercase tracking-widest text-muted">Diwali, delivered in time</p>
      <h1 className="text-4xl font-semibold tracking-tight">Light up Diwali, the handmade way</h1>
      <p className="mx-auto max-w-lg text-muted">Six brass diyas, hand-finished in Moradabad and gift-wrapped. Every one is a little different. Order by 28 October and it arrives before the festival.</p>
      {p && <div className="space-y-4"><div className="text-3xl font-semibold tabular-nums">{formatINR(p.price)}</div><Link href={`/product/${p.id}`} className={btn("primary", "lg")}>Buy {p.title}</Link><p className="text-xs text-muted">Checkout is the normal marketplace checkout: one payment, stock and orders in one place.</p></div>}
      <ul className="grid gap-3 text-left text-sm sm:grid-cols-3">{["Hand-finished in Moradabad", "Gift-wrapped with a care card", "Delivered before Diwali or refunded"].map((t) => <li key={t} className="rounded-xl border border-line p-4">{t}</li>)}</ul>
    </div>
  );
}
