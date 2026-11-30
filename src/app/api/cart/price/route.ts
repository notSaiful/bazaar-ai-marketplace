import { NextResponse } from "next/server";
import { z } from "zod";
import { getCatalogue } from "@/modules/catalogue";
import { authMode } from "@/lib/auth/config";
import { previewCoupon } from "@/modules/promotions/pg";

export const dynamic = "force-dynamic";
const Body = z.object({ lines: z.array(z.object({ productId: z.string(), variantId: z.string().optional(), qty: z.number().int().min(1).max(99) })).max(50), coupon: z.string().trim().max(24).optional() });

/** Public endpoint: return a minimal DTO only (never seller bank/tax/commission fields). */
export async function POST(req: Request) {
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Invalid cart" }, { status: 400 });
  const c = await (await getCatalogue()).priceCart(p.data.lines);
  // Coupons exist for real accounts. The discount comes from the same database function the checkout uses; nothing is reserved here.
  const real = authMode() === "supabase";
  const cp = real && p.data.coupon && c.groups.length ? await previewCoupon(p.data.lines, p.data.coupon) : null;
  const discount = cp?.ok ? cp.coupon.discount : 0;
  return NextResponse.json({
    couponsEnabled: real,
    discount,
    coupon: cp?.ok ? { code: cp.coupon.code, title: cp.coupon.title, fundedBy: cp.coupon.fundedBy } : undefined,
    couponError: cp && !cp.ok ? cp.error : undefined,
    total: c.total - discount,
    count: c.count,
    issues: c.issues,
    groups: c.groups.map((g) => ({
      seller: { id: g.seller.id, name: g.seller.name, city: g.seller.city, slug: g.seller.slug },
      eta: g.eta,
      etaAt: g.etaAt,
      subtotal: g.subtotal,
      discount: cp?.ok ? cp.coupon.perVendor[g.seller.id] ?? 0 : 0,
      lines: g.lines.map((l) => ({ qty: l.qty, lineTotal: l.lineTotal, issue: l.issue, variant: l.variant ? { id: l.variant.id, label: l.variant.label } : undefined, product: { id: l.product.id, title: l.product.title, titleHi: l.product.titleHi, price: l.product.price, hue: l.product.hue, emoji: l.product.emoji, image: l.product.image, stock: l.product.stock } })),
    })),
  });
}
