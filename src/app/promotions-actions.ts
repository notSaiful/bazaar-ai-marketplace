"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { getShopCtx } from "@/lib/seller-shop";
import { saveCoupon, setCouponActive } from "@/modules/promotions/pg";

/** Coupons: platform coupons need the administrator role; shop coupons need an owner or manager of that shop. The database checks both again. */
function back(to: string, kind: "msg" | "err", text: string): never { redirect(`${to}?${kind}=${encodeURIComponent(text)}`); }
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function context(scope: string) {
  if (scope === "platform") {
    const a = await getAuth(); const pool = getPool();
    if (!a.user || a.user.role !== "admin" || !a.claims || !pool) redirect("/admin");
    return { pool, claims: a.claims, vendor: null as string | null, page: "/admin/promotions" };
  }
  const c = await getShopCtx("/seller/promotions");
  return { pool: c.pool, claims: c.claims, vendor: c.shop.id, page: "/seller/promotions" };
}

export interface CouponFormState { error?: string; fields?: Record<string, string> }

export async function saveCouponAction(_: CouponFormState, form: FormData): Promise<CouponFormState> {
  const ctx = await context(str(form, "scope"));
  const kind = str(form, "kind");
  const amount = Number(str(form, "amount"));
  const money = (k: string) => { const v = str(form, k); return v ? Math.round(Number(v) * 100) : null; };
  const date = (k: string) => { const v = str(form, k); return v ? new Date(v).toISOString() : null; };
  const num = (k: string) => { const v = str(form, k); return v ? Number(v) : null; };
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter the discount amount.", fields: { value: "Enter the discount amount." } };
  const data = {
    code: str(form, "code"), title: str(form, "title"), kind,
    value: kind === "percent" ? Math.round(amount * 100) : Math.round(amount * 100),
    min_order_paise: money("min") ?? 0, max_discount_paise: kind === "percent" ? money("max") : null,
    starts_at: date("starts"), ends_at: date("ends"), total_limit: num("total_limit"), per_customer_limit: num("per_customer") ?? 1,
    categories: form.getAll("categories").map(String), product_ids: form.getAll("products").map(String),
  };
  const r = await saveCoupon(ctx.pool, ctx.claims, ctx.vendor, null, data);
  if (!r.ok) return { error: r.error, fields: r.fields };
  revalidatePath(ctx.page);
  back(ctx.page, "msg", `Coupon ${data.code.toUpperCase()} created.`);
}

export async function toggleCouponAction(form: FormData) {
  const ctx = await context(str(form, "scope"));
  const on = str(form, "active") === "1";
  const r = await setCouponActive(ctx.pool, ctx.claims, str(form, "id"), on);
  revalidatePath(ctx.page);
  if (!r.ok) back(ctx.page, "err", r.error);
  back(ctx.page, "msg", on ? "Coupon activated." : "Coupon deactivated. Existing redemptions are unaffected.");
}
