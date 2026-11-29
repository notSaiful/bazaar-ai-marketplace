import { NextResponse } from "next/server";
import { getShopCtx } from "@/lib/seller-shop";
import { INVENTORY_HEADER, PRODUCT_HEADER, inventoryCsv, productsCsv } from "@/modules/seller-catalogue/pg";
import { toCsv } from "@/modules/seller-catalogue/csv";

export const dynamic = "force-dynamic";
/** CSV downloads for the signed-in shop: products, inventory, and blank templates. Spreadsheet formulas are neutralised. */
export async function GET(_: Request, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const { pool, claims, shop } = await getShopCtx("/seller/products");
  const body = kind === "products" ? await productsCsv(pool, claims, shop.id)
    : kind === "inventory" ? await inventoryCsv(pool, claims, shop.id)
    : kind === "template" ? toCsv([PRODUCT_HEADER, ["tee", "Block-print tee", "Soft cotton tee, hand block-printed.", "apparel", "My Brand", "cotton|summer", "499", "699", "TEE-S-BLUE", "20", "5", "Size", "S", "Colour", "Blue", "", "", "", ""], ["tee", "", "", "", "", "", "499", "699", "TEE-M-BLUE", "15", "", "Size", "M", "Colour", "Blue", "", "", "", ""]])
    : kind === "inventory-template" ? toCsv([INVENTORY_HEADER, ["TEE-S-BLUE", "set", "25", "Cycle count"], ["TEE-M-BLUE", "add", "10", "Purchase order 118"]]) : null;
  if (body === null) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${shop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${kind}.csv"`, "Cache-Control": "private, no-store" } });
}
