import Link from "next/link";
import { redirect } from "next/navigation";
import { getShopCtx } from "@/lib/seller-shop";
import { categories } from "@/modules/seller-catalogue/pg";
import { ProductForm } from "@/components/seller/product-form";
import { PageHeader } from "@/components/ui";

export async function RealNewProduct() {
  const ctx = await getShopCtx("/seller/products/new");
  if (!ctx.canEdit) redirect("/seller/products");
  const cats = await categories(ctx.pool, ctx.claims);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/seller/products" className="text-sm text-muted hover:text-fg">← All products</Link>
      <PageHeader title="New product" sub="Start with the basics. It is saved as a draft: add photos and variants next, publish when you are ready." />
      <ProductForm cats={cats} canEdit p={{ id: null, title: "", description: "", category: "", brand: "", tags: [], attributes: {}, price: null, mrp: null, stock: 0, sku: "", low: 5, seoTitle: "", seoDescription: "", titleHi: "", descriptionHi: "", hasVariants: false }} />
      <p className="text-sm text-muted">Have many products? <Link className="underline hover:text-fg" href="/seller/products/import">Import them from a spreadsheet</Link>.</p>
    </div>
  );
}
