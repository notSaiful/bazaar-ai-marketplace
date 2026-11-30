import { Badge, Card, EmptyState, btn } from "@/components/ui";
import { formatINRExact } from "@/lib/money";
import type { CouponRow } from "@/modules/promotions/pg";
import { toggleCouponAction } from "@/app/promotions-actions";
import { CouponForm } from "./coupon-form";

const when = (d: string) => new Date(d).toLocaleDateString("en-IN", { dateStyle: "medium" });
const describeOffer = (c: CouponRow) => (c.kind === "percent" ? `${(c.value / 100).toFixed(c.value % 100 ? 1 : 0)}% off${c.max_discount ? `, up to ${formatINRExact(c.max_discount)}` : ""}` : `${formatINRExact(c.value)} off`) + (c.min_order ? `, minimum ${formatINRExact(c.min_order)}` : "");
function state(c: CouponRow): ["ok" | "warn" | "neutral" | "bad", string] {
  const now = Date.now();
  if (!c.active) return ["neutral", "Inactive"];
  if (new Date(c.starts_at).getTime() > now) return ["warn", "Scheduled"];
  if (c.ends_at && new Date(c.ends_at).getTime() <= now) return ["bad", "Expired"];
  if (c.total_limit && c.redemptions >= c.total_limit) return ["bad", "Fully used"];
  return ["ok", "Live"];
}

/** Coupon list, redemption history and creation, for the platform (administrators) or for one shop. */
export function PromotionsManager({ scope, coupons, categories, products }: { scope: "platform" | "shop"; coupons: CouponRow[]; categories: { slug: string; name: string }[]; products: { id: string; title: string }[] }) {
  return (
    <div className="space-y-8">
      <Card className="space-y-4 border-2 border-ink p-5"><h2 className="font-display text-2xl">New coupon</h2><CouponForm scope={scope} categories={categories} products={products} /></Card>
      <section aria-labelledby="cl" className="space-y-3"><h2 id="cl" className="font-display text-2xl">Coupons</h2>
        {!coupons.length ? <EmptyState emoji="🏷️" title="No coupons yet" hint="Create one above. Shoppers enter the code in their basket." /> : (
          <ul className="space-y-3">{coupons.map((c) => { const [tone, label] = state(c); return (
            <li key={c.id}><Card className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><div className="flex flex-wrap items-center gap-2"><span className="rounded bg-ink px-2 py-0.5 font-mono text-sm font-bold text-ink-fg">{c.code}</span><Badge tone={tone}>{label}</Badge></div><p className="mt-1 text-sm font-semibold">{c.title}</p><p className="text-sm text-muted">{describeOffer(c)}</p></div>
                <form action={toggleCouponAction}><input type="hidden" name="scope" value={scope} /><input type="hidden" name="id" value={c.id} /><input type="hidden" name="active" value={c.active ? "0" : "1"} /><button className={btn("outline", "sm")}>{c.active ? "Deactivate" : "Activate"}</button></form>
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-xs text-muted sm:grid-cols-4">
                <div><dt className="inline">Runs </dt><dd className="inline text-fg">{when(c.starts_at)}{c.ends_at ? ` to ${when(c.ends_at)}` : " onwards"}</dd></div>
                <div><dt className="inline">Used </dt><dd className="inline text-fg tabular-nums">{c.redemptions}{c.total_limit ? ` of ${c.total_limit}` : ""}, {c.per_customer_limit} per customer</dd></div>
                <div><dt className="inline">Discount given </dt><dd className="inline text-fg tabular-nums">{formatINRExact(c.discount_given)}</dd></div>
                <div><dt className="inline">Applies to </dt><dd className="inline text-fg">{c.categories.length ? c.categories.join(", ") : c.product_count ? `${c.product_count} products` : "everything eligible"}</dd></div>
              </dl>
              {c.recent.length > 0 && <details className="text-xs text-muted"><summary className="cursor-pointer">Redemption history</summary><ul className="mt-1 space-y-0.5">{c.recent.map((r, i) => <li key={i}>{new Date(r.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · checkout {r.group} · {formatINRExact(r.discount)} · {r.status}</li>)}</ul></details>}
            </Card></li>); })}</ul>)}
      </section>
    </div>
  );
}
