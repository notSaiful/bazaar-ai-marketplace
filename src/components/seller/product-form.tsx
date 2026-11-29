"use client";
import { useState } from "react";
import { useSubmit } from "./use-submit";
import { saveProductAction, type ActionState } from "@/app/seller/products/editor-actions";
import { btn, inputCls } from "@/components/ui";
import { Field, areaCls, errCls } from "./field";
import { cn } from "@/lib/utils";

export interface FormProduct { id: string | null; title: string; description: string; category: string; brand: string; tags: string[]; attributes: Record<string, string>; price: number | null; mrp: number | null; stock: number; sku: string; low: number; seoTitle: string; seoDescription: string; titleHi: string; descriptionHi: string; hasVariants: boolean }
const rupees = (p: number | null) => (p == null ? "" : String(p / 100).replace(/\.0+$/, ""));

export function ProductForm({ p, cats, canEdit }: { p: FormProduct; cats: { slug: string; name: string; parent_slug: string | null }[]; canEdit: boolean }) {
  const [state, onSubmit, pending] = useSubmit<ActionState>(saveProductAction, {});
  const [specs, setSpecs] = useState(() => { const e = Object.entries(p.attributes); return e.length ? e : [["", ""]]; });
  const [seoT, setSeoT] = useState(p.seoTitle), [seoD, setSeoD] = useState(p.seoDescription), [desc, setDesc] = useState(p.description);
  const e = state.fields ?? {};
  const top = cats.filter((c) => !c.parent_slug);
  const bad = (k: string) => (e[k] ? errCls : "");
  const aria = (k: string) => ({ "aria-invalid": e[k] ? true : undefined, "aria-describedby": e[k] ? `${k}-err` : undefined });
  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <input type="hidden" name="product" value={p.id ?? ""} />
      <fieldset disabled={!canEdit || pending} className="min-w-0 space-y-6 [&:disabled]:opacity-90">
        <section id="basics" className="scroll-mt-24 space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-6">
          <header><h2 className="text-base font-semibold">Basics</h2><p className="text-sm text-muted">What shoppers see first. Be specific: material, size, who it is for.</p></header>
          <Field id="title" label="Product name" error={e.title}><input id="title" name="title" defaultValue={p.title} maxLength={140} required placeholder="e.g. Hand block-printed cotton kurta" className={cn(inputCls, bad("title"))} {...aria("title")} /></Field>
          <Field id="description" label="Description" error={e.description} hint={`${desc.length}/5000. Say what it is made of, how it feels, what is included and how to care for it.`}>
            <textarea id="description" name="description" defaultValue={p.description} onChange={(x) => setDesc(x.target.value)} maxLength={5000} className={cn(areaCls, bad("description"))} {...aria("description")} /></Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="category" label="Category" error={e.category}>
              <select id="category" name="category" defaultValue={p.category} required className={cn(inputCls, bad("category"))} {...aria("category")}>
                <option value="">Choose a category…</option>
                {top.map((t) => (<optgroup key={t.slug} label={t.name}><option value={t.slug}>{t.name}: all</option>{cats.filter((c) => c.parent_slug === t.slug).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</optgroup>))}
              </select></Field>
            <Field id="brand_name" label="Brand" optional error={e.brand_name}><input id="brand_name" name="brand_name" defaultValue={p.brand} maxLength={60} placeholder="Your label or maker name" className={inputCls} /></Field>
          </div>
          <Field id="tags" label="Tags" optional error={e.tags} hint="Separate with commas. Up to 20, e.g. cotton, summer, handmade."><input id="tags" name="tags" defaultValue={p.tags.join(", ")} className={cn(inputCls, bad("tags"))} {...aria("tags")} /></Field>
        </section>

        <section id="pricing" className="scroll-mt-24 space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-6">
          <header><h2 className="text-base font-semibold">{p.hasVariants ? "Pricing and stock" : "Price and stock"}</h2>
            <p className="text-sm text-muted">{p.hasVariants ? "This product has variants, so each variant has its own price, SKU and stock (see Variants). The price below is the default for new variants." : "Prices are in rupees. The MRP is the printed price shown crossed out."}</p></header>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="price" label={p.hasVariants ? "Default price (₹)" : "Selling price (₹)"} error={e.price_paise}><input id="price" name="price" inputMode="decimal" defaultValue={rupees(p.price)} placeholder="499" className={cn(inputCls, "tabular-nums", bad("price_paise"))} {...aria("price_paise")} /></Field>
            <Field id="mrp" label="MRP (₹)" optional error={e.mrp_paise}><input id="mrp" name="mrp" inputMode="decimal" defaultValue={rupees(p.mrp)} placeholder="699" className={cn(inputCls, "tabular-nums", bad("mrp_paise"))} {...aria("mrp_paise")} /></Field>
            {!p.hasVariants && <Field id="sku" label="SKU" optional error={e.sku} hint="Your own code for this item."><input id="sku" name="sku" defaultValue={p.sku} maxLength={40} className={cn(inputCls, "font-mono", bad("sku"))} {...aria("sku")} /></Field>}
            {!p.id && !p.hasVariants && <Field id="stock" label="Opening stock" error={e.stock}><input id="stock" name="stock" inputMode="numeric" defaultValue={p.stock || ""} placeholder="0" className={cn(inputCls, "tabular-nums", bad("stock"))} {...aria("stock")} /></Field>}
            <Field id="low_stock_threshold" label="Low-stock alert at" error={e.low_stock_threshold} hint="You are notified at or below this."><input id="low_stock_threshold" name="low_stock_threshold" inputMode="numeric" defaultValue={p.low} className={cn(inputCls, "tabular-nums", bad("low_stock_threshold"))} {...aria("low_stock_threshold")} /></Field>
          </div>
          {p.id && !p.hasVariants && <p className="text-sm text-muted">Stock changes are made in <a className="underline hover:text-fg" href="/seller/inventory">Inventory</a>, so every change is recorded with a reason.</p>}
        </section>

        <section id="details" className="scroll-mt-24 space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-6">
          <header><h2 className="text-base font-semibold">Details and search</h2><p className="text-sm text-muted">Specifications appear on the product page; the search fields control how it looks on Google.</p></header>
          <div className="space-y-2">
            <div className="text-sm font-medium">Specifications <span className="text-xs font-normal text-muted">Optional, up to 30</span></div>
            {e.attributes && <p role="alert" className="text-xs text-bad">{e.attributes}</p>}
            <ul className="space-y-2">{specs.map(([n, v], i) => (
              <li key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                <input name="spec_name" defaultValue={n} aria-label={`Specification ${i + 1} name`} placeholder="Material" className={inputCls} />
                <input name="spec_value" defaultValue={v} aria-label={`Specification ${i + 1} value`} placeholder="100% cotton" className={inputCls} />
                <button type="button" onClick={() => setSpecs(specs.length > 1 ? specs.filter((_, j) => j !== i) : [["", ""]])} aria-label={`Remove specification ${i + 1}`} className={btn("ghost", "sm")}>✕</button>
              </li>))}</ul>
            <button type="button" onClick={() => setSpecs([...specs, ["", ""]])} className={btn("outline", "sm")}>+ Add specification</button>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="seo_title" label="Search title" optional error={e.seo_title} hint={`${seoT.length}/70. Defaults to the product name.`}><input id="seo_title" name="seo_title" value={seoT} onChange={(x) => setSeoT(x.target.value)} maxLength={70} className={inputCls} /></Field>
            <Field id="seo_description" label="Search description" optional error={e.seo_description} hint={`${seoD.length}/200. One or two sentences that make someone click.`}><input id="seo_description" name="seo_description" value={seoD} onChange={(x) => setSeoD(x.target.value)} maxLength={200} className={inputCls} /></Field>
          </div>
          <details className="rounded-lg bg-surface2 p-3 text-sm"><summary className="cursor-pointer text-muted hover:text-fg">Hindi name and description (optional)</summary>
            <div className="mt-3 grid gap-4"><Field id="title_hi" label="नाम" optional><input id="title_hi" name="title_hi" defaultValue={p.titleHi} className={inputCls} /></Field><Field id="description_hi" label="विवरण" optional><textarea id="description_hi" name="description_hi" defaultValue={p.descriptionHi} className={areaCls} /></Field></div></details>
        </section>
      </fieldset>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur" role="region" aria-label="Save">
        <p role={state.error ? "alert" : "status"} className={cn("min-w-0 text-sm", state.error ? "text-bad" : "text-ok")}>{pending ? "Saving…" : state.fields && Object.keys(state.fields).length ? "Fix the highlighted fields and save again." : state.error ?? state.message ?? (canEdit ? "Changes are saved as a draft until you publish." : "You can view this product; only owners and managers can edit it.")}</p>
        {canEdit && <button disabled={pending} className={btn("primary")}>{p.id ? "Save changes" : "Create draft"}</button>}
      </div>
    </form>
  );
}
