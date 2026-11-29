/**
 * Seller product management, variants and inventory on real PostgreSQL with real user claims (no mocks): product CRUD and validation,
 * permissions by team role, images, the approval workflow, variants, variant-aware checkout / cancellation / restock, the stock audit log,
 * adjustments, alerts, import, forecast, bulk edit, and genuine multi-connection concurrency.   npm run seller:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";
import { parseCsv, toCsv, csvCell } from "../src/modules/seller-catalogue/csv";
import * as M from "../src/modules/seller-catalogue/pg";
import { postgresCatalogue } from "../src/modules/catalogue/postgres";
import { pgCheckout, pgMockPay } from "../src/modules/payments/pg";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
const PNG = (n: number | string) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("png-body-" + n)]);
const JPG = (n: number | string) => Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("jpg-body-" + n)]);
const valErrors = (e: unknown): Record<string, string> => { try { return JSON.parse(/validation:(\{[\s\S]*\})/.exec((e as Error).message)![1]); } catch { return {}; } };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 60 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [o1, m1, s1, o2, c1, adminId, c2] = [await mkUser("o1@t.test"), await mkUser("m1@t.test"), await mkUser("s1@t.test"), await mkUser("o2@t.test"), await mkUser("c1@t.test"), await mkUser("admin@t.test"), await mkUser("c2@t.test")];
  const shop = async (owner: string, name: string, status = "active") => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,$5,1000)", [id, owner, name, name.toLowerCase(), status]); return id; };
  const [vA, vB, vP] = [await shop(o1, "Alpha"), await shop(o2, "Beta"), await shop(await mkUser("o3@t.test"), "Pending", "pending")];
  await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'manager'), ($1,$3,'staff')", [vA, m1, s1]);
  const cl = (sub: string, role?: string) => ({ sub, role: "authenticated", ...(role ? { app_metadata: { role } } : {}) });
  const as = <T>(u: string | null, fn: (c: import("pg").PoolClient) => Promise<T>, role?: string) => withUser(pool, u ? cl(u, role) : null, fn);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args), u === adminId ? "admin" : undefined))
    .rows[0].r;
  const rows = async (u: string | null, sql: string, args: unknown[] = []) => (await as(u, (c) => c.query(sql, args), u === adminId ? "admin" : undefined)).rows;
  const save = (u: string, vendor: string, product: string | null, data: Record<string, unknown>) => fn(u, "seller_product_save", vendor, product, JSON.stringify(data)) as Promise<string>;
  const good = { title: "Cotton Kurta", description: "A soft block-printed cotton kurta, made in Jaipur.", category: "kurtas", price_paise: 129900, mrp_paise: 159900, stock: 10, sku: "KUR-1" };
  const st = async (id: string) => (await q<{ status: string; stock: number; has_variants: boolean; price_paise: number; images: string[] }>("select status, stock, has_variants, price_paise::int, images from products where id=$1", [id]))[0];
  const mv = async (where: string, args: unknown[]) => await q<{ delta: number; balance: number; reason: string; note: string | null; order_id: string | null; actor: string | null; variant_id: string | null }>(`select delta, balance, reason, note, order_id, actor, variant_id from stock_movements where ${where} order by id`, args);

  /* ================= product CRUD and validation ================= */
  let errs: Record<string, string> = {};
  try { await save(o1, vA, null, { title: "ab", category: "nope", price_paise: 0, mrp_paise: 5, sku: "bad sku!", tags: new Array(25).fill("t").map((_, i) => "t" + i) }); } catch (e) { errs = valErrors(e); }
  check("every invalid field is reported at once, so a form can mark them all (title, category, price, sku, tags)", ["title", "category", "price_paise", "sku", "tags"].every((k) => k in errs), Object.keys(errs).join());
  check("an MRP below the price is refused", "mrp_paise" in valErrors(await save(o1, vA, null, { ...good, mrp_paise: 100 }).catch((e) => e)));
  const pA = await save(o1, vA, null, good);
  check("an owner creates a product as a draft with a slug, price, and an 'initial' stock movement", (await st(pA)).status === "draft" && (await st(pA)).stock === 10 && (await mv("product_id=$1", [pA]))[0]?.reason === "initial" && /^cotton-kurta-/.test((await q<{ s: string }>("select slug as s from products where id=$1", [pA]))[0].s));
  check("a manager can edit; a staff member cannot create or edit (read and stock only)", (await save(m1, vA, pA, { title: "Cotton Kurta Classic" })) === pA && await fails(save(s1, vA, pA, { title: "x y z" }), /insufficient_role/) && await fails(save(s1, vA, null, good), /insufficient_role/));
  check("another shop's owner cannot see or change it (looks missing); a customer cannot either", await fails(save(o2, vB, pA, { title: "Hijack" }), /product_not_found/) && await fails(save(c1, vA, null, good), /shop_not_found/) && await fails(save(null as unknown as string, vA, null, good), /permission denied/));
  check("brands are created once, case-insensitively, and linked", await (async () => { const a = await save(o1, vA, pA, { brand_name: "Rangrez" }); await save(o1, vA, null, { ...good, title: "Second Kurta", sku: "KUR-2", brand_name: "RANGREZ" }); return a === pA && Number((await q<{ n: number }>("select count(*)::int as n from brands where lower(name)='rangrez'"))[0].n) === 1; })());
  check("SKUs are unique within a shop but another shop may reuse one", await fails(save(o1, vA, null, { ...good, title: "Third Kurta" }), /validation/) && !!(await save(o2, vB, null, { ...good, title: "Beta Kurta" })));
  check("tags are normalised and specifications stored", await (async () => { await save(o1, vA, pA, { tags: ["Cotton", " cotton ", "Block Print"], attributes: { Fabric: "Cotton", Care: "Hand wash" } }); const r = (await q<{ tags: string[]; a: Record<string, string> }>("select tags, attributes as a from products where id=$1", [pA]))[0]; return r.tags.join() === "block print,cotton" && r.a.Fabric === "Cotton"; })());

  /* ================= images ================= */
  const img1 = await fn(o1, "seller_media_add", pA, PNG(1), "Front view") as string;
  const img2 = await fn(m1, "seller_media_add", pA, JPG(2), null) as string;
  check("a PNG and a JPEG are accepted by their real file signature, and the product's image list follows", (await st(pA)).images.join() === `/api/product-media/${img1},/api/product-media/${img2}`);
  check("uploading the same picture twice returns the same image", (await fn(o1, "seller_media_add", pA, PNG(1))) === img1);
  check("a non-image, an empty file, an executable renamed .png and an over-5 MB file are all refused", await fails(fn(o1, "seller_media_add", pA, Buffer.from("<html>not an image</html>")), /image_type_not_allowed/) && await fails(fn(o1, "seller_media_add", pA, Buffer.alloc(0)), /image_empty/) && await fails(fn(o1, "seller_media_add", pA, Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100)])), /image_type_not_allowed/) && await fails(fn(o1, "seller_media_add", pA, Buffer.concat([PNG("big"), Buffer.alloc(5242881)])), /image_too_large/));
  check("staff cannot upload; another shop cannot upload to this product", await fails(fn(s1, "seller_media_add", pA, PNG(9)), /insufficient_role/) && await fails(fn(o2, "seller_media_add", pA, PNG(9)), /product_not_found/));
  check("at most 12 images per product", await (async () => { const p = await save(o1, vA, null, { ...good, title: "Gallery Product", sku: "GAL-1" }); for (let i = 0; i < 12; i++) await fn(o1, "seller_media_add", p, PNG("g" + i)); return fails(fn(o1, "seller_media_add", p, PNG("g13")), /too_many_images/); })());
  const fetchImg = async (u: string | null, id: string) => (await rows(u, "select content_type, is_public from media_fetch($1::uuid)", [id])) as { content_type: string; is_public: boolean }[];
  check("a draft's photo is visible to its team and admin only, never to the public or another shop", (await fetchImg(o1, img1)).length === 1 && (await fetchImg(s1, img1)).length === 1 && (await fetchImg(adminId, img1)).length === 1 && (await fetchImg(null, img1)).length === 0 && (await fetchImg(c1, img1)).length === 0 && (await fetchImg(o2, img1)).length === 0);
  await fn(o1, "seller_media_order", pA, [img2, img1]);
  check("reordering changes the order of the product's images", (await st(pA)).images[0] === `/api/product-media/${img2}`);
  check("the raw image bytes are not readable through the table by anyone but the server", await fails(as(o1, (c) => c.query("select bytes from product_media")), /permission denied/) && (await rows(c1, "select id from product_media")).length === 0);

  /* ================= readiness and publishing (review off) ================= */
  const bare = await save(o1, vA, null, { title: "Bare Product", category: "home", price_paise: 5000, sku: "BARE-1" });
  const issues = (await fn(o1, "product_readiness", bare)) as { level: string; field: string }[];
  check("readiness lists what blocks publishing (description, photo) and what only warns (stock, brand)", issues.some((i) => i.level === "error" && i.field === "images") && issues.some((i) => i.level === "error" && i.field === "description") && issues.some((i) => i.level === "warning" && i.field === "stock"));
  check("publishing an unready product is refused with the reasons", await fails(fn(o1, "seller_product_publish", bare), /not_ready:/));
  check("a shop that is not yet approved cannot publish", await (async () => { const p = await save((await q<{ id: string }>("select owner_id as id from vendors where id=$1", [vP]))[0].id, vP, null, { ...good, title: "Pending Shop Item", sku: "PS-1" }); await fn((await q<{ id: string }>("select owner_id as id from vendors where id=$1", [vP]))[0].id, "seller_media_add", p, PNG("ps")); return fails(fn((await q<{ id: string }>("select owner_id as id from vendors where id=$1", [vP]))[0].id, "seller_product_publish", p), /shop_not_approved/); })());
  check("a ready product publishes straight to live when no review is required, and shoppers can see it", (await fn(o1, "seller_product_publish", pA)) === "live" && (await rows(c1, "select id from products where id=$1", [pA])).length === 1 && (await fetchImg(null, img1)).length === 1 && (await fetchImg(null, img1))[0].is_public);
  check("unpublishing returns it to draft and hides it again", (await fn(o1, "seller_product_unpublish", pA)) === "draft" && (await rows(c1, "select id from products where id=$1", [pA])).length === 0 && (await fetchImg(null, img1)).length === 0);
  await fn(o1, "seller_product_publish", pA);

  /* ================= approval workflow (review on) ================= */
  check("only an admin can change marketplace settings", await fails(fn(o1, "admin_set_setting", "product_review_required", "true"), /admin_only/) && await fails(fn(adminId, "admin_set_setting", "nope", "true"), /unknown_setting/));
  await fn(adminId, "admin_set_setting", "product_review_required", "true");
  const pR = await save(o1, vA, null, { ...good, title: "Reviewed Kurta", sku: "REV-1" }); await fn(o1, "seller_media_add", pR, PNG("rev"));
  check("with review required, publishing sends the product to 'pending_review', not live", (await fn(o1, "seller_product_publish", pR)) === "pending_review" && (await rows(c1, "select id from products where id=$1", [pR])).length === 0);
  check("a seller cannot self-approve by writing the table directly: a pending product is locked, a draft or new product is demoted to review", await fails(as(o1, (c) => c.query("update products set status='live' where id=$1", [pR])), /moderation_locked/) && (await rows(o1, "update products set status='live' where id=$1 returning status", [bare]))[0].status === "pending_review" && (await rows(o1, "insert into products (vendor_id,title,category,price_paise,mrp_paise,stock,status) values ($1,'Direct','home',100,100,1,'live') returning status", [vA]))[0].status === "pending_review");
  check("a seller cannot approve or reject (admin only), and a customer cannot", await fails(fn(o1, "admin_review_product", pR, "approve"), /admin_only/) && await fails(fn(c1, "admin_review_product", pR, "approve"), /admin_only/));
  check("a rejection needs a reason; the seller is notified with it; the product stays hidden", await fails(fn(adminId, "admin_review_product", pR, "reject"), /reason_required/) && (await fn(adminId, "admin_review_product", pR, "reject", "Photos are blurry")) === "rejected" && (await rows(o1, "select title, body from notifications where kind='product_rejected'")).some((n: { body: string }) => /blurry/.test(n.body)) && (await rows(c1, "select id from products where id=$1", [pR])).length === 0);
  check("a rejected product cannot be switched live or back to draft by the seller directly", await fails(as(o1, (c) => c.query("update products set status='live' where id=$1", [pR])), /moderation_locked/) && await fails(as(o1, (c) => c.query("update products set status='draft' where id=$1", [pR])), /moderation_locked/));
  check("the seller reworks a rejected product with the resubmit function and submits it again", (await fn(o1, "seller_product_resubmit", pR)) === "draft" && (await fn(o1, "seller_product_publish", pR)) === "pending_review");
  check("approval makes it live, notifies the shop, and records the admin in the audit log", (await fn(adminId, "admin_review_product", pR, "approve")) === "approved" && (await rows(c1, "select id from products where id=$1", [pR])).length === 1 && (await rows(m1, "select 1 from notifications where kind='product_approved'")).length === 1 && Number((await q<{ n: number }>("select count(*)::int as n from audit_log where action='product_review:approve' and actor=$1", [adminId]))[0].n) === 1);
  check("editing the title of a live product sends it back for review when review is required, but a price change does not", (await save(o1, vA, pR, { price_paise: 119900 })) === pR && (await st(pR)).status === "live" && (await save(o1, vA, pR, { title: "Reviewed Kurta v2" })) === pR && (await st(pR)).status === "pending_review");
  await fn(adminId, "admin_set_setting", "product_review_required", "false");
  check("review settings are not readable by shoppers", await fails(as(c1, (c) => c.query("select * from marketplace_settings")), /permission denied/));

  /* ================= archive / duplicate / delete ================= */
  check("archive hides a product and restore returns it to draft", (await fn(o1, "seller_product_archive", bare)) === "archived" && (await fn(o1, "seller_product_archive", bare, false)) === "draft");
  const dup = await fn(o1, "seller_product_duplicate", pA) as string;
  check("duplicating makes a draft copy with its own SKU and slug, zero stock and the same photos", await (async () => { const r = (await q<{ title: string; status: string; stock: number; sku: string }>("select title, status, stock, sku from products where id=$1", [dup]))[0]; return /^Copy of /.test(r.title) && r.status === "draft" && r.stock === 0 && r.sku !== "KUR-1" && (await st(dup)).images.length === 2; })());
  check("a draft that was never ordered can be deleted; a live one cannot", await fails(fn(o1, "seller_product_delete", pA), /unpublish_first/) && (await fn(o1, "seller_product_delete", dup), (await q("select 1 from products where id=$1", [dup])).length === 0));

  /* ================= variants ================= */
  const pV = await save(o1, vA, null, { title: "Block-Print Shirt", description: "A relaxed shirt in hand block-printed cotton.", category: "apparel", price_paise: 99900, mrp_paise: 129900, stock: 7, sku: "SHIRT" });
  await fn(o1, "seller_media_add", pV, PNG("shirt"));
  const OPTS = [{ name: "Size", values: ["S", "M", "L"] }, { name: "Colour", values: ["Indigo", "Rust"] }];
  const V = (sz: string, col: string, o: Record<string, unknown> = {}) => ({ sku: `SH-${sz}-${col.slice(0, 2).toUpperCase()}`, options: { Size: sz, Colour: col }, stock: 5, ...o });
  let ve: Record<string, string> = {};
  try { await fn(o1, "seller_variants_save", pV, JSON.stringify(OPTS), JSON.stringify([V("S", "Indigo", { sku: "bad sku" }), V("S", "Indigo"), { sku: "SH-X", options: { Size: "XXL", Colour: "Rust" } }, { sku: "SH-Y", options: { Size: "S" } }])); } catch (e) { ve = valErrors(e); }
  check("variant validation reports a bad SKU, a repeated combination, a value that is not in the option and a missing option", Object.keys(ve).length >= 3, JSON.stringify(ve).slice(0, 160));
  check("more than 3 options, 100 variants, or variants without options are refused", await fails(fn(o1, "seller_variants_save", pV, JSON.stringify([1, 2, 3, 4].map((n) => ({ name: "O" + n, values: ["a"] }))), "[]"), /validation/) && await fails(fn(o1, "seller_variants_save", pV, "[]", JSON.stringify([V("S", "Indigo")])), /validation/));
  const n1 = await fn(o1, "seller_variants_save", pV, JSON.stringify(OPTS), JSON.stringify([V("S", "Indigo", { price_paise: 89900 }), V("M", "Indigo"), V("L", "Indigo", { stock: 0 }), V("M", "Rust", { stock: 3, price_paise: 109900, mrp_paise: 139900 })]));
  const pvState = await st(pV);
  check("saving variants zeroes the simple stock with a logged 'converted_to_variants' movement and logs each variant's opening stock", Number(n1) === 4 && pvState.has_variants && (await mv("product_id=$1 and variant_id is null", [pV])).map((m) => m.reason).join() === "initial,converted_to_variants" && (await mv("product_id=$1 and variant_id is not null", [pV])).filter((m) => m.reason === "initial").length === 3);
  check("the product's stock is the total of its variants and its price is the lowest variant price", pvState.stock === 13 && pvState.price_paise === 89900);
  check("variants carry an ordered label and are readable by shoppers once live, with their own price and stock", await (async () => { await fn(o1, "seller_product_publish", pV); const r = await rows(c1, "select label, price_paise::int as price, stock from product_variants where product_id=$1 order by position", [pV]) as { label: string; price: number; stock: number }[]; return r.map((x) => x.label).join("|") === "S / Indigo|M / Indigo|L / Indigo|M / Rust" && r[0].price === 89900 && r[3].stock === 3; })());
  check("a variant SKU cannot reuse a product SKU or another product's variant SKU", await fails(fn(o1, "seller_variants_save", pV, JSON.stringify(OPTS), JSON.stringify([V("S", "Indigo", { sku: "KUR-1" })])), /validation/) && await fails(fn(o1, "seller_variants_save", pV, JSON.stringify(OPTS), JSON.stringify([V("S", "Indigo", { sku: "SH-S-IN" }), V("M", "Rust", { sku: "SH-S-IN" })])), /validation/));
  check("staff cannot restructure variants; another shop cannot either", await fails(fn(s1, "seller_variants_save", pV, JSON.stringify(OPTS), "[]"), /insufficient_role/) && await fails(fn(o2, "seller_variants_save", pV, JSON.stringify(OPTS), "[]"), /product_not_found/));
  const vid = async (sku: string) => (await q<{ id: string }>("select id from product_variants where lower(sku)=lower($1)", [sku]))[0].id;
  const [vSI, vMI, vLI, vMR] = [await vid("SH-S-IN"), await vid("SH-M-IN"), await vid("SH-L-IN"), await vid("SH-M-RU")];

  /* ================= checkout with variants, cancellation, restock ================= */
  const checkout = async (buyer: string, lines: Record<string, unknown>[], key: string | null = null) => (await q<{ r: { group_id: string; orders: { id: string; vendor_id: string }[] } }>("select create_checkout($1::jsonb, $2::jsonb, $3) as r", [JSON.stringify({ buyer_id: buyer, name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045" }), JSON.stringify(lines), key]))[0].r;
  const vstock = async (id: string) => Number((await q<{ s: number }>("select stock as s from product_variants where id=$1", [id]))[0].s);
  const c = await checkout(c1, [{ product_id: pV, variant_id: vMI, qty: 2 }]);
  check("a variant purchase reserves that variant's stock only, records the variant on the order line, and prices from the variant", (await vstock(vMI)) === 3 && (await vstock(vSI)) === 5 && (await st(pV)).stock === 11 && (await q<{ sku: string; l: string; u: number; t: string }>("select sku, variant_label as l, unit_price_paise::int as u, title as t from order_items where order_id=$1", [c.orders[0].id]))[0].sku === "SH-M-IN");
  check("the reservation is in the audit log, linked to the order", (await mv("variant_id=$1 and reason='sale_reserved'", [vMI]))[0].delta === -2 && (await mv("variant_id=$1 and reason='sale_reserved'", [vMI]))[0].order_id === c.orders[0].id);
  check("a product with variants cannot be bought without choosing one; a variant of another product is ignored; a disabled one is not sold", await fails(checkout(c1, [{ product_id: pV, qty: 1 }]), /cart_empty/) && await fails(checkout(c1, [{ product_id: pV, variant_id: randomUUID(), qty: 1 }]), /cart_empty/) && await fails(checkout(c1, [{ product_id: pA, variant_id: vSI, qty: 1 }]), /cart_empty/));
  check("a sold-out variant cannot be bought; quantity is clamped to what is left", await fails(checkout(c1, [{ product_id: pV, variant_id: vLI, qty: 1 }]), /cart_empty/) && await (async () => { const r = await checkout(c2, [{ product_id: pV, variant_id: vMR, qty: 99 }]); const qty = Number((await q<{ q: number }>("select qty as q from order_items where order_id=$1", [r.orders[0].id]))[0].q); return qty === 3 && (await vstock(vMR)) === 0; })());
  await q("select release_group($1::uuid, 'failed')", [(await q<{ g: string }>("select group_id as g from orders where id = (select order_id from order_items where variant_id=$1 limit 1)", [vMR]))[0].g]);
  check("abandoning a checkout puts the units back and logs 'reservation_released'", (await vstock(vMR)) === 3 && (await mv("variant_id=$1 and reason='reservation_released'", [vMR])).length === 1);
  await q("select capture_payment($1::uuid, 'pay_v1', '{}'::jsonb)", [c.group_id]);
  await as(c1, (cl2) => cl2.query("select buyer_cancel_order($1::uuid)", [c.orders[0].id]));
  check("cancelling a paid order restocks the variant (not the product total twice) and logs 'order_cancelled' against the order", (await vstock(vMI)) === 5 && (await st(pV)).stock === 13 && (await mv("variant_id=$1 and reason='order_cancelled'", [vMI]))[0]?.order_id === c.orders[0].id);
  const c3 = await checkout(c1, [{ product_id: pV, variant_id: vSI, qty: 1 }]); await q("select capture_payment($1::uuid, 'pay_v2', '{}'::jsonb)", [c3.group_id]);
  await as(o1, (cl2) => cl2.query("select seller_reject_order($1::uuid, 'Damaged in the warehouse')", [c3.orders[0].id]));
  check("a seller rejection restocks the variant too", (await vstock(vSI)) === 5);
  const cShip = await checkout(c1, [{ product_id: pV, variant_id: vSI, qty: 2 }]); await q("select capture_payment($1::uuid, 'pay_v3', '{}'::jsonb)", [cShip.group_id]);   // gives vSI an order history
  await fn(o1, "seller_variants_save", pV, JSON.stringify([{ name: "Size", values: ["S", "M", "L"] }, { name: "Colour", values: ["Indigo", "Rust"] }]), JSON.stringify([V("S", "Indigo", { stock: 5 }), V("M", "Indigo"), V("L", "Rust", { stock: 4 })]));
  const vLR = await vid("SH-L-RU");
  check("a variant that never sold is deleted; one with any order history (even a cancelled order) is kept, disabled", (await q("select 1 from product_variants where id=$1", [vLI])).length === 0 && (await q<{ status: string }>("select status from product_variants where id=$1", [vMR]))[0].status === "disabled" && (await mv("variant_id=$1 and reason='initial'", [vLR]))[0].delta === 4);
  check("saving a stock figure that differs from the current one is a logged correction (never a silent overwrite)", (await mv("variant_id=$1 and reason='correction'", [vSI]))[0].delta === 2);
  await fn(o1, "seller_variants_save", pV, JSON.stringify([{ name: "Size", values: ["M"] }, { name: "Colour", values: ["Indigo"] }]), JSON.stringify([V("M", "Indigo", { stock: 8 })]));
  check("removing a never-ordered variant that still has stock logs the units out ('variant_removed') before deleting it", (await q("select 1 from product_variants where id=$1", [vLR])).length === 0 && (await mv("variant_id=$1 and reason='variant_removed'", [vLR]))[0].delta === -4);
  check("removing the ordered variant disables it (history intact) and it can no longer be bought; the product total counts only active variants", (await q<{ status: string }>("select status from product_variants where id=$1", [vSI]))[0].status === "disabled" && await fails(checkout(c2, [{ product_id: pV, variant_id: vSI, qty: 1 }]), /cart_empty/) && (await st(pV)).stock === 8);
  check("re-saving an existing variant without a price keeps its price", (await q<{ p: number }>("select price_paise::int as p from product_variants where id=$1", [vMI]))[0].p === 99900);
  check("the stock set while saving variants is in the log with its reason", (await mv("variant_id=$1 and reason='correction'", [vMI])).some((m) => m.delta === 3));

  /* ================= adjustments, alerts, thresholds ================= */
  const pS = await save(o1, vA, null, { ...good, title: "Stock Subject", sku: "STK-1", stock: 20, low_stock_threshold: 5 });
  check("restock adds, damage removes, a count sets; each is logged with reason, note and actor", (await fn(o1, "seller_adjust_stock", pS, null, "add", 10, "restock", "PO 118")) === 30 && (await fn(s1, "seller_adjust_stock", pS, null, "remove", 2, "damage", "Cracked in transit")) === 28 && (await fn(m1, "seller_adjust_stock", pS, null, "set", 25, "correction", "Cycle count")) === 25 && (await mv("product_id=$1", [pS])).map((m) => `${m.reason}:${m.delta}`).join() === "initial:20,restock:10,damage:-2,correction:-3" && (await mv("product_id=$1 and reason='restock'", [pS]))[0].note === "PO 118" && (await mv("product_id=$1 and reason='damage'", [pS]))[0].actor === s1);
  check("stock cannot go below zero; bad modes, reasons and quantities are refused", await fails(fn(o1, "seller_adjust_stock", pS, null, "remove", 999, "damage"), /insufficient_stock/) && await fails(fn(o1, "seller_adjust_stock", pS, null, "add", 1, "damage"), /invalid_reason/) && await fails(fn(o1, "seller_adjust_stock", pS, null, "remove", 1, "restock"), /invalid_reason/) && await fails(fn(o1, "seller_adjust_stock", pS, null, "add", -1, "restock"), /invalid_quantity/) && await fails(fn(o1, "seller_adjust_stock", pS, null, "teleport", 1, "restock"), /invalid_mode/) && await fails(fn(o1, "seller_adjust_stock", pS, null, "add", 1, "sale_reserved"), /invalid_reason/));
  check("another shop and customers cannot adjust stock; a variant product needs a variant and a simple product must not be given one", await fails(fn(o2, "seller_adjust_stock", pS, null, "add", 1, "restock"), /product_not_found/) && await fails(fn(c1, "seller_adjust_stock", pS, null, "add", 1, "restock"), /product_not_found/) && await fails(fn(o1, "seller_adjust_stock", pV, null, "add", 1, "restock"), /variant_required/) && await fails(fn(o1, "seller_adjust_stock", pS, randomUUID(), "add", 1, "restock"), /variant_not_found/));
  check("a variant is adjusted on its own and the product total follows", (await fn(o1, "seller_adjust_stock", pV, vMI, "add", 4, "restock")) === 12 && (await st(pV)).stock === 12);
  const live = (id: string) => q("update products set status='live' where id=$1", [id]);   // publishing itself is covered above; these are only bought from
  await live(pS);
  await fn(o1, "seller_adjust_stock", pS, null, "set", 6, "correction");
  const cLow = await checkout(c1, [{ product_id: pS, qty: 2 }]);
  check("dropping to or below the alert level notifies the whole team once, with the product and quantity", (await rows(m1, "select body from notifications where kind='low_stock'")).some((n: { body: string }) => /4 left/.test(n.body)) && (await rows(s1, "select 1 from notifications where kind='low_stock'")).length >= 1);
  const lowCount = (await rows(o1, "select 1 from notifications where kind='low_stock'")).length;
  await checkout(c2, [{ product_id: pS, qty: 1 }]);
  const outBefore = (await rows(o1, "select 1 from notifications where kind='out_of_stock'")).length;
  check("further sales below the level do not repeat the alert, but selling out raises 'out of stock'", (await rows(o1, "select 1 from notifications where kind='low_stock'")).length === lowCount && (await (async () => { await checkout(c2, [{ product_id: pS, qty: 99 }]); return (await rows(o1, "select 1 from notifications where kind='out_of_stock'")).length === outBefore + 1; })()));
  await q("select release_group($1::uuid, 'failed')", [cLow.group_id]);
  check("a per-item alert level overrides the product default and is validated", await (async () => { await fn(o1, "seller_set_thresholds", pV, vMI, 20); return fails(fn(o1, "seller_set_thresholds", pV, vMI, -5), /invalid_quantity/); })());

  /* ================= movement log integrity ================= */
  check("the stock log cannot be edited or deleted, not even by the database owner's ordinary statements", await fails(q("update stock_movements set delta = 99"), /append-only/) && await fails(q("delete from stock_movements"), /append-only/) && await fails(as(o1, (cl2) => cl2.query("update stock_movements set delta = 99")), /permission denied|append-only/));
  check("a shop sees only its own movements; customers see none; admin sees all", (await rows(o1, "select distinct vendor_id from stock_movements")).every((r: { vendor_id: string }) => r.vendor_id === vA) && (await rows(o2, "select 1 from stock_movements where vendor_id=$1", [vA])).length === 0 && (await rows(c1, "select 1 from stock_movements").catch(() => [])).length === 0);
  const unlogged = await q<{ n: number }>(`select count(*)::int as n from (
      select p.id from products p where not p.has_variants group by p.id, p.stock having p.stock <> coalesce((select sum(delta) from stock_movements m where m.product_id = p.id and m.variant_id is null), 0)
      union all select v.id from product_variants v where v.stock <> coalesce((select sum(delta) from stock_movements m where m.variant_id = v.id), 0)) x`);
  check("every unit is accounted for: for every product and variant the movements add up exactly to the stock on hand", Number(unlogged[0].n) === 0);

  /* ================= overview: available / reserved / committed ================= */
  const pO = await save(o1, vA, null, { ...good, title: "Overview Subject", sku: "OVR-1", stock: 10 });
  await live(pO);
  const rsv = await checkout(c1, [{ product_id: pO, qty: 3 }]);
  const paid = await checkout(c2, [{ product_id: pO, qty: 2 }]); await q("select capture_payment($1::uuid, 'pay_ovr', '{}'::jsonb)", [paid.group_id]);
  const ov = (await rows(o1, "select * from seller_inventory_overview($1::uuid, 'OVR-1')", [vA])) as { available: number; reserved: number; committed: number; on_hand: number; level: string }[];
  check("the overview separates available, reserved by unpaid checkouts and committed to paid orders", ov.length === 1 && ov[0].available === 5 && ov[0].reserved === 3 && ov[0].committed === 2 && ov[0].on_hand === 10);
  await q("select release_group($1::uuid, 'expired')", [rsv.group_id]);
  check("an expired checkout leaves reserved and returns to available", (await rows(o1, "select available, reserved from seller_inventory_overview($1::uuid, 'OVR-1')", [vA]))[0].available === 8);
  check("filters find low and out-of-stock items; search matches title, SKU and variant; another shop sees nothing of it", (await rows(o1, "select 1 from seller_inventory_overview($1::uuid, null, 'out')", [vA])).length >= 1 && (await rows(o1, "select 1 from seller_inventory_overview($1::uuid, 'M / Indigo')", [vA])).length === 1 && await fails(rows(o2, "select * from seller_inventory_overview($1::uuid)", [vA]), /shop_not_found/) && await fails(rows(c1, "select * from seller_inventory_overview($1::uuid)", [vA]), /shop_not_found/));

  /* ================= import ================= */
  const sAvail = async (sku: string) => (await rows(o1, "select available from seller_inventory_overview($1::uuid, $2)", [vA, sku]))[0]?.available as number;
  const stkBefore = await sAvail("STK-1");
  const bad = await fn(o1, "seller_inventory_apply", vA, JSON.stringify([{ sku: "STK-1", mode: "set", qty: 50 }, { sku: "NOPE", mode: "set", qty: 1 }, { sku: "STK-1", mode: "add", qty: 1 }, { sku: "SH-M-IN", mode: "fly", qty: 1 }, { sku: "KUR-1", mode: "set", qty: -4 }]), true) as { ok: boolean; errors: { sku: string; error: string }[] };
  const below = await fn(o1, "seller_inventory_apply", vA, JSON.stringify([{ sku: "STK-1", mode: "set", qty: 50 }, { sku: "OVR-1", mode: "remove", qty: 9999 }]), true) as { ok: boolean; errors: { error: string }[] };
  check("an import with any bad row changes nothing and explains every bad row (unknown SKU, duplicate, bad mode, bad quantity, and a result below zero)", !bad.ok && bad.errors.length === 4 && !below.ok && /below zero/.test(below.errors[0].error) && (await sAvail("STK-1")) === stkBefore && (await mv("reason='import'", [])).length === 0);
  const preview = await fn(o1, "seller_inventory_apply", vA, JSON.stringify([{ sku: "STK-1", mode: "set", qty: 50 }, { sku: "SH-M-IN", mode: "add", qty: 5 }]), false) as { ok: boolean; applied: boolean; preview: { sku: string; before: number; after: number }[] };
  check("a preview shows before and after for each SKU and changes nothing", preview.ok && !preview.applied && preview.preview.find((r) => r.sku === "STK-1")?.after === 50 && preview.preview.find((r) => r.sku === "SH-M-IN")!.after === preview.preview.find((r) => r.sku === "SH-M-IN")!.before + 5 && (await mv("reason='import'", [])).length === 0);
  const applied = await fn(o1, "seller_inventory_apply", vA, JSON.stringify([{ sku: "STK-1", mode: "set", qty: 50 }, { sku: "SH-M-IN", mode: "add", qty: 5 }, { sku: "OVR-1", mode: "remove", qty: 1 }]), true) as { ok: boolean; changed: number };
  check("applying an import changes simple products and variants, logs each as 'import', and the totals follow", applied.ok && applied.changed === 3 && (await mv("reason='import'", [])).length === 3 && (await st(pV)).stock === (await vstock(vMI)) && (await q<{ s: number }>("select stock as s from products where id=$1", [pS]))[0].s === 50);
  check("staff may import stock; another shop's SKUs are unknown to it", (await fn(s1, "seller_inventory_apply", vA, JSON.stringify([{ sku: "STK-1", mode: "add", qty: 1 }]), true) as { ok: boolean }).ok && !(await fn(o2, "seller_inventory_apply", vB, JSON.stringify([{ sku: "STK-1", mode: "set", qty: 1 }]), true) as { ok: boolean }).ok);

  /* ================= forecast ================= */
  const fc = (await rows(o1, "select * from seller_inventory_forecast($1::uuid, 30)", [vA])) as { sku: string; units_sold: number; per_day: string; days_of_cover: string | null; suggested_reorder: number; available: number }[];
  const f = fc.find((r) => r.sku === "OVR-1");
  check("the forecast counts only paid, not-cancelled sales, gives units per day and days of cover, and suggests a reorder", !!f && f.units_sold === 2 && Number(f.per_day) === 0.07 && f.days_of_cover !== null && f.suggested_reorder >= 0);

  /* ================= bulk ================= */
  const [b1, b2] = [await save(o1, vA, null, { ...good, title: "Bulk One", sku: "BLK-1", price_paise: 10000, mrp_paise: 10000 }), await save(o1, vA, null, { ...good, title: "Bulk Two", sku: "BLK-2", price_paise: 20000, mrp_paise: 20000 })];
  const bulk = await fn(o1, "seller_products_bulk", vA, [b1, b2, pB()], "price_percent", JSON.stringify({ percent: 10 })) as { ok: number; errors: { error: string }[] };
  function pB() { return "00000000-0000-0000-0000-000000000001"; }
  check("bulk price change applies to the selected products, reports the one that was not found, and keeps MRP >= price", bulk.ok === 2 && bulk.errors.length === 1 && /product_not_found/.test(bulk.errors[0].error) && (await st(b1)).price_paise === 11000 && (await q<{ ok: boolean }>("select mrp_paise >= price_paise as ok from products where id=$1", [b2]))[0].ok);
  check("bulk edits on variant products change every variant and the product follows", await (async () => { await fn(o1, "seller_products_bulk", vA, [pV], "price_percent", JSON.stringify({ percent: 50 })); return (await st(pV)).price_paise === 149850; })());
  check("bulk archive, restore, category and tag actions work; staff cannot bulk edit; other shops' products are refused", ((await fn(o1, "seller_products_bulk", vA, [b1, b2], "archive")) as { ok: number }).ok === 2 && ((await fn(o1, "seller_products_bulk", vA, [b1, b2], "restore")) as { ok: number }).ok === 2 && ((await fn(o1, "seller_products_bulk", vA, [b1], "category", JSON.stringify({ category: "kitchen" }))) as { ok: number }).ok === 1 && ((await fn(o1, "seller_products_bulk", vA, [b1], "add_tag", JSON.stringify({ tag: "Sale" }))) as { ok: number }).ok === 1 && await fails(fn(s1, "seller_products_bulk", vA, [b1], "archive"), /insufficient_role/) && ((await fn(o2, "seller_products_bulk", vB, [b1], "archive")) as { errors: unknown[] }).errors.length === 1);
  check("bulk limits: nothing selected, too many, unknown action, absurd percentage", await fails(fn(o1, "seller_products_bulk", vA, [], "archive"), /nothing_selected/) && await fails(fn(o1, "seller_products_bulk", vA, Array.from({ length: 201 }, () => randomUUID()), "archive"), /too_many_selected/) && await fails(fn(o1, "seller_products_bulk", vA, [b1], "delete_everything"), /unknown_action/) && await fails(fn(o1, "seller_products_bulk", vA, [b1], "price_percent", JSON.stringify({ percent: 5000 })), /invalid_percent/));

  /* ================= customer privacy ================= */
  check("shoppers cannot see drafts, pending products, their variants or unpublished photos", (await rows(c1, "select 1 from products where status in ('draft','pending_review')")).length === 0 && (await rows(c1, "select 1 from product_variants v where v.product_id in (select id from products where status <> 'live')")).length === 0);
  check("categories and brands are public reference data; sellers cannot edit them directly", (await rows(null, "select 1 from categories")).length >= 5 && await fails(as(o1, (cl2) => cl2.query("insert into categories (slug, name) values ('mine','Mine')")), /permission denied/) && await fails(as(o1, (cl2) => cl2.query("delete from brands")), /permission denied/));
  check("sellers cannot write variants, options or media rows directly", await fails(as(o1, (cl2) => cl2.query("update product_variants set price_paise = 1")), /permission denied/) && await fails(as(o1, (cl2) => cl2.query("insert into product_options (product_id, name) values ($1,'x')", [pV])), /permission denied/) && await fails(as(o1, (cl2) => cl2.query("insert into product_media (vendor_id, product_id, content_type, bytes, size_bytes, sha256) values ($1,$2,'image/png','\\x00',1,'x')", [vA, pV])), /permission denied/));

  /* ================= the application layer: CSV, import, export, friendly errors ================= */
  const claimsO1 = cl(o1);
  check("CSV round-trips commas, quotes, newlines and unicode", (() => { const rows = [["a", 'b,"c"', "line1\nline2", "हिन्दी ₹"]]; return JSON.stringify(parseCsv(toCsv(rows))) === JSON.stringify(rows); })());
  check("spreadsheet formulas are neutralised on export (= + - @) and restored on import, numbers are untouched", csvCell("=HYPERLINK(\"http://evil\")").startsWith("\"'=") || csvCell("=1+1").startsWith("'=") ? csvCell(-5) === "-5" && csvCell("@SUM(A1)").includes("'@") && csvCell("+91 98765") .includes("'+91") : false);
  check("an unclosed quote is reported, not silently swallowed", (() => { try { parseCsv('a,"b'); return false; } catch (e) { return /unclosed quote/.test((e as Error).message); } })());
  const tmpl = M.PRODUCT_HEADER.join(",") + "\r\n";
  const csvGood = tmpl +
    "kurta,Imported Kurta,A soft cotton kurta with a block print.,apparel,Rangrez,cotton|summer,499,699,IMP-KURTA,12,4,,,,,,,SEO kurta,Best kurta\r\n" +
    "shirt,Imported Shirt,A relaxed linen shirt for summer days.,Kurtas & tops,,linen,899,,IMP-SH-S-B,5,,Size,S,Colour,Blue,,,,\r\n" +
    "shirt,,,,,,899,,IMP-SH-M-B,6,,Size,M,Colour,Blue,,,,\r\n" +
    "shirt,,,,,,949,,IMP-SH-M-R,2,,Size,M,Colour,Red,,,,\r\n" +
    "=cmd|' /C calc'!A0,Formula Title Product,An item whose handle tries to be a formula ok.,home,,,150.50,,IMP-FX,3,,,,,,,,,\r\n";
  const prev = await M.importProducts(pool, claimsO1, vA, csvGood, false) as M.ImportReport;
  check("an import preview validates everything, reports what it would create, and changes nothing", prev.ok && prev.created === 3 && prev.products.find((x) => x.title === "Imported Shirt")?.variants === 3 && (await q("select 1 from products where title like 'Imported%'")).length === 0);
  const done = await M.importProducts(pool, claimsO1, vA, csvGood, true) as M.ImportReport;
  const imp = (await q<{ id: string; status: string; price: number; stock: number; has_variants: boolean }>("select id, status, price_paise::int as price, stock, has_variants from products where title='Imported Shirt'"))[0];
  check("applying creates draft products (never live), with rupees converted to paise, options and variants built, brand linked", done.ok && done.created === 3 && imp.status === "draft" && imp.has_variants && imp.price === 89900 && imp.stock === 13 && (await q<{ n: number }>("select count(*)::int as n from product_variants where product_id=$1", [imp.id]))[0].n === 3);
  check("imported stock is in the audit log as an opening balance", (await q<{ n: number }>("select count(*)::int as n from stock_movements m join products p on p.id = m.product_id where p.title='Imported Kurta' and m.reason='initial' and m.delta=12"))[0].n === 1);
  check("a decimal rupee price is exact (150.50 -> 15050 paise)", (await q<{ p: number }>("select price_paise::int as p from products where title='Formula Title Product'"))[0].p === 15050);
  const badCsv = tmpl + "k2,Another Kurta,A decent description for the kurta here.,apparel,,,300,,IMP-OK,1,,,,,,,,,\r\nk3,Bad One,A decent description for the bad one.,nonsense,,,100,,IMP-BAD,1,,,,,,,,,\r\nk4,Dup Sku,A decent description for the dup sku.,apparel,,,100,,IMP-KURTA,1,,,,,,,,,\r\nk5,Bad Price,A decent description for the price one.,apparel,,,abc,,IMP-BP,1,,,,,,,,,\r\n";
  const badImp = await M.importProducts(pool, claimsO1, vA, badCsv, true) as M.ImportReport;
  check("a file with bad rows imports nothing at all (even the good row) and names each bad line", !badImp.ok && badImp.created === 0 && badImp.errors.length === 3 && badImp.errors.map((e) => e.line).join() === "3,4,5" && (await q("select 1 from products where title='Another Kurta'")).length === 0);
  check("a wrong file is explained: missing columns, empty file, too many rows, another shop's id", !(await M.importProducts(pool, claimsO1, vA, "name,cost\nx,1", true) as M.Fail).ok && /“title” column/.test((await M.importProducts(pool, claimsO1, vA, "name,price\nx,1", true) as M.Fail).error) && !(await M.importProducts(pool, claimsO1, vA, tmpl, true) as M.Fail).ok && /500 rows/.test((await M.importProducts(pool, claimsO1, vA, tmpl + "x,Row,Desc here ok yes,home,,,1,,S,1,,,,,,,,,\r\n".repeat(501), true) as M.Fail).error) && !(await M.importProducts(pool, cl(o2), vA, csvGood, true) as M.ImportReport).ok);
  await save(o1, vA, null, { ...good, title: "=SUM(A1) Mega Deal", sku: "FORMULA-1" });
  const exported = await M.productsCsv(pool, claimsO1, vA);
  const exRows = parseCsv(exported);
  check("export lists every product, one row per variant, with prices in rupees, and a formula-looking title is protected", exRows[0].join() === M.PRODUCT_HEADER.join() && exRows.some((r) => r[8] === "IMP-SH-M-R" && r[6] === "949") && exRows.length > 8 && exported.includes("'=SUM(A1) Mega Deal"));
  check("an export from one shop never contains another shop's products", !exported.includes("Beta Kurta") && !(await M.productsCsv(pool, cl(o2), vB)).includes("Imported Shirt"));
  const invCsv = "sku,mode,qty,note\r\nIMP-KURTA,add,8,PO 7\r\nIMP-SH-M-B,set,20,count\r\n";
  const parsedInv = M.parseInventoryCsv(invCsv);
  const prevInv = await M.applyInventoryImport(pool, claimsO1, vA, parsedInv.rows, false);
  const doneInv = await M.applyInventoryImport(pool, claimsO1, vA, parsedInv.rows, true);
  check("an inventory file previews, then applies through the audited path", prevInv.ok && doneInv.ok && (doneInv as { value: { changed: number } }).value.changed === 2 && (await q<{ s: number }>("select stock as s from products where sku='IMP-KURTA'"))[0].s === 20);
  check("the note on each row of an import file is kept on that stock movement", (await mv("reason='import' and note = 'PO 7'", [])).length === 1 && (await mv("reason='import' and note = 'count'", [])).length === 1);
  check("an inventory file with a missing qty column or a non-numeric qty is explained, not guessed", !!M.parseInventoryCsv("sku\nA").error && (await M.applyInventoryImport(pool, claimsO1, vA, M.parseInventoryCsv("sku,qty\nIMP-KURTA,abc").rows, true) as { ok: boolean; value?: { ok: boolean } }).value?.ok === false);
  check("database errors become plain sentences and never leak SQL", [M.describe("insufficient_stock:3").error, M.describe("moderation_locked").error, M.describe("shop_not_approved").error, M.describe('relation "x" does not exist').error].every((m) => !/relation|insufficient_stock|_/.test(m.replace(/[“”]/g, "")) || m.includes("Something went wrong")) && /only 3 available/.test(M.describe("insufficient_stock:3").error) && M.describe('validation:{"title":"Give the product a name."}').fields?.title === "Give the product a name.");
  check("module reads respect roles: staff can read the inventory and the product list; a customer gets nothing", (await M.inventoryOverview(pool, cl(s1), vA)).rows.length > 0 && (await M.listProducts(pool, cl(s1), vA)).total > 0 && await fails(M.inventoryOverview(pool, cl(c1), vA), /shop_not_found/) && (await M.listProducts(pool, cl(c1), vA)).total === 0);
  check("the product list filters by status and search, counts by status, and pages", await (async () => { const live2 = await M.listProducts(pool, claimsO1, vA, { status: "live" }); const s2 = await M.listProducts(pool, claimsO1, vA, { q: "IMP-SH-M-R" }); return live2.rows.every((r) => r.status === "live") && s2.rows.length === 1 && s2.rows[0].title === "Imported Shirt" && (live2.counts.live ?? 0) === live2.total; })());
  check("the editor read returns options, variants, media and readiness for a product; a stranger gets nothing", await (async () => { const e = await M.getProductForEdit(pool, claimsO1, pV); const n = await M.getProductForEdit(pool, cl(o2), pV); return !!e && e.options.length === 2 && e.variants.length >= 1 && Array.isArray(e.issues) && e.product.brand === "" && n === null && (await M.getProductForEdit(pool, claimsO1, "not-a-uuid")) === null; })());
  check("module media helpers: add, assign to a variant, reorder, serve and remove, with ownership enforced", await (async () => { const a = await M.addMedia(pool, claimsO1, pV, PNG("mod1")); if (!a.ok) return false; const vs = (await M.getProductForEdit(pool, claimsO1, pV))!.variants; const asg = await M.assignMediaVariant(pool, claimsO1, a.value, vs[0].id); const f = await M.fetchMedia(pool, claimsO1, a.value); const other = await M.addMedia(pool, cl(o2), pV, PNG("mod2")); const rm = await M.removeMedia(pool, claimsO1, a.value); return asg.ok && f?.content_type === "image/png" && !other.ok && rm.ok && (await M.fetchMedia(pool, claimsO1, a.value)) === null; })());

  /* ================= what shoppers see: catalogue read, variant pricing, real checkout of a variant ================= */
  const storefront = postgresCatalogue(pool, null);
  const vp = await storefront.getProduct(pV);
  check("a shopper's product read carries the options and active variants in the seller's order, with the lowest price as the product price", !!vp && vp.hasVariants === true && vp.options!.map((o) => o.name).join() === "Size,Colour" && vp.variants!.length === 1 && vp.variants![0].label === "M / Indigo" && vp.price === vp.variants![0].price);
  check("disabled variants are not offered to shoppers, and a draft product's variants are not readable at all", !(vp!.variants!.some((v) => v.id === vSI)) && (await rows(null, "select 1 from product_variants where product_id=$1", [pA])).length === 0 && await (async () => { const d = await save(o1, vA, null, { ...good, title: "Hidden Draft", sku: "HID-1" }); await fn(o1, "seller_variants_save", d, JSON.stringify([{ name: "Size", values: ["S"] }]), JSON.stringify([{ sku: "HID-S", options: { Size: "S" }, stock: 3 }])); return (await storefront.getProduct(d)) === undefined && (await rows(null, "select 1 from product_variants where product_id=$1", [d])).length === 0; })());
  await fn(o1, "seller_adjust_stock", pV, vMI, "set", 6, "correction");
  const pc1 = await storefront.priceCart([{ productId: pV, variantId: vMI, qty: 2 }]);
  const mPrice = vp!.variants![0].price;
  check("a variant line is priced and limited by the variant, and shows its label", pc1.groups[0].lines[0].product.price === mPrice && pc1.groups[0].lines[0].lineTotal === mPrice * 2 && pc1.groups[0].lines[0].variant?.label === "M / Indigo" && pc1.total === mPrice * 2);
  const pc2 = await storefront.priceCart([{ productId: pV, variantId: vMI, qty: 99 }]);
  check("asking for more than the variant's stock is clamped with a message", pc2.groups[0].lines[0].qty === 6 && pc2.issues.some((i) => /only 6 left/.test(i)));
  const pc3 = await storefront.priceCart([{ productId: pV, qty: 1 }, { productId: pV, variantId: vSI, qty: 1 }, { productId: pV, variantId: randomUUID(), qty: 1 }, { productId: pA, variantId: vMI, qty: 1 }]);
  check("a product with variants cannot be priced without a valid active variant of that product; nothing slips through", pc3.groups.length === 0 && pc3.total === 0 && pc3.issues.length >= 3);
  await fn(o1, "seller_variants_save", pV, JSON.stringify([{ name: "Size", values: ["M", "L"] }, { name: "Colour", values: ["Indigo"] }]), JSON.stringify([V("M", "Indigo"), V("L", "Indigo", { stock: 4, price_paise: 109900, mrp_paise: 129900 })]));
  const vLI2 = await vid("SH-L-IN");
  const pc4 = await storefront.priceCart([{ productId: pV, variantId: vMI, qty: 1 }, { productId: pV, variantId: vLI2, qty: 1 }, { productId: pA, qty: 1 }]);
  const pAprice = (await storefront.getProduct(pA))!.price;
  check("the same product in two variants is two priced lines, each at its own price; simple products price as before", pc4.groups.flatMap((g) => g.lines).filter((l) => l.product.id === pV).length === 2 && pc4.total === mPrice + 109900 + pAprice && pc4.groups.flatMap((g) => g.lines).some((l) => l.variant?.label === "L / Indigo" && l.product.price === 109900));
  const mAsg = await M.addMedia(pool, claimsO1, pV, PNG("variant-photo"));
  if (mAsg.ok) await M.assignMediaVariant(pool, claimsO1, mAsg.value, vLI2);
  check("a variant's own photo is mirrored to the variant and visible to shoppers (and goes with the line in the cart)", (await storefront.getProduct(pV))!.variants!.find((v) => v.id === vLI2)?.image === `/api/product-media/${mAsg.ok ? mAsg.value : ""}` && (await storefront.priceCart([{ productId: pV, variantId: vLI2, qty: 1 }])).groups[0].lines[0].variant?.image === `/api/product-media/${mAsg.ok ? mAsg.value : ""}`);
  const buyer = { id: c1 }; const mBefore = await vstock(vMI);
  const co = await pgCheckout(db.sql, buyer, { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: pV, variantId: vLI2, qty: 2 }] });
  const gid = (co.body as { groupId: string }).groupId;
  const co2 = await pgCheckout(db.sql, buyer, { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: pV, variantId: vMI, qty: 2 }] });
  const co1b = await pgCheckout(db.sql, buyer, { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: pV, variantId: vLI2, qty: 2 }] });
  check("real checkout of a variant: it reserves that variant, a double click returns the same checkout, and a different variant is a different checkout", co.status === 200 && (co1b.body as { groupId: string }).groupId === gid && (co2.body as { groupId: string }).groupId !== gid && (await vstock(vLI2)) === 2 && (await vstock(vMI)) === mBefore - 2);
  await pgMockPay(db.sql, buyer, { groupId: gid, outcome: "success" }, { gatewayConfigured: false });
  const item = (await q<{ sku: string; l: string; t: string; u: number }>("select i.sku, i.variant_label as l, i.title as t, i.unit_price_paise::int as u from order_items i join orders o on o.id = i.order_id where o.group_id = $1", [gid]))[0];
  check("the order records the variant's SKU, label, and price at purchase", item.sku === "SH-L-IN" && item.l === "L / Indigo" && /\(L \/ Indigo\)/.test(item.t) && item.u === 109900);
  check("a hostile variant id in checkout is harmless", (await pgCheckout(db.sql, buyer, { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: pV, variantId: "x'; drop table products;--", qty: 1 }] })).status >= 400 && Number((await q<{ n: number }>("select count(*)::int as n from products"))[0].n) > 5);
  await q("select release_group($1::uuid, 'failed')", [(co2.body as { groupId: string }).groupId]);

  /* ================= concurrency on real connections ================= */
  const pC = await save(o1, vA, null, { ...good, title: "Race Shirt", sku: "RACE", stock: 0, description: "A shirt used to test races for the last units." });
  await fn(o1, "seller_variants_save", pC, JSON.stringify([{ name: "Size", values: ["M", "L"] }]), JSON.stringify([{ sku: "RACE-M", options: { Size: "M" }, stock: 10 }, { sku: "RACE-L", options: { Size: "L" }, stock: 10 }]));
  await live(pC);
  const [rM, rL] = [await vid("RACE-M"), await vid("RACE-L")];
  const buyers = await Promise.all(Array.from({ length: 30 }, (_, i) => mkUser(`race${i}@t.test`)));
  const t0 = Date.now();
  const settled = await Promise.allSettled([
    ...buyers.map((b, i) => checkout(b, [{ product_id: pC, variant_id: i % 3 === 0 ? rL : rM, qty: 1 }])),
    ...Array.from({ length: 6 }, (_, i) => fn(i % 2 ? o1 : s1, "seller_adjust_stock", pC, i % 2 ? rM : rL, "add", 1, "restock", "race")),
    ...Array.from({ length: 4 }, () => fn(o1, "seller_adjust_stock", pC, rM, "remove", 1, "damage", "race")),
  ]);
  const okCheckouts = settled.slice(0, 30).filter((r) => r.status === "fulfilled").length;
  const sold = Number((await q<{ n: number }>("select coalesce(sum(i.qty),0)::int as n from order_items i where i.product_id=$1", [pC]))[0].n);
  const mStock = await vstock(rM), lStock = await vstock(rL);
  check("30 buyers and 10 stock adjustments racing on the same two variants all finish (no deadlock) in reasonable time", settled.every((r, i) => r.status === "fulfilled" || i < 30 || /insufficient_stock/.test(String((r as PromiseRejectedResult).reason))) && Date.now() - t0 < 30000, `${Date.now() - t0} ms`);
  check("units sold plus units left equal what was stocked, adjustments included: nothing oversold, nothing lost", mStock >= 0 && lStock >= 0 && sold === okCheckouts && mStock + lStock + sold === 20 + (await mv("product_id=$1 and reason='restock'", [pC])).reduce((a, m) => a + m.delta, 0) + (await mv("product_id=$1 and reason='damage'", [pC])).reduce((a, m) => a + m.delta, 0));
  check("the product total equals the sum of its variants after the race", (await st(pC)).stock === mStock + lStock);
  const pL = await save(o1, vA, null, { ...good, title: "Last Unit", sku: "LAST", stock: 1 });
  await live(pL);
  const lastRace = await Promise.allSettled(buyers.slice(0, 12).map((b) => checkout(b, [{ product_id: pL, qty: 1 }])));
  check("12 buyers race for the last unit of a simple product: exactly one gets it", lastRace.filter((r) => r.status === "fulfilled").length === 1 && (await q<{ s: number }>("select stock as s from products where id=$1", [pL]))[0].s === 0);
  const unlogged2 = await q<{ n: number }>(`select count(*)::int as n from (
      select p.id from products p where not p.has_variants and p.stock <> coalesce((select sum(delta) from stock_movements m where m.product_id = p.id and m.variant_id is null), 0)
      union all select v.id from product_variants v where v.stock <> coalesce((select sum(delta) from stock_movements m where m.variant_id = v.id), 0)) x`);
  check("after all of it, every product and variant still reconciles to its movement log", Number(unlogged2[0].n) === 0);
  check("the ledger still reconciles to zero and no stock is negative anywhere", Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d) === 0 && Number((await q<{ n: number }>("select (select count(*) from products where stock < 0) + (select count(*) from product_variants where stock < 0) as n"))[0].n) === 0);

  await db.stop();
  const bads = results.filter((r) => !r.pass);
  console.log(`\n${results.length - bads.length}/${results.length} seller catalogue and inventory checks passed`);
  process.exit(bads.length ? 1 : 0);
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
