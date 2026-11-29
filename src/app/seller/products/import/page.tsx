import Link from "next/link";
import { notFound } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { ImportForm } from "@/components/seller/import-form";
import { Card, PageHeader, btn } from "@/components/ui";

export const metadata = { title: "Import and export products" };
export default async function ImportPage() {
  if (authMode() !== "supabase") notFound();
  const ctx = await getShopCtx("/seller/products/import");
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/seller/products" className="text-sm text-muted hover:text-fg">← All products</Link>
      <PageHeader title="Import and export" sub={ctx.shop.name} />
      <Card className="space-y-3 p-5 sm:p-6">
        <h2 className="text-base font-semibold">Export</h2>
        <p className="text-sm text-muted">Download every product and variant as a spreadsheet: for backup, bulk editing elsewhere, or moving between tools.</p>
        {/* File downloads are plain links on purpose: they are not pages, so client-side routing would be wrong. */}
        <div className="flex flex-wrap gap-2">
          <a href="/api/seller/export/products" download className={btn("outline")}>Download products (CSV)</a>
          <a href="/api/seller/export/template" download className={btn("ghost")}>Blank template</a>
        </div>
      </Card>
      <Card className="space-y-4 p-5 sm:p-6">
        <h2 className="text-base font-semibold">Import new products</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted"><li>Download the template and fill one row per product, or one row per variant (rows with the same <code>handle</code> are variants of one product).</li><li>Prices are in rupees (499 or 499.50). Separate tags with <code>|</code>. Use a category name or code from the product form.</li><li>Upload to <strong className="text-fg">check</strong> the file. Nothing is saved until you import. If any line has a problem, nothing is imported.</li><li>Products arrive as <strong className="text-fg">drafts</strong>. Add photos in each product, then publish.</li></ol>
        {ctx.canEdit ? <ImportForm /> : <p className="text-sm text-muted">Only owners and managers can import products.</p>}
      </Card>
    </div>
  );
}
