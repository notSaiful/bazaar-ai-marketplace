"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Loader2 } from "lucide-react";
import { CartLines, setCoupon, useCart, useCouponCode, usePricedCart, type PricedCartDTO } from "./cart";
import { btn, inputCls, Skeleton } from "./ui";
import { useT } from "./lang";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";

/** Basket, Address, Pay, Done: where you are in the purchase. Steps before the current one are marked done. */
export function CheckoutSteps({ current }: { current: 0 | 1 | 2 | 3 }) {
  const t = useT();
  const steps = ["checkout.step.cart", "checkout.step.address", "checkout.step.pay", "checkout.step.done"];
  return (
    <nav aria-label={t("checkout.steps.aria")} className="max-w-2xl">
      <ol className="flex items-center gap-2">
        {steps.map((k, i) => (
          <li key={k} aria-current={i === current ? "step" : undefined} className="flex flex-1 items-center gap-2 last:flex-none">
            <span className={cn("grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-bold tabular-nums", i < current && "border-accent bg-accent text-accent-fg", i === current && "border-ink bg-sun text-sun-fg", i > current && "border-line text-muted")}>{i < current ? <Check className="size-4" aria-hidden /> : i + 1}</span>
            <span className={cn("text-sm font-semibold", i > current && "text-muted", i !== current && "hidden sm:inline")}>{t(k)}</span>
            {i < steps.length - 1 && <span aria-hidden className={cn("h-0.5 flex-1", i < current ? "bg-accent" : "bg-line")} />}
          </li>))}
      </ol>
    </nav>
  );
}

/** "Have a code?": one coupon per checkout. The server shows exactly what it does to this basket, or why it cannot be used. */
function CouponBox({ data }: { data: PricedCartDTO }) {
  const t = useT();
  const entered = useCouponCode();
  const [draft, setDraft] = useState("");
  if (!data.couponsEnabled) return null;
  if (data.coupon) {
    return (
      <div className="mt-4 rounded-lg border border-white/30 p-3 text-sm" role="status">
        <div className="flex items-center justify-between gap-2"><span className="font-semibold">{data.coupon.code}</span><button type="button" onClick={() => setCoupon("")} className="text-xs underline underline-offset-4">{t("checkout.coupon.remove")}</button></div>
        <p className="mt-0.5 text-white/80">{data.coupon.title} · {t("checkout.coupon.saves", { amount: formatINR(data.discount ?? 0) })}</p>
      </div>);
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); const v = draft.trim().toUpperCase(); if (v) { setCoupon(v); setDraft(""); } }} className="mt-4">
      <label htmlFor="coupon" className="mb-1 block text-xs font-semibold text-white/85">{t("checkout.coupon.label")}</label>
      <div className="flex gap-2"><input id="coupon" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={24} autoCapitalize="characters" autoComplete="off" className="h-10 min-w-0 flex-1 rounded-full border-2 border-white/40 bg-transparent px-4 text-sm uppercase text-white placeholder:text-white/60 focus-visible:border-white" placeholder="FESTIVE10" />
        <button className="h-10 rounded-full bg-white px-4 text-sm font-semibold text-ink">{t("checkout.coupon.apply")}</button></div>
      {entered && data.couponError && <p role="alert" className="mt-2 text-xs font-semibold text-sun">{data.couponError} <button type="button" onClick={() => setCoupon("")} className="underline">{t("checkout.coupon.remove")}</button></p>}
    </form>
  );
}

/** The bill: per-maker lines, free delivery, one total. Sticky beside the basket and the address form. */
export function Bill({ data, action, compactItems }: { data: PricedCartDTO | null; action?: React.ReactNode; compactItems?: boolean }) {
  const t = useT();
  if (!data || !data.groups.length) return null;
  const n = data.groups.length;
  return (
    <aside aria-labelledby="bill-h" className="field-ink rounded-xl p-6 lg:sticky lg:top-28">
      <h2 id="bill-h" className="font-display text-2xl leading-none">{t("checkout.bill")}</h2>
      <p className="mt-1 text-sm text-white/75">{n > 1 ? t("checkout.bill.makers", { n }) : t("checkout.bill.maker")}</p>
      {compactItems && (
        <ul className="mt-4 space-y-2 border-t border-white/20 pt-4">
          {data.groups.flatMap((g) => g.lines).map((l) => (
            <li key={`${l.product.id}:${l.variant?.id ?? ""}`} className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate">{l.qty} × {l.product.title}</span><span className="shrink-0 tabular-nums">{formatINR(l.lineTotal)}</span></li>))}
        </ul>)}
      <dl className="mt-4 space-y-2 border-t border-white/20 pt-4 text-sm">
        {data.groups.map((g) => <div key={g.seller.id} className="flex justify-between gap-3"><dt className="min-w-0 truncate text-white/80">{g.seller.name}</dt><dd className="shrink-0 tabular-nums">{formatINR(g.subtotal)}</dd></div>)}
        {!!data.discount && <div className="flex justify-between"><dt className="text-white/80">{t("checkout.coupon.discount", { code: data.coupon?.code ?? "" })}</dt><dd className="font-semibold text-sun tabular-nums">−{formatINR(data.discount)}</dd></div>}
        <div className="flex justify-between"><dt className="text-white/80">{t("checkout.bill.delivery")}</dt><dd className="font-semibold text-sun">{t("checkout.bill.free")}</dd></div>
      </dl>
      <CouponBox data={data} />
      <div className="mt-4 flex items-baseline justify-between border-t border-white/20 pt-4"><span className="text-sm font-semibold">{t("checkout.total")}</span><span className="font-display text-4xl tabular-nums text-sun">{formatINR(data.total)}</span></div>
      {action && <div className="mt-5">{action}</div>}
      <p className="mt-4 text-xs leading-relaxed text-white/70">{t("checkout.bill.payOnce")}</p>
    </aside>
  );
}

export function CartPageClient() {
  const data = usePricedCart();
  const t = useT();
  const has = !!data && data.groups.length > 0;
  return (
    <div className="space-y-8">
      <CheckoutSteps current={0} />
      <div className={cn("grid items-start gap-8", has && "lg:grid-cols-[1fr_380px]")}>
        <div className={cn(!has && "mx-auto w-full max-w-2xl")}><CartLines /></div>
        {has && <Bill data={data} action={<Link href="/checkout" className={cn(btn("secondary", "lg"), "w-full")}>{t("checkout.checkout")}</Link>} />}
      </div>
    </div>
  );
}

export interface CheckoutDefaults { label?: string; name: string; phone: string; address: string; city: string; pincode: string }

export function CheckoutForm({ real = false, defaults, saved = [] }: { real?: boolean; defaults?: CheckoutDefaults; saved?: CheckoutDefaults[] } = {}) {
  const { lines } = useCart();
  const data = usePricedCart();
  const router = useRouter();
  const t = useT();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [a, setA] = useState<CheckoutDefaults>(defaults ?? { name: "Aarav Sharma", phone: "9876543210", address: "14, Baner Road", city: "Pune", pincode: "411045" });
  const pin = a.pincode;
  const set = (k: keyof CheckoutDefaults) => (e: React.ChangeEvent<HTMLInputElement>) => setA((v) => ({ ...v, [k]: e.target.value }));
  const pinBad = pin.length === 6 && (pin.startsWith("19") || pin.startsWith("79"));

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const r = await fetch("/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, lines, coupon: data?.coupon?.code }) });
    const j = await r.json();
    if (!r.ok) { setErr(j.error ?? t("checkout.form.startFailed")); setBusy(false); return; }
    router.push(`/pay/${j.groupId}`);
  }

  if (!data) return <Skeleton className="mx-auto h-80 max-w-xl" />;
  if (!data.groups.length) return <p className="text-center text-muted">{t("checkout.form.cartEmpty")} <Link className="text-accent underline" href="/search">{t("checkout.browse")}</Link></p>;
  const field = "mb-1 block text-sm font-semibold";
  const summary = t("checkout.form.summary", {
    items: t(data.count > 1 ? "checkout.form.items.many" : "checkout.form.items.one", { n: data.count }),
    from: t(data.groups.length > 1 ? "checkout.form.fromSellers.many" : "checkout.form.fromSellers.one", { n: data.groups.length }),
  });
  return (
    <div className="space-y-8">
    <CheckoutSteps current={1} />
    <div className="grid items-start gap-8 lg:grid-cols-[1fr_380px]">
    <form id="checkout-form" onSubmit={submit} className="space-y-6">
      <h2 className="font-display text-3xl leading-none">{t("checkout.form.deliverTo")}</h2>
      {real && saved.length > 0 && (
        <fieldset><legend className="mb-2 text-sm text-muted">Deliver to</legend>
          <div className="flex flex-wrap gap-2">{saved.map((s, i) => <button type="button" key={i} onClick={() => setA(s)} aria-pressed={a.address === s.address && a.pincode === s.pincode} className={cn("rounded-xl border px-3 py-2 text-left text-sm transition hover:border-accent", a.address === s.address && a.pincode === s.pincode ? "border-accent bg-surface2" : "border-line")}><span className="block font-medium">{s.label ?? "Address"}</span><span className="block text-xs text-muted">{s.address}, {s.city} {s.pincode}</span></button>)}</div>
        </fieldset>)}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="name" className={field}>{t("checkout.form.name")}</label><input id="name" name="name" required value={a.name} onChange={set("name")} autoComplete="name" className={inputCls} /></div>
        <div><label htmlFor="phone" className={field}>{t("checkout.form.mobile")}</label><input id="phone" name="phone" required value={a.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" className={inputCls} /></div>
      </div>
      <div><label htmlFor="address" className={field}>{t("checkout.form.address")}</label><input id="address" name="address" required value={a.address} onChange={set("address")} autoComplete="street-address" className={inputCls} /></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="city" className={field}>{t("checkout.form.city")}</label><input id="city" name="city" required value={a.city} onChange={set("city")} className={inputCls} /></div>
        <div><label htmlFor="pincode" className={field}>{t("checkout.form.pincode")}</label><input id="pincode" name="pincode" required inputMode="numeric" maxLength={6} value={a.pincode} onChange={set("pincode")} aria-describedby="pin-help" className={cn(inputCls, pinBad && "border-bad")} />
          {pinBad && <p id="pin-help" className="mt-1 text-xs text-bad">{t("checkout.form.pinBad")}</p>}</div>
      </div>
      {real && <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" name="saveAddress" defaultChecked={saved.length === 0} /> Save this address for next time</label>}
      {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{err}</p>}
      <div className="space-y-3 lg:hidden">
        <div className="flex justify-between text-sm text-muted"><span>{summary}</span><span className="text-lg font-semibold tabular-nums text-fg">{formatINR(data.total)}</span></div>
        <button disabled={busy || pinBad} className={cn(btn("primary", "lg"), "w-full")}>{busy && <Loader2 className="size-4 animate-spin" />} {t("checkout.form.continue")}</button>
      </div>
    </form>
    <div className="hidden lg:block">
      <Bill data={data} compactItems action={<button form="checkout-form" disabled={busy || pinBad} className={cn(btn("secondary", "lg"), "w-full")}>{busy && <Loader2 className="size-4 animate-spin" />} {t("checkout.form.continue")}</button>} />
    </div>
    </div>
    </div>
  );
}
