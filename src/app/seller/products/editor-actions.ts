"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getShopCtx, SHOP_COOKIE } from "@/lib/seller-shop";
import * as C from "@/modules/seller-catalogue/pg";

export interface ActionState { ok?: boolean; error?: string; fields?: Record<string, string>; message?: string; id?: string; issues?: C.Issue[] }
const f = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const paise = (v: string): number | undefined => { const t = v.trim().replace(/[,₹\s]/g, ""); if (t === "") return undefined; if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN; return Math.round(Number(t) * 100); };
const flash = (to: string, kind: "msg" | "err", text: string): never => redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}&r=${Date.now().toString(36)}`);

/** Basics, pricing, details and SEO in one form. Money is typed in rupees and converted to paise here; the database validates everything. */
export async function saveProductAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = f(fd, "product") || null;
  const ctx = await getShopCtx(id ? `/seller/products/${id}` : "/seller/products/new");
  const fields: Record<string, string> = {};
  const price = paise(f(fd, "price")), mrp = paise(f(fd, "mrp"));
  if (Number.isNaN(price)) fields.price_paise = "Enter a price such as 499 or 499.50."; if (Number.isNaN(mrp)) fields.mrp_paise = "Enter an MRP such as 699 or 699.50.";
  const specs: Record<string, string> = {}; const sn = fd.getAll("spec_name").map(String), sv = fd.getAll("spec_value").map(String);
  sn.forEach((n, i) => { if (n.trim()) specs[n.trim()] = (sv[i] ?? "").trim(); });
  if (Object.keys(fields).length) return { ok: false, error: Object.values(fields)[0], fields };
  const data: Record<string, unknown> = { title: f(fd, "title"), description: f(fd, "description"), category: f(fd, "category"), brand_name: f(fd, "brand_name"),
    tags: f(fd, "tags").split(",").map((t) => t.trim()).filter(Boolean), attributes: specs, price_paise: price, mrp_paise: mrp, sku: f(fd, "sku"), low_stock_threshold: f(fd, "low_stock_threshold") || undefined,
    seo_title: f(fd, "seo_title"), seo_description: f(fd, "seo_description"), title_hi: f(fd, "title_hi"), description_hi: f(fd, "description_hi") };
  if (!id) data.stock = f(fd, "stock") || 0;
  const r = await C.saveProduct(ctx.pool, ctx.claims, id ? "00000000-0000-0000-0000-000000000000" : ctx.shop.id, id, data);
  if (!r.ok) return r;
  revalidatePath("/seller/products"); revalidatePath(`/seller/products/${r.value}`);
  if (!id) redirect(`/seller/products/${r.value}?msg=${encodeURIComponent("Draft created. Add photos next, then publish when you are ready.")}&r=${Date.now().toString(36)}`);
  return { ok: true, message: "Saved.", id: r.value };
}

/** Options and variants from the matrix editor. Prices arrive in rupees. */
export async function saveVariantsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const product = f(fd, "product"); const ctx = await getShopCtx(`/seller/products/${product}`);
  let payload: { options: { name: string; values: string[] }[]; variants: Record<string, unknown>[] };
  try { payload = JSON.parse(f(fd, "payload")); } catch { return { ok: false, error: "The variants could not be read. Reload the page and try again." }; }
  const fields: Record<string, string> = {};
  const variants = (payload.variants ?? []).map((v, i) => {
    const p = paise(String(v.price ?? "")), m = paise(String(v.mrp ?? ""));
    if (Number.isNaN(p) || Number.isNaN(m)) fields[`variant_${i + 1}`] = `Variant ${i + 1}: enter prices such as 499 or 499.50.`;
    return { sku: v.sku, options: v.options, price_paise: p, mrp_paise: m, stock: v.stock === "" || v.stock == null ? undefined : Number(v.stock), status: v.status === "disabled" ? "disabled" : "active", barcode: v.barcode || undefined };
  });
  if (Object.keys(fields).length) return { ok: false, error: Object.values(fields)[0], fields };
  const r = await C.saveVariants(ctx.pool, ctx.claims, product, payload.options ?? [], variants);
  if (!r.ok) return r;
  revalidatePath(`/seller/products/${product}`); revalidatePath("/seller/inventory");
  return { ok: true, message: variants.length ? `Saved ${variants.length} variant${variants.length === 1 ? "" : "s"}.` : "Variants removed. This is a simple product again." };
}

/** Publish, unpublish, archive, restore, duplicate, delete, resubmit. */
export async function lifecycleAction(fd: FormData) {
  const product = f(fd, "product"), op = f(fd, "op") as "publish" | "unpublish" | "archive" | "restore" | "duplicate" | "delete" | "resubmit";
  const ctx = await getShopCtx(`/seller/products/${product}`);
  const r = await C.productAction(ctx.pool, ctx.claims, op, product);
  revalidatePath("/seller/products"); revalidatePath(`/seller/products/${product}`);
  if (!r.ok) return flash(`/seller/products/${product}`, "err", r.error);
  if (op === "delete") return flash("/seller/products", "msg", "Product deleted.");
  if (op === "duplicate") return flash(`/seller/products/${r.value}`, "msg", "Copy created as a draft. Review it, add photos and set stock.");
  const text = { publish: r.value === "live" ? "Published. Shoppers can now find it." : "Submitted for review. It goes live once the marketplace team approves it.", unpublish: "Taken off sale. It is a draft again.", archive: "Archived.", restore: "Restored as a draft.", resubmit: "Back to draft. Fix what was raised, then publish again." }[op as "publish"];
  return flash(`/seller/products/${product}`, "msg", text);
}

export async function removeMediaAction(fd: FormData) { const ctx = await getShopCtx("/seller/products"); const r = await C.removeMedia(ctx.pool, ctx.claims, f(fd, "media")); revalidatePath(`/seller/products/${f(fd, "product")}`); return r.ok ? { ok: true as const } : r; }
export async function orderMediaAction(product: string, ids: string[]) { const ctx = await getShopCtx("/seller/products"); const r = await C.orderMedia(ctx.pool, ctx.claims, product, ids); revalidatePath(`/seller/products/${product}`); return r.ok ? { ok: true as const } : r; }
export async function assignMediaVariantAction(product: string, media: string, variant: string | null) { const ctx = await getShopCtx("/seller/products"); const r = await C.assignMediaVariant(ctx.pool, ctx.claims, media, variant); revalidatePath(`/seller/products/${product}`); return r.ok ? { ok: true as const } : r; }

export async function bulkAction(fd: FormData) {
  const ctx = await getShopCtx("/seller/products"); const ids = fd.getAll("ids").map(String); const op = f(fd, "op");
  const value: Record<string, unknown> = { percent: Number(f(fd, "percent")), category: f(fd, "category"), tag: f(fd, "tag") };
  if (!op) return flash("/seller/products", "err", "Choose what to do with the selected products.");
  const r = await C.bulk(ctx.pool, ctx.claims, ctx.shop.id, ids, op, value);
  revalidatePath("/seller/products");
  if (!r.ok) return flash("/seller/products", "err", r.error);
  const n = r.value.ok, bad = r.value.errors.length;
  return flash("/seller/products", bad && !n ? "err" : "msg", `${n} product${n === 1 ? "" : "s"} updated${bad ? `; ${bad} could not be changed (for example, a shop that is not yet approved or a product that is not ready to publish).` : "."}`);
}

export async function switchShopAction(fd: FormData) {
  const ctx = await getShopCtx("/seller/products"); const want = f(fd, "shop");
  if (ctx.shops.some((s) => s.id === want)) (await cookies()).set(SHOP_COOKIE, want, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 90 });
  redirect(f(fd, "back") || "/seller/products");
}

export async function importProductsAction(_: ActionState & { report?: C.ImportReport }, fd: FormData): Promise<ActionState & { report?: C.ImportReport }> {
  const ctx = await getShopCtx("/seller/products/import"); const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Choose a CSV file first." };
  if (file.size > 2 * 1024 * 1024) return { ok: false, error: "That file is over 2 MB." };
  const r = await C.importProducts(ctx.pool, ctx.claims, ctx.shop.id, await file.text(), f(fd, "mode") === "apply");
  if ("error" in r) return r;
  if (f(fd, "mode") === "apply" && r.ok) revalidatePath("/seller/products");
  return { ok: r.ok, report: r, message: f(fd, "mode") === "apply" ? (r.ok ? `Imported ${r.created} product${r.created === 1 ? "" : "s"} as drafts.` : undefined) : undefined, error: r.ok ? undefined : "Fix the lines below and upload again. Nothing was imported." };
}
