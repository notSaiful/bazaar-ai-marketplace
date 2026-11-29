import Link from "next/link";
import { notFound } from "next/navigation";
import { getShopCtx } from "@/lib/seller-shop";
import { categories, getProductForEdit } from "@/modules/seller-catalogue/pg";
import { ProductForm, type FormProduct } from "@/components/seller/product-form";
import { MediaManager } from "@/components/seller/media-manager";
import { VariantsEditor } from "@/components/seller/variants-editor";
import { PublishPanel } from "@/components/seller/publish-panel";
import { Badge, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";

const rupees = (p: unknown) => (p == null ? "" : String(Number(p) / 100).replace(/\.0+$/, ""));

export async function RealEditor({ id, sp }: { id: string; sp: Record<string, string> }) {
  const ctx = await getShopCtx(`/seller/products/${id}`);
  const [data, cats] = await Promise.all([getProductForEdit(ctx.pool, ctx.claims, id), categories(ctx.pool, ctx.claims)]);
  if (!data || data.product.vendor_id !== ctx.shop.id) notFound();   // another shop's product, a stranger's and a missing one look the same
  const { product: p, options, variants, media, issues } = data;
  const fp: FormProduct = { id: p.id, title: String(p.title), description: String(p.description ?? ""), category: String(p.category), brand: String(p.brand ?? ""), tags: (p.tags as string[]) ?? [], attributes: (p.attributes as Record<string, string>) ?? {},
    price: Number(p.price), mrp: Number(p.mrp), stock: Number(p.stock), sku: String(p.sku ?? ""), low: Number(p.low_stock_threshold), seoTitle: String(p.seo_title ?? ""), seoDescription: String(p.seo_description ?? ""), titleHi: String(p.title_hi ?? ""), descriptionHi: String(p.description_hi ?? ""), hasVariants: p.has_variants };
  const nav = [["photos", "Photos"], ["basics", "Basics"], ["pricing", "Price & stock"], ["details", "Details"], ["variants", "Variants"], ["publish", "Publish"]];
  return (
    <div className="space-y-6">
      <Link href="/seller/products" className="text-sm text-muted hover:text-fg">← All products</Link>
      <PageHeader title={fp.title} sub={`${ctx.shop.name}${fp.sku ? ` · ${fp.sku}` : ""}`} action={p.status === "live" ? <Badge tone="ok">Live</Badge> : undefined} />
      <Flash sp={sp} />
      <nav aria-label="Sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">{nav.map(([k, l]) => <a key={k} href={`#${k}`} className="whitespace-nowrap px-3 py-2 text-sm text-muted transition hover:text-fg">{l}</a>)}</nav>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <MediaManager product={fp.id!} media={media.map((m) => ({ id: m.id, alt: m.alt, variant_id: m.variant_id }))} variants={variants.filter((v) => v.status === "active").map((v) => ({ id: v.id, label: v.label }))} canEdit={ctx.canEdit} />
          <ProductForm p={fp} cats={cats} canEdit={ctx.canEdit} />
          <VariantsEditor key={variants.map((v) => v.id).join()} product={fp.id!} baseSku={fp.sku} defaultPrice={rupees(p.price)} defaultMrp={rupees(p.mrp)} canEdit={ctx.canEdit}
            initialOptions={options.map((o) => ({ name: o.name, values: o.values }))}
            initialRows={variants.map((v) => ({ id: v.id, sku: v.sku, options: v.options, price: rupees(v.price), mrp: rupees(v.mrp), stock: String(v.stock), status: v.status as "active" | "disabled" }))} />
        </div>
        <aside className="lg:sticky lg:top-4"><PublishPanel id={fp.id!} status={String(p.status)} issues={issues} canEdit={ctx.canEdit} /></aside>
      </div>
    </div>
  );
}
