/**
 * Seller catalogue, variants and inventory on PostgreSQL. Every write is a database function that checks shop membership, team role
 * and the allowed state (supabase/migrations/0016); this module validates input shape, calls them as the signed-in user so RLS and
 * grants apply, and turns database errors into messages a shop owner understands. Nothing here decides who may do what.
 */
import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { parseTable, toCsv } from "./csv";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Fail = { ok: false; error: string; fields?: Record<string, string>; issues?: Issue[] };
export type Ok<T = object> = { ok: true } & T;
export interface Issue { level: "error" | "warning"; field: string; message: string }

const MESSAGES: [RegExp, string][] = [
  [/sign_in_required|permission denied/, "Please sign in again."],
  [/shop_not_found|product_not_found/, "That item was not found in your shop."],
  [/insufficient_role/, "Your role in this shop does not allow that. Ask the owner."],
  [/shop_not_approved/, "Your shop is still waiting for approval, so products cannot go live yet. Your drafts are saved."],
  [/moderation_locked/, "The marketplace team has reviewed this product. Use “Rework and resubmit” if it was rejected."],
  [/unpublish_first/, "Take the product off sale first, then delete it."],
  [/has_orders/, "This product has orders, so it cannot be deleted. Archive it instead."],
  [/invalid_state:(\w+)/, "That action is not available while the product is “$1”."],
  [/image_type_not_allowed/, "Only JPEG, PNG, WebP and GIF pictures are accepted."],
  [/image_too_large/, "That picture is over the 5 MB limit."],
  [/image_empty/, "That file is empty."],
  [/too_many_images/, "A product can have up to 12 pictures."],
  [/insufficient_stock:(\d+)/, "That would take stock below zero (only $1 available)."],
  [/variant_required/, "This product has variants: choose which one to adjust."],
  [/variant_not_found/, "That variant was not found."],
  [/invalid_quantity/, "Enter a whole number from 0 upwards."],
  [/invalid_reason|invalid_mode/, "Choose a valid reason for this stock change."],
  [/nothing_selected/, "Select at least one product first."],
  [/too_many_selected/, "Select at most 200 products at a time."],
  [/invalid_percent/, "Enter a percentage between −90 and 300."],
  [/invalid_category/, "Choose a valid category."],
  [/reason_required/, "Please give a short reason."],
  [/no_rows/, "The file has no rows to import."],
  [/too_many_rows/, "Import up to 2,000 rows at a time."],
];

export function describe(raw: string): Fail {
  const v = /validation:(\{[\s\S]*\})/.exec(raw);
  if (v) { try { const fields = JSON.parse(v[1]) as Record<string, string>; return { ok: false, error: Object.values(fields)[0] ?? "Please check the highlighted fields.", fields }; } catch { /* fall through */ } }
  const nr = /not_ready:(\[[\s\S]*\])/.exec(raw);
  if (nr) { try { const issues = JSON.parse(nr[1]) as Issue[]; return { ok: false, error: `Not ready to publish: ${issues.map((i) => i.message).join(" ")}`, issues }; } catch { /* fall through */ } }
  for (const [re, msg] of MESSAGES) { const m = re.exec(raw); if (m) return { ok: false, error: msg.replace("$1", m[1] ?? "") }; }
  return { ok: false, error: "Something went wrong. Nothing was changed; please try again." };
}

export async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<{ ok: true; value: T } | Fail> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; }
  catch (e) { return describe((e as Error).message); }
}
export const id = (v: unknown) => typeof v === "string" && UUID.test(v);

/* ---------------------------------------------------------------- shops */
export interface Shop { id: string; name: string; status: string; role: string }
export async function myShops(pool: pg.Pool, claims: UserClaims): Promise<Shop[]> {
  return withUser(pool, claims, async (c) => (await c.query("select v.id, v.name, v.status, m.role from vendors v join shop_members m on m.vendor_id = v.id and m.user_id = auth.uid() order by v.created_at")).rows as Shop[]);
}

/* ---------------------------------------------------------------- products */
export interface ProductRow { id: string; title: string; status: string; price: number; stock: number; has_variants: boolean; variant_count: number; image: string | null; sku: string | null; category: string; updated_at: string; low: number }
export const STATUS_TABS = [["all", "All"], ["live", "Live"], ["draft", "Drafts"], ["pending_review", "In review"], ["rejected", "Rejected"], ["archived", "Archived"]] as const;

export async function listProducts(pool: pg.Pool, claims: UserClaims, shop: string, o: { q?: string; status?: string; page?: number } = {}) {
  const page = Math.max(1, o.page ?? 1), size = 25;
  return withUser(pool, claims, async (c) => {
    // Live products are publicly readable, so membership is checked explicitly: this is the seller's workspace, not the storefront.
    if (!id(shop) || !(await c.query("select 1 from shop_members where vendor_id = $1::uuid and user_id = auth.uid()", [shop])).rowCount) return { rows: [] as ProductRow[], total: 0, page, size, counts: {} as Record<string, number> };
    const args: unknown[] = [shop]; const where = ["p.vendor_id = $1"];
    if (o.status && o.status !== "all") { args.push(o.status); where.push(`p.status = $${args.length}::product_status`); } else where.push("p.status <> 'archived'");
    if (o.q) { args.push(`%${o.q.replace(/[%_]/g, "\\$&")}%`); where.push(`(p.title ilike $${args.length} or p.sku ilike $${args.length} or exists (select 1 from product_variants v where v.product_id = p.id and v.sku ilike $${args.length}))`); }
    const rows = (await c.query(
      `select p.id, p.title, p.status, p.price_paise::float8 as price, p.stock, p.has_variants, (select count(*)::int from product_variants v where v.product_id = p.id and v.status = 'active') as variant_count,
              p.images[1] as image, p.sku, p.category, p.updated_at, p.low_stock_threshold as low, count(*) over ()::int as total
         from products p where ${where.join(" and ")} order by p.updated_at desc, p.id limit ${size} offset ${(page - 1) * size}`, args)).rows as (ProductRow & { total: number })[];
    const counts = Object.fromEntries((await c.query("select status::text as s, count(*)::int as n from products where vendor_id = $1 group by 1", [shop])).rows.map((r) => [r.s, r.n]));
    return { rows: rows.map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() })), total: rows[0]?.total ?? 0, page, size, counts: counts as Record<string, number> };
  });
}

export interface Variant { id: string; sku: string; options: Record<string, string>; label: string; price: number; mrp: number; stock: number; threshold: number | null; status: string; barcode: string | null }
export interface MediaRef { id: string; alt: string | null; variant_id: string | null; position: number }
export async function getProductForEdit(pool: pg.Pool, claims: UserClaims, productId: string) {
  if (!id(productId)) return null;
  return withUser(pool, claims, async (c) => {
    // The internal moderation note is not readable by the API role; sellers learn a rejection reason from their notification.
    const p = (await c.query(`select id, vendor_id, title, title_hi, description, description_hi, category, tags, attributes, price_paise::float8 as price, mrp_paise::float8 as mrp, stock, low_stock_threshold,
        status, brand_id, slug, sku, seo_title, seo_description, has_variants, reorder_lead_days, images from products where id = $1::uuid`, [productId])).rows[0];
    if (!p) return null;
    // A live product is publicly readable; only members of its shop may open it in the editor.
    if (!(await c.query("select 1 from shop_members where vendor_id = $1::uuid and user_id = auth.uid()", [p.vendor_id])).rowCount) return null;
    const brand = p.brand_id ? (await c.query("select name from brands where id = $1", [p.brand_id])).rows[0]?.name ?? "" : "";
    const options = (await c.query("select o.name, array_agg(v.value order by v.position) as values from product_options o join product_option_values v on v.option_id = o.id where o.product_id = $1::uuid group by o.id, o.name, o.position order by o.position", [productId])).rows as { name: string; values: string[] }[];
    const variants = (await c.query("select id, sku, options, label, price_paise::float8 as price, mrp_paise::float8 as mrp, stock, low_stock_threshold as threshold, status, barcode from product_variants where product_id = $1::uuid order by position", [productId])).rows as Variant[];
    const media = (await c.query("select id, alt, variant_id, position from product_media where product_id = $1::uuid order by position, created_at", [productId])).rows as MediaRef[];
    const issues = (await c.query("select product_readiness($1::uuid) as r", [productId])).rows[0].r as Issue[];
    return { product: { ...p, brand } as Record<string, unknown> & { id: string; vendor_id: string; status: string; has_variants: boolean; title: string }, options, variants, media, issues };
  });
}

export async function categories(pool: pg.Pool, claims: UserClaims | null) {
  return withUser(pool, claims, async (c) => (await c.query("select slug, name, parent_slug from categories where status = 'active' order by coalesce(parent_slug, slug), parent_slug nulls first, position, name")).rows as { slug: string; name: string; parent_slug: string | null }[]);
}

export const saveProduct = (pool: pg.Pool, claims: UserClaims, vendor: string, product: string | null, data: Record<string, unknown>) =>
  !id(vendor) || (product !== null && !id(product)) ? Promise.resolve(describe("product_not_found")) : run<string>(pool, claims, "select seller_product_save($1::uuid, $2::uuid, $3::jsonb) as r", [vendor, product, JSON.stringify(data)]);
export const saveVariants = (pool: pg.Pool, claims: UserClaims, product: string, options: unknown, variants: unknown) =>
  !id(product) ? Promise.resolve(describe("product_not_found")) : run<number>(pool, claims, "select seller_variants_save($1::uuid, $2::jsonb, $3::jsonb) as r", [product, JSON.stringify(options), JSON.stringify(variants)]);
export const productAction = (pool: pg.Pool, claims: UserClaims, action: "publish" | "unpublish" | "archive" | "restore" | "duplicate" | "delete" | "resubmit", product: string) => {
  if (!id(product)) return Promise.resolve(describe("product_not_found"));
  const sql = { publish: "select seller_product_publish($1::uuid) as r", unpublish: "select seller_product_unpublish($1::uuid) as r", archive: "select seller_product_archive($1::uuid, true) as r",
    restore: "select seller_product_archive($1::uuid, false) as r", duplicate: "select seller_product_duplicate($1::uuid) as r", delete: "select seller_product_delete($1::uuid) as r", resubmit: "select seller_product_resubmit($1::uuid) as r" }[action];
  return run<string>(pool, claims, sql, [product]);
};
export const bulk = (pool: pg.Pool, claims: UserClaims, vendor: string, ids: string[], action: string, value: Record<string, unknown> = {}) =>
  !id(vendor) ? Promise.resolve(describe("shop_not_found")) : run<{ ok: number; errors: { id: string; error: string }[] }>(pool, claims, "select seller_products_bulk($1::uuid, $2::uuid[], $3, $4::jsonb) as r", [vendor, ids.filter(id), action, JSON.stringify(value)]);

/* ---------------------------------------------------------------- media */
export const addMedia = (pool: pg.Pool, claims: UserClaims, product: string, bytes: Buffer, alt?: string) =>
  !id(product) ? Promise.resolve(describe("product_not_found")) : run<string>(pool, claims, "select seller_media_add($1::uuid, $2::bytea, $3) as r", [product, bytes, alt ?? null]);
export const removeMedia = (pool: pg.Pool, claims: UserClaims, media: string) => !id(media) ? Promise.resolve(describe("product_not_found")) : run<null>(pool, claims, "select seller_media_remove($1::uuid) as r", [media]);
export const orderMedia = (pool: pg.Pool, claims: UserClaims, product: string, ids: string[]) => !id(product) ? Promise.resolve(describe("product_not_found")) : run<null>(pool, claims, "select seller_media_order($1::uuid, $2::uuid[]) as r", [product, ids.filter(id)]);
export const assignMediaVariant = (pool: pg.Pool, claims: UserClaims, media: string, variant: string | null) => !id(media) ? Promise.resolve(describe("product_not_found")) : run<null>(pool, claims, "select seller_media_assign_variant($1::uuid, $2::uuid) as r", [media, variant && id(variant) ? variant : null]);
export async function fetchMedia(pool: pg.Pool, claims: UserClaims | null, media: string) {
  if (!id(media)) return null;
  const row = await withUser(pool, claims, async (c) => (await c.query("select content_type, bytes, is_public from media_fetch($1::uuid)", [media])).rows[0] as { content_type: string; bytes: Buffer; is_public: boolean } | undefined);
  return row ?? null;
}

/* ---------------------------------------------------------------- inventory */
export interface InvRow { product_id: string; variant_id: string | null; title: string; variant_label: string | null; sku: string | null; product_status: string; available: number; reserved: number; committed: number; on_hand: number; threshold: number; level: "ok" | "low" | "out"; total_rows: number }
export async function inventoryOverview(pool: pg.Pool, claims: UserClaims, shop: string, o: { q?: string; filter?: string; page?: number } = {}) {
  const size = 40, page = Math.max(1, o.page ?? 1);
  return withUser(pool, claims, async (c) => {
    const rows = (await c.query("select * from seller_inventory_overview($1::uuid, $2, $3, $4, $5)", [shop, o.q || null, ["all", "low", "out", "attention"].includes(o.filter ?? "") ? o.filter : "all", size, (page - 1) * size])).rows as InvRow[];
    const summary = (await c.query("select count(*) filter (where level = 'out')::int as out, count(*) filter (where level = 'low')::int as low, count(*)::int as total from seller_inventory_overview($1::uuid, null, 'all', 500, 0)", [shop])).rows[0] as { out: number; low: number; total: number };
    return { rows, page, size, total: Number(rows[0]?.total_rows ?? 0), summary };
  });
}
export interface Movement { id: number; delta: number; balance: number; reason: string; note: string | null; actor: string | null; created_at: string; order_id: string | null; sku: string | null; title: string | null }
export async function stockHistory(pool: pg.Pool, claims: UserClaims, product: string, variant: string | null) {
  if (!id(product)) return [];
  return withUser(pool, claims, async (c) => ((await c.query(
    `select m.id::int, m.delta, m.balance, m.reason, m.note, m.actor, m.created_at, m.order_id, m.sku, m.title, pr.full_name as actor_name
       from stock_movements m left join profiles pr on pr.id = m.actor
      where m.product_id = $1::uuid and m.variant_id is not distinct from $2::uuid order by m.id desc limit 100`, [product, variant && id(variant) ? variant : null])).rows as (Movement & { actor_name: string | null })[]).map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })));
}
export const adjustStock = (pool: pg.Pool, claims: UserClaims, a: { product: string; variant: string | null; mode: string; qty: number; reason: string; note?: string }) =>
  !id(a.product) ? Promise.resolve(describe("product_not_found")) : run<number>(pool, claims, "select seller_adjust_stock($1::uuid, $2::uuid, $3, $4::int, $5, $6) as r", [a.product, a.variant && id(a.variant) ? a.variant : null, a.mode, Math.trunc(a.qty), a.reason, a.note ?? null]);
export const setThreshold = (pool: pg.Pool, claims: UserClaims, product: string, variant: string | null, n: number) =>
  !id(product) ? Promise.resolve(describe("product_not_found")) : run<null>(pool, claims, "select seller_set_thresholds($1::uuid, $2::uuid, $3::int) as r", [product, variant && id(variant) ? variant : null, Math.trunc(n)]);
export async function forecast(pool: pg.Pool, claims: UserClaims, shop: string, days = 30) {
  return withUser(pool, claims, async (c) => (await c.query("select product_id, variant_id, title, variant_label, sku, available, units_sold, per_day::float8 as per_day, days_of_cover::float8 as days_of_cover, reorder_point, suggested_reorder from seller_inventory_forecast($1::uuid, $2::int)", [shop, days])).rows as
    { product_id: string; variant_id: string | null; title: string; variant_label: string | null; sku: string | null; available: number; units_sold: number; per_day: number; days_of_cover: number | null; reorder_point: number; suggested_reorder: number }[]);
}

export const INVENTORY_HEADER = ["sku", "mode", "qty", "note"];
export function parseInventoryCsv(text: string): { rows: { sku: string; mode: string; qty: number | null; note: string }[]; error?: string } {
  try {
    const t = parseTable(text);
    if (!t.header.includes("sku") || !t.header.includes("qty")) return { rows: [], error: "The file needs “sku” and “qty” columns (and optionally “mode”: set, add or remove, and “note”)." };
    if (t.rows.length > 2000) return { rows: [], error: "Import up to 2,000 rows at a time." };
    return { rows: t.rows.map((r) => ({ sku: r.v.sku, mode: (r.v.mode || "set").toLowerCase(), qty: /^\d+$/.test(r.v.qty ?? "") ? Number(r.v.qty) : null, note: r.v.note ?? "" })) };
  } catch (e) { return { rows: [], error: (e as Error).message }; }
}
export async function applyInventoryImport(pool: pg.Pool, claims: UserClaims, shop: string, rows: { sku: string; mode: string; qty: number | null; note: string }[], apply: boolean) {
  const r = await run<{ ok: boolean; applied?: boolean; changed?: number; preview?: { row: number; sku: string; before: number; after: number }[]; errors?: { row: number; sku: string; error: string }[] }>(
    pool, claims, "select seller_inventory_apply($1::uuid, $2::jsonb, $3::boolean) as r", [shop, JSON.stringify(rows.map((x) => ({ sku: x.sku, mode: x.mode, qty: x.qty === null ? "bad" : x.qty, note: x.note }))), apply]);
  return r;
}
export async function inventoryCsv(pool: pg.Pool, claims: UserClaims, shop: string) {
  const { rows } = await inventoryOverview(pool, claims, shop, { page: 1 }).then(async (first) => {
    const all = [...first.rows]; for (let p = 2; all.length < first.total && p < 60; p++) all.push(...(await inventoryOverview(pool, claims, shop, { page: p })).rows);
    return { rows: all };
  });
  return toCsv([["sku", "mode", "qty", "note", "product", "variant", "available", "reserved", "committed", "alert_level"], ...rows.map((r) => [r.sku ?? "", "set", r.available, "", r.title, r.variant_label ?? "", r.available, r.reserved, r.committed, r.threshold])]);
}

/* ---------------------------------------------------------------- product CSV import / export */
export const PRODUCT_HEADER = ["handle", "title", "description", "category", "brand", "tags", "price", "mrp", "sku", "stock", "low_stock_threshold", "option1_name", "option1_value", "option2_name", "option2_value", "option3_name", "option3_value", "seo_title", "seo_description"];
const rupees = (v: string): number | null => (/^\d{1,9}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null);
export interface ImportReport { ok: boolean; created: number; rows: number; errors: { line: number; message: string }[]; products: { handle: string; title: string; variants: number }[] }

export async function importProducts(pool: pg.Pool, claims: UserClaims, shop: string, text: string, apply: boolean): Promise<ImportReport | Fail> {
  if (!id(shop)) return describe("shop_not_found");
  let table; try { table = parseTable(text); } catch (e) { return { ok: false, error: (e as Error).message }; }
  for (const need of ["title", "price"]) if (!table.header.includes(need)) return { ok: false, error: `The file needs a “${need}” column. Download the template to see the expected columns.` };
  if (table.rows.length > 500) return { ok: false, error: "Import up to 500 rows at a time." };
  if (!table.rows.length) return { ok: false, error: "The file has no product rows." };
  const errors: ImportReport["errors"] = []; const cats = await categories(pool, claims);
  const catBy = (v: string) => cats.find((c) => c.slug === v.toLowerCase() || c.name.toLowerCase() === v.toLowerCase())?.slug;
  type G = { handle: string; first: number; rows: typeof table.rows };
  const groups: G[] = []; const byHandle = new Map<string, G>();
  table.rows.forEach((r, i) => {
    const h = r.v.handle || `__row${i}`;
    let g = byHandle.get(h); if (!g) { g = { handle: r.v.handle || r.v.title, first: r.line, rows: [] }; byHandle.set(h, g); groups.push(g); }
    g.rows.push(r);
  });
  const plans: { g: G; data: Record<string, unknown>; options: { name: string; values: string[] }[]; variants: Record<string, unknown>[] }[] = [];
  for (const g of groups) {
    const f = g.rows[0].v; const start = g.first;
    const cat = catBy(f.category ?? ""); if (!cat) { errors.push({ line: start, message: `Category “${f.category}” is not one of the marketplace categories.` }); continue; }
    const price = rupees(f.price ?? ""); if (price === null && !g.rows.some((r) => rupees(r.v.price ?? "") !== null)) { errors.push({ line: start, message: `Price “${f.price}” should be a number such as 499 or 499.50.` }); continue; }
    const optNames = [1, 2, 3].map((n) => f[`option${n}_name`]).filter(Boolean);
    // Variant products carry SKUs and stock on their variants only; the product-level SKU and stock are for simple products.
    const data = { title: f.title, description: f.description, category: cat, brand_name: f.brand, tags: (f.tags ?? "").split("|").map((x) => x.trim()).filter(Boolean), price_paise: price ?? rupees(g.rows.find((r) => rupees(r.v.price ?? "") !== null)!.v.price)!,
      mrp_paise: rupees(f.mrp ?? "") ?? undefined, sku: optNames.length ? undefined : f.sku || undefined, stock: optNames.length ? 0 : (/^\d+$/.test(f.stock ?? "") ? Number(f.stock) : 0), low_stock_threshold: /^\d+$/.test(f.low_stock_threshold ?? "") ? Number(f.low_stock_threshold) : undefined,
      seo_title: f.seo_title || undefined, seo_description: f.seo_description || undefined };
    if (!optNames.length) { plans.push({ g, data, options: [], variants: [] }); continue; }
    const options = optNames.map((n) => ({ name: n, values: [] as string[] })); const variants: Record<string, unknown>[] = []; let bad = false;
    for (const r of g.rows) {
      const opts: Record<string, string> = {};
      optNames.forEach((n, i) => { const val = r.v[`option${i + 1}_value`]; if (val) opts[n] = val; if (val && !options[i].values.some((x) => x.toLowerCase() === val.toLowerCase())) options[i].values.push(val); });
      if (Object.keys(opts).length !== optNames.length) { errors.push({ line: r.line, message: `Choose a value for every option (${optNames.join(", ")}).` }); bad = true; continue; }
      const p = rupees(r.v.price ?? ""); const m = rupees(r.v.mrp ?? "");
      if (!r.v.sku) { errors.push({ line: r.line, message: "Each variant needs its own SKU." }); bad = true; continue; }
      variants.push({ sku: r.v.sku, options: opts, price_paise: p ?? undefined, mrp_paise: m ?? undefined, stock: /^\d+$/.test(r.v.stock ?? "") ? Number(r.v.stock) : 0 });
    }
    if (!bad) plans.push({ g, data, options, variants });
  }
  const report: ImportReport = { ok: false, created: 0, rows: table.rows.length, errors, products: [] };
  // One transaction: nothing is kept unless every product saves, and a preview always rolls back.
  const client = await pool.connect();
  try {
    await client.query("begin"); await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]); await client.query("set local role authenticated");
    for (const p of plans) {
      await client.query("savepoint s");
      try {
        const pid = (await client.query("select seller_product_save($1::uuid, null, $2::jsonb) as r", [shop, JSON.stringify(p.data)])).rows[0].r as string;
        if (p.variants.length) await client.query("select seller_variants_save($1::uuid, $2::jsonb, $3::jsonb)", [pid, JSON.stringify(p.options), JSON.stringify(p.variants)]);
        report.products.push({ handle: p.g.handle, title: String(p.data.title), variants: p.variants.length }); report.created++;
        await client.query("release savepoint s");
      } catch (e) {
        await client.query("rollback to savepoint s");
        const d = describe((e as Error).message);
        const field = d.fields ? Object.entries(d.fields).map(([k, v]) => `${k.replace(/^variant_/, "variant ")}: ${v}`).join(" ") : d.error;
        errors.push({ line: p.g.first, message: field });
      }
    }
    report.ok = errors.length === 0;
    if (apply && report.ok) await client.query("commit"); else { await client.query("rollback"); if (apply && !report.ok) report.created = 0; }
  } catch (e) { await client.query("rollback").catch(() => {}); return describe((e as Error).message); } finally { client.release(); }
  errors.sort((a, b) => a.line - b.line);
  return report;
}

export async function productsCsv(pool: pg.Pool, claims: UserClaims, shop: string) {
  return withUser(pool, claims, async (c) => {
    const ps = (await c.query(`select p.id, p.title, p.description, p.category, b.name as brand, p.tags, p.price_paise::float8 as price, p.mrp_paise::float8 as mrp, p.sku, p.stock, p.low_stock_threshold, p.seo_title, p.seo_description, p.has_variants
      from products p left join brands b on b.id = p.brand_id where p.vendor_id = $1::uuid and p.status <> 'archived' order by p.created_at, p.id limit 5000`, [shop])).rows;
    const vs = (await c.query("select v.product_id, v.sku, v.options, v.price_paise::float8 as price, v.mrp_paise::float8 as mrp, v.stock from product_variants v join products p on p.id = v.product_id where p.vendor_id = $1::uuid and v.status = 'active' order by v.position", [shop])).rows;
    const os = (await c.query("select o.product_id, o.name from product_options o join products p on p.id = o.product_id where p.vendor_id = $1::uuid order by o.position", [shop])).rows;
    const rows: unknown[][] = [PRODUCT_HEADER]; const r2 = (n: number) => (n / 100).toFixed(2).replace(/\.00$/, "");
    for (const p of ps) {
      const base = [p.id, p.title, p.description ?? "", p.category, p.brand ?? "", (p.tags as string[]).join("|")];
      if (!p.has_variants) { rows.push([...base, r2(p.price), r2(p.mrp), p.sku ?? "", p.stock, p.low_stock_threshold, "", "", "", "", "", "", p.seo_title ?? "", p.seo_description ?? ""]); continue; }
      const names = os.filter((o) => o.product_id === p.id).map((o) => o.name as string);
      vs.filter((v) => v.product_id === p.id).forEach((v, i) => {
        const opt = (n: number) => (names[n] ? [names[n], (v.options as Record<string, string>)[names[n]] ?? ""] : ["", ""]);
        rows.push([...(i === 0 ? base : [p.id, "", "", "", "", ""]), r2(v.price), r2(v.mrp), v.sku, v.stock, i === 0 ? p.low_stock_threshold : "", ...opt(0), ...opt(1), ...opt(2), i === 0 ? p.seo_title ?? "" : "", i === 0 ? p.seo_description ?? "" : ""]);
      });
    }
    return toCsv(rows);
  });
}
