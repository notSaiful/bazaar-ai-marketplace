"use client";
import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { btn, inputCls } from "@/components/ui";
import { saveCouponAction, type CouponFormState } from "@/app/promotions-actions";

/** Create a coupon. Validation happens in the database; every field's message comes back together. */
export function CouponForm({ scope, categories, products }: { scope: "platform" | "shop"; categories: { slug: string; name: string }[]; products: { id: string; title: string }[] }) {
  const [state, action, pending] = useActionState<CouponFormState, FormData>(saveCouponAction, {});
  const [kind, setKind] = useState("percent");
  const f = state.fields ?? {};
  const err = (k: string) => f[k] && <p role="alert" className="mt-1 text-xs text-bad">{f[k]}</p>;
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <input type="hidden" name="scope" value={scope} />
      {state.error && !state.fields && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad sm:col-span-2 lg:col-span-3">{state.error}</p>}
      <label className="text-sm"><span className="mb-1 block font-semibold">Code</span><input name="code" required minLength={4} maxLength={20} placeholder="FESTIVE10" className={`${inputCls} uppercase`} autoCapitalize="characters" />{err("code")}</label>
      <label className="text-sm lg:col-span-2"><span className="mb-1 block font-semibold">Name shoppers see</span><input name="title" required maxLength={80} placeholder="Festival offer: 10% off" className={inputCls} />{err("title")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Type</span><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls}><option value="percent">Percentage off</option><option value="fixed">Fixed amount off</option></select></label>
      <label className="text-sm"><span className="mb-1 block font-semibold">{kind === "percent" ? "Percentage (1 to 90)" : "Amount (₹)"}</span><input name="amount" type="number" step="0.01" min="0.01" required className={inputCls} />{err("value")}</label>
      {kind === "percent" && <label className="text-sm"><span className="mb-1 block font-semibold">Maximum discount (₹, optional)</span><input name="max" type="number" step="0.01" min="0" className={inputCls} />{err("max_discount_paise")}</label>}
      <label className="text-sm"><span className="mb-1 block font-semibold">Minimum order (₹, eligible items)</span><input name="min" type="number" step="0.01" min="0" className={inputCls} /></label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Starts (blank = now)</span><input name="starts" type="datetime-local" className={inputCls} /></label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Ends (blank = no end)</span><input name="ends" type="datetime-local" className={inputCls} />{err("ends_at")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Total uses (blank = unlimited)</span><input name="total_limit" type="number" min="1" className={inputCls} />{err("total_limit")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Uses per customer</span><input name="per_customer" type="number" min="1" defaultValue={1} className={inputCls} />{err("per_customer_limit")}</label>
      <fieldset className="sm:col-span-2 lg:col-span-3"><legend className="mb-1 text-sm font-semibold">Only these categories <span className="font-normal text-muted">(none ticked = all)</span></legend>
        <div className="flex flex-wrap gap-2">{categories.map((c) => <label key={c.slug} className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-line px-3 text-sm has-[:checked]:border-ink has-[:checked]:bg-sun has-[:checked]:font-semibold has-[:checked]:text-sun-fg"><input type="checkbox" name="categories" value={c.slug} className="sr-only" />{c.name}</label>)}</div>{err("categories")}</fieldset>
      {products.length > 0 && <fieldset className="sm:col-span-2 lg:col-span-3"><legend className="mb-1 text-sm font-semibold">Only these products <span className="font-normal text-muted">(none ticked = all your products)</span></legend>
        <ul className="grid max-h-48 gap-1 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2">{products.map((p) => <li key={p.id}><label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-surface2"><input type="checkbox" name="products" value={p.id} className="size-4" /><span className="truncate">{p.title}</span></label></li>)}</ul>{err("product_ids")}</fieldset>}
      <div className="sm:col-span-2 lg:col-span-3"><button disabled={pending} className={btn("primary", "lg")}>{pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Create coupon</button>
        <p className="mt-2 text-xs text-muted">{scope === "platform" ? "A platform coupon is paid for by the marketplace: sellers still receive their full payout." : "A shop coupon only discounts your own items and is paid for by your shop: your commission is charged on the discounted price."} One coupon applies per checkout; coupons do not stack.</p></div>
    </form>
  );
}
