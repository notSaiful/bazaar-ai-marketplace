"use client";
import { useMemo, useState } from "react";
import { AddToCart } from "./cart";
import { StickyBuyBar } from "./sticky-buy-bar";
import { ShareButton } from "./share-button";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useT } from "./lang";
import type { ProductOption, ProductVariant } from "@/lib/types";

/**
 * Price, option chooser and add-to-cart for a product sold as variants. The shopper picks one value per option (size, colour…); the
 * price, savings and stock shown are that variant's, and what goes in the cart is that variant. Values with no stock left (given the
 * other choices) stay selectable but are crossed out, so shoppers see why something is unavailable instead of finding it missing.
 */
export function VariantBuyBox({ id, title, options, variants, threshold, path }: { id: string; title: string; options: ProductOption[]; variants: ProductVariant[]; threshold: number; path: string }) {
  const t = useT();
  const first = variants.find((v) => v.stock > 0) ?? variants[0];
  const [pick, setPick] = useState<Record<string, string>>(first?.options ?? {});
  const chosen = useMemo(() => variants.find((v) => options.every((o) => v.options[o.name] === pick[o.name])), [variants, options, pick]);
  const available = (opt: string, value: string) => variants.some((v) => v.stock > 0 && v.options[opt] === value && options.every((o) => o.name === opt || !pick[o.name] || v.options[o.name] === pick[o.name]));
  const prices = variants.map((v) => v.price); const from = Math.min(...prices);
  const price = chosen?.price ?? from, mrp = chosen?.mrp ?? 0;
  const stock = chosen?.stock ?? 0;
  const note = !chosen ? "This combination is not available. Try another choice." : stock < 1 ? t("out_of_stock") : stock <= threshold ? t("low_stock", { n: stock }) : t("in_stock");
  const disabled = !chosen ? t("checkout.cart.chooseFirst") : undefined;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          {!chosen && <span className="text-sm text-muted">from</span>}
          <span className="text-3xl font-semibold tabular-nums" data-testid="variant-price">{formatINR(price)}</span>
          {chosen && mrp > price && <span className="text-sm text-muted line-through tabular-nums">{formatINR(mrp)}</span>}
          {chosen && mrp > price && <span className="text-sm font-medium text-ok">{Math.round((1 - price / mrp) * 100)}% off</span>}
        </div>
        <p role="status" aria-live="polite" className={cn("text-sm", !chosen || stock < 1 ? "text-bad" : stock <= threshold ? "text-warn" : "text-ok")} data-testid="variant-stock">{note}</p>
      </div>
      {options.map((o) => (
        <fieldset key={o.name} className="space-y-2">
          <legend className="text-sm font-medium">{o.name}<span className="ml-2 font-normal text-muted">{pick[o.name] ?? "Choose"}</span></legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={o.name}>
            {o.values.map((v) => {
              const on = pick[o.name] === v, ok = available(o.name, v);
              return (
                <button key={v} type="button" role="radio" aria-checked={on} onClick={() => setPick({ ...pick, [o.name]: v })}
                  className={cn("min-h-10 min-w-12 rounded-lg border px-3.5 text-sm transition focus-visible:outline-2", on ? "border-accent bg-accent/10 font-medium" : "border-line hover:border-fg/40", !ok && "text-muted line-through decoration-muted/60")}>
                  {v}{!ok && <span className="sr-only"> (sold out)</span>}
                </button>);
            })}
          </div>
        </fieldset>))}
      {chosen?.image && (
        <div className="flex items-center gap-3 rounded-xl bg-surface2 p-2 text-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={chosen.image} alt="" className="size-14 rounded-lg object-cover" />
          <span className="text-muted">Photo of {chosen.label}</span>
        </div>)}
      <div id="buy-box" data-fly-root className="flex gap-2">
        <AddToCart id={id} stock={stock} variantId={chosen?.id} disabledLabel={disabled} className="h-12 flex-1" />
        <ShareButton path={path} title={title} />
      </div>
      <StickyBuyBar targetId="buy-box" id={id} stock={stock} variantId={chosen?.id} disabledLabel={disabled} price={formatINR(price)} title={chosen ? `${title} · ${chosen.label}` : title} />
    </div>
  );
}
