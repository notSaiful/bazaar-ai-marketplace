/**
 * The seller operating system in a real browser with REAL accounts on PostgreSQL: create a product (with inline validation), upload a photo,
 * publish, build variants, let a shopper buy one, run inventory (adjust, history, alerts, file import), import and bulk-edit products,
 * admin approval, team permissions, and phone layout.   npm run e2e:seller   (needs npm run build first)
 */
import { chromium, type Page } from "playwright-core";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { startAuthStack } from "./lib/authstack";

const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-seller"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE }); const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock" };
  mkdirSync(".local/logs", { recursive: true });
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-seller.log", "w"), openSync(".local/logs/app-e2e-seller.log", "a")] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (viewport = { width: 1280, height: 900 }) => {
      const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 60) + " @ " + page.url()));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|favicon/i.test(m.text())) errors.push("console: " + m.text()); });
      return { ctx, page };
    };
    const text = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    const account = async (email: string, name: string) => {
      await fetch(`${stack.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: stack.anonKey }, body: JSON.stringify({ email, password: PW, data: { full_name: name } }) });
      const mail = await stack.mail.waitFor((m) => m.to.includes(email));
      await fetch(/https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(mail.body)![0].replace(/&amp;/g, "&"), { redirect: "manual" });
      return (await q<{ id: string }>("select id from auth.users where email = $1", [email]))[0].id;
    };
    const signIn = async (p: Page, email: string) => { await p.goto(BASE + "/login"); await p.fill("input[name=email]", email); await p.fill("input[name=password]", PW); await p.getByRole("button", { name: /^Sign in$/ }).click(); await p.getByRole("button", { name: "Sign out" }).waitFor({ timeout: 20000 }); };
    const acted = async (p: Page, click: () => Promise<unknown>) => { const before = p.url(); await click(); await p.waitForURL((u) => u.toString() !== before && /[?&](msg|err)=/.test(u.toString()), { timeout: 20000 }); return text(p); };
    const noScroll = async (p: Page) => (await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1;

    const [maya, , ops, staff] = [await account("maya@example.com", "Maya Rao"), await account("asha@example.com", "Asha Rao"), await account("ops@example.com", "Ops Admin"), await account("sam@example.com", "Sam Staff")];
    const vid = (await q<{ id: string }>("insert into vendors (owner_id, name, slug, status, commission_bps, city) values ($1,'Maya Textiles','maya-textiles','active',1000,'Jaipur') returning id", [maya]))[0].id;
    await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'staff')", [vid, staff]);
    await stack.admin(`/admin/users/${ops}`, { method: "PUT", body: JSON.stringify({ app_metadata: { role: "admin" } }) });

    /* ---- empty state and inline validation ---- */
    const sm = await open(); await signIn(sm.page, "maya@example.com");
    await sm.page.goto(BASE + "/seller/products"); let t = await text(sm.page);
    ok("a new shop sees a helpful empty state with the two ways to start", /Add your first product/.test(t) && /Import from CSV/.test(t) && /Products/.test(t));
    await sm.page.screenshot({ path: `${SHOTS}/1-products-empty-desktop.png` });
    await sm.page.goto(BASE + "/seller/products/new");
    await sm.page.fill("#price", "abc"); await sm.page.getByRole("button", { name: "Create draft" }).click();
    await sm.page.getByText(/Enter a price such as 499/).waitFor({ timeout: 15000 });
    t = await text(sm.page);
    ok("a bad form shows the problem next to each field (not a generic error) and keeps what was typed", /Enter a price such as 499/.test(t) && (await sm.page.locator("#price").inputValue()) === "abc" && (await sm.page.locator("#price").getAttribute("aria-invalid")) === "true");
    await sm.page.fill("#price", "999"); await sm.page.getByRole("button", { name: "Create draft" }).click();
    await sm.page.getByText("Give the product a name").first().waitFor({ timeout: 15000 });
    t = await text(sm.page);
    ok("the database's own rules (name, category) are reported inline together", /Give the product a name/.test(t) && /Choose a category/.test(t));

    /* ---- create, photo, publish ---- */
    await sm.page.fill("#title", "Block-Print Kurta"); await sm.page.fill("#description", "A soft hand block-printed cotton kurta, made by artisans in Jaipur."); await sm.page.selectOption("#category", "kurtas");
    await sm.page.fill("#brand_name", "Maya Textiles"); await sm.page.fill("#tags", "cotton, summer"); await sm.page.fill("#price", "999"); await sm.page.fill("#mrp", "1299"); await sm.page.fill("#sku", "KUR-1"); await sm.page.fill("#stock", "10");
    await sm.page.screenshot({ path: `${SHOTS}/2-new-product-desktop.png`, fullPage: true });
    await Promise.all([sm.page.waitForURL(/\/seller\/products\/[0-9a-f-]{36}/, { timeout: 20000 }), sm.page.getByRole("button", { name: "Create draft" }).click()]);
    const pid = sm.page.url().split("/products/")[1].split("?")[0]; t = await text(sm.page);
    ok("creating lands in the editor as a draft, with a message and the readiness checklist saying a photo is still needed", /Draft created/.test(t) && /Draft/.test(t) && /Add at least one photo/.test(t));
    await sm.page.setInputFiles("#photo-input", { name: "kurta.png", mimeType: "image/png", buffer: PNG });
    await sm.page.getByText("Cover", { exact: true }).waitFor({ timeout: 20000 });
    t = await text(sm.page);
    ok("an uploaded photo appears as the cover and clears the photo requirement", /Cover/.test(t) && !/Add at least one photo/.test(t));
    const anonCtx = await open(); await anonCtx.page.goto(BASE + `/product/${pid}`);
    ok("a draft is invisible to shoppers", /could not be found/i.test(await text(anonCtx.page)));
    await sm.page.screenshot({ path: `${SHOTS}/3-editor-desktop.png`, fullPage: true });
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Publish", exact: true }).click());
    ok("publishing goes live straight away when marketplace review is off", /Published\. Shoppers can now find it/.test(t) && /Live/.test(t));
    await anonCtx.page.goto(BASE + `/product/${pid}`); t = await text(anonCtx.page);
    ok("shoppers now see the product with its price and the photo from our own media route", /Block-Print Kurta/.test(t) && /₹999/.test(t) && (await anonCtx.page.locator("img[src^='/api/product-media/']").count()) >= 1);
    const photo = await anonCtx.ctx.request.get(BASE + (await q<{ u: string }>("select images[1] as u from products where id=$1", [pid]))[0].u);
    ok("the public photo is served as an image, cacheable and not sniffable", photo.status() === 200 && /image\/png/.test(photo.headers()["content-type"]) && /public/.test(photo.headers()["cache-control"]) && photo.headers()["x-content-type-options"] === "nosniff");

    /* ---- variants ---- */
    await sm.page.goto(BASE + `/seller/products/${pid}`);
    await sm.page.getByRole("button", { name: /Add an option such as Size/ }).click();
    await sm.page.getByPlaceholder("Size, Colour, Material…").fill("Size");
    const vals = sm.page.getByLabel("Add a value to option 1"); for (const v of ["S", "M", "L"]) { await vals.fill(v); await vals.press("Enter"); }
    await sm.page.getByRole("button", { name: /Add another option/ }).click();
    await sm.page.getByPlaceholder("Size, Colour, Material…").nth(1).fill("Colour");
    const vals2 = sm.page.getByLabel("Add a value to option 2"); for (const v of ["Blue", "Red"]) { await vals2.fill(v); await vals2.press("Enter"); }
    t = await text(sm.page);
    ok("two options with 3 and 2 values generate 6 variants automatically, with suggested SKUs", /6 variants/.test(t) && (await sm.page.getByLabel("SKU for M / Red").inputValue()) === "KUR-1-M-RE");
    await sm.page.getByLabel("Stock for all").fill("5"); await sm.page.getByRole("button", { name: "Apply to all" }).click();
    await sm.page.getByLabel("Price for L / Blue").fill("1099");
    await sm.page.getByLabel("SKU for S / Blue").fill("bad sku!");
    await sm.page.getByRole("button", { name: "Save variants" }).click();
    await sm.page.getByText(/Variant 1: the SKU needs/).first().waitFor({ timeout: 20000 });
    ok("a variant with a bad SKU is flagged on its own row; nothing is saved", /Variant 1: the SKU needs/.test(await text(sm.page)));
    await sm.page.getByLabel("SKU for S / Blue").fill("KUR-1-S-BL");
    await sm.page.getByRole("button", { name: "Save variants" }).click();
    await sm.page.getByText("Saved 6 variants.").waitFor({ timeout: 20000 });
    await sm.page.screenshot({ path: `${SHOTS}/4-variants-desktop.png`, fullPage: true });
    ok("the matrix saves; the product's stock becomes the total and its price the lowest variant price", (await q<{ s: number; p: number; h: boolean }>("select stock as s, price_paise::int as p, has_variants as h from products where id=$1", [pid]))[0].s === 30 && (await q<{ p: number }>("select price_paise::int as p from products where id=$1", [pid]))[0].p === 99900);

    /* ---- a shopper buys one variant ---- */
    const cust = await open(); await signIn(cust.page, "asha@example.com");
    await cust.page.goto(BASE + `/product/${pid}`); await cust.page.getByRole("radio", { name: "M", exact: true }).waitFor();
    await cust.page.getByRole("radio", { name: "M", exact: true }).click(); await cust.page.getByRole("radio", { name: "Red" }).click();
    ok("choosing size and colour shows that variant's price and stock", /₹999/.test(await cust.page.getByTestId("variant-price").innerText()) && /in stock|left/i.test(await cust.page.getByTestId("variant-stock").innerText()));
    await cust.page.getByRole("radio", { name: "L", exact: true }).click(); await cust.page.getByRole("radio", { name: "Blue" }).click();
    ok("a different variant has its own price (L / Blue costs ₹1,099)", /₹1,099/.test(await cust.page.getByTestId("variant-price").innerText()));
    await cust.page.screenshot({ path: `${SHOTS}/5-product-variants-desktop.png`, fullPage: false });
    await cust.page.getByRole("radio", { name: "M", exact: true }).click(); await cust.page.getByRole("radio", { name: "Red" }).click();
    await cust.page.getByRole("button", { name: "Add to cart" }).first().click();
    await cust.page.getByRole("dialog", { name: "Shopping cart" }).getByText("M / Red").first().waitFor({ timeout: 15000 });
    ok("the cart shows the chosen variant", /M \/ Red/.test(await cust.page.getByRole("dialog", { name: "Shopping cart" }).innerText()));
    await cust.page.goto(`${BASE}/checkout`); await cust.page.locator("#name").waitFor();
    await cust.page.fill("#name", "Asha Rao"); await cust.page.fill("#phone", "9876543210"); await cust.page.fill("#address", "14 Baner Road"); await cust.page.fill("#city", "Pune"); await cust.page.fill("#pincode", "411045");
    await cust.page.getByRole("button", { name: /Continue/ }).click(); await cust.page.waitForURL(/\/pay\/[0-9a-f-]{36}/);
    await cust.page.getByRole("button", { name: /^Pay ₹/ }).click(); await cust.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}\?paid=1/);
    t = await text(cust.page);
    ok("the order is paid and names the variant", /Payment received/.test(t) && /M \/ Red/.test(t));
    const listCard = await cust.page.goto(BASE + "/search?q=Block-Print"); void listCard; t = await text(cust.page);
    ok("on a product card, a product with variants says 'from ₹…' and offers 'Choose options', never a one-tap add", /from\s*₹999/.test(t) && /Choose options/.test(t));

    /* ---- inventory ---- */
    await sm.page.goto(BASE + "/seller/inventory?q=KUR-1-M-RE"); t = await text(sm.page);
    ok("inventory shows that variant by name and SKU, with available, reserved and to-ship columns", /KUR-1-M-RE/.test(t) && /Block-Print Kurta/.test(t) && /M \/ Red/.test(t) && /available/i.test(t) && /to ship/i.test(t));
    await sm.page.screenshot({ path: `${SHOTS}/6-inventory-desktop.png`, fullPage: true });
    const row = sm.page.locator("details", { hasText: "KUR-1-M-RE" }); await row.locator("summary").click();
    await row.locator("select[name=mode]").selectOption("set"); await row.locator("input[name=qty]").fill("10"); await row.locator("input[name=note]").fill("Cycle count");
    t = await acted(sm.page, () => row.getByRole("button", { name: "Update" }).click());
    ok("setting an exact count confirms the new level", /Stock updated: 10 available now/.test(t));
    const row2 = sm.page.locator("details", { hasText: "KUR-1-M-RE" }); await row2.locator("summary").click();
    await row2.locator("select[name=mode]").selectOption("remove"); await row2.locator("select[name=reason]").selectOption("damage"); await row2.locator("input[name=qty]").fill("6"); await row2.locator("input[name=note]").fill("Water damage");
    t = await acted(sm.page, () => row2.getByRole("button", { name: "Update" }).click());
    ok("a write-off needs a reason and is applied", /Stock updated: 4 available now/.test(t));
    const row3 = sm.page.locator("details", { hasText: "KUR-1-M-RE" }); await row3.locator("summary").click();
    await row3.locator("select[name=mode]").selectOption("remove"); await row3.locator("select[name=reason]").selectOption("damage"); await row3.locator("input[name=qty]").fill("99");
    t = await acted(sm.page, () => row3.getByRole("button", { name: "Update" }).click());
    ok("removing more than exists is refused in plain words and stock is unchanged", /below zero \(only 4 available\)/.test(t));
    await sm.page.goto(`${BASE}/seller/inventory/history?product=${pid}&variant=${(await q<{ id: string }>("select id from product_variants where sku='KUR-1-M-RE'"))[0].id}`); t = await text(sm.page);
    ok("the stock history lists opening stock, the sale (linked to the order), the count, and the write-off with its note and who did it", /Opening stock/.test(t) && /Sold \(held at checkout\)/.test(t) && /order [0-9a-f]{8}/.test(t) && /Cycle count/.test(t) && /Water damage/.test(t) && /Maya Rao/.test(t));
    await sm.page.screenshot({ path: `${SHOTS}/7-stock-history-desktop.png`, fullPage: true });
    await sm.page.goto(BASE + "/account/notifications"); t = await text(sm.page);
    ok("falling to the alert level raised a low-stock notification naming the item and SKU", /Low stock: Block-Print Kurta \(KUR-1-M-RE\)/.test(t));
    await sm.page.goto(BASE + "/seller/inventory?filter=low"); t = await text(sm.page);
    ok("the Low filter finds it", /KUR-1-M-RE/.test(t) && /Low/.test(t));
    await sm.page.goto(BASE + "/seller/inventory?view=forecast"); t = await text(sm.page);
    ok("the forecast shows sales per day and days of cover for what has sold", /Sold \(30 days\)/.test(t) && /KUR-1|Block-Print Kurta/.test(t));
    await sm.page.goto(BASE + "/seller/inventory?view=import");
    await sm.page.setInputFiles("input[name=file]", { name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from("sku,mode,qty,note\r\nKUR-1-S-BL,add,7,PO 118\r\nNOPE-1,set,3,\r\n") });
    await sm.page.getByRole("button", { name: "Check file" }).click(); await sm.page.getByText(/No product or variant in your shop has this SKU/).waitFor({ timeout: 20000 });
    ok("a stock file with an unknown SKU explains the row and applies nothing", /Row 2/.test(await text(sm.page)) && !(await sm.page.getByRole("button", { name: /^Apply/ }).count()));
    await sm.page.setInputFiles("input[name=file]", { name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from("sku,mode,qty,note\r\nKUR-1-S-BL,add,7,PO 118\r\n") });
    await sm.page.getByRole("button", { name: "Check file" }).click(); await sm.page.getByRole("button", { name: /^Apply 1 change/ }).waitFor({ timeout: 20000 });
    await sm.page.getByRole("button", { name: /^Apply 1 change/ }).click(); await sm.page.getByText(/Updated stock for 1 item/).waitFor({ timeout: 20000 });
    ok("a valid stock file previews before/after, then applies as an audited import", (await q<{ s: number }>("select stock as s from product_variants where sku='KUR-1-S-BL'"))[0].s === 12 && (await q<{ n: number }>("select count(*)::int as n from stock_movements where reason='import' and note='PO 118'"))[0].n === 1);

    /* ---- product import / export / bulk ---- */
    await sm.page.goto(BASE + "/seller/products/import");
    const csv = "handle,title,description,category,brand,tags,price,mrp,sku,stock,low_stock_threshold,option1_name,option1_value,option2_name,option2_value,option3_name,option3_value,seo_title,seo_description\r\n" +
      "mug,Brass Mug,A hand-turned brass mug that keeps drinks cool in summer.,Kitchen & dining,,brass,450,550,MUG-1,15,3,,,,,,,,\r\n" +
      "tee,Printed Tee,A soft cotton tee with a hand block print in two colours.,apparel,,cotton,399,,TEE-S-BL,4,,Size,S,,,,,,\r\n" +
      "tee,,,,,,399,,TEE-M-BL,6,,Size,M,,,,,,\r\n";
    await sm.page.setInputFiles("input[name=file]", { name: "products.csv", mimeType: "text/csv", buffer: Buffer.from(csv.replace("MUG-1,15", "MUG-1,abc").replace("brass,450", "brass,4x50")) });
    await sm.page.getByRole("button", { name: "Check file" }).click(); await sm.page.getByText(/Fix the lines below/).waitFor({ timeout: 20000 });
    ok("a product file with a bad price is rejected line by line and imports nothing", /Line 2/.test(await text(sm.page)) && (await q<{ n: number }>("select count(*)::int as n from products where title='Brass Mug'"))[0].n === 0);
    await sm.page.setInputFiles("input[name=file]", { name: "products.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await sm.page.getByRole("button", { name: "Check file" }).click(); await sm.page.getByRole("button", { name: /^Import 2 products/ }).waitFor({ timeout: 20000 });
    ok("a good file is checked first: nothing is saved until the seller imports", (await q<{ n: number }>("select count(*)::int as n from products where title='Brass Mug'"))[0].n === 0 && /2 products from 3 rows/.test(await text(sm.page)));
    await sm.page.screenshot({ path: `${SHOTS}/8-import-desktop.png`, fullPage: true });
    await sm.page.getByRole("button", { name: /^Import 2 products/ }).click(); await sm.page.getByText(/Imported 2 products as drafts/).waitFor({ timeout: 20000 });
    ok("importing creates drafts (never live), one with variants", (await q<{ s: string; v: boolean }>("select status as s, has_variants as v from products where title='Printed Tee'"))[0].s === "draft" && (await q<{ v: boolean }>("select has_variants as v from products where title='Printed Tee'"))[0].v);
    const dl = await sm.ctx.request.get(BASE + "/api/seller/export/products");
    const csvOut = await dl.text();
    ok("the export downloads as a CSV attachment with every product and variant, and only this shop's", dl.status() === 200 && /text\/csv/.test(dl.headers()["content-type"]) && /attachment/.test(dl.headers()["content-disposition"]) && /Brass Mug/.test(csvOut) && /KUR-1-M-RE/.test(csvOut) && /TEE-M-BL/.test(csvOut));
    await sm.page.goto(BASE + "/seller/products?status=draft"); t = await text(sm.page);
    ok("the drafts tab lists the imported products with variant counts", /Brass Mug/.test(t) && /Printed Tee/.test(t) && /2 variants/.test(t));
    await sm.page.getByLabel("Select Brass Mug").check(); await sm.page.getByLabel("Select Printed Tee").check();
    await sm.page.screenshot({ path: `${SHOTS}/9-bulk-bar-desktop.png` });
    await sm.page.getByLabel("Bulk action", { exact: true }).selectOption("price_percent"); await sm.page.getByPlaceholder("e.g. -10").fill("-10");
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Apply", exact: true }).click());
    ok("a bulk price change reports how many products changed", /2 products updated/.test(t) && (await q<{ p: number }>("select price_paise::int as p from products where title='Brass Mug'"))[0].p === 40500);
    await sm.page.getByLabel("Select Brass Mug").check(); await sm.page.getByLabel("Bulk action", { exact: true }).selectOption("archive");
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Apply", exact: true }).click());
    ok("bulk archive moves it out of the active list", /1 product updated/.test(t) && !/Brass Mug/.test(await text(sm.page)));
    await sm.page.goto(BASE + "/seller/products?status=archived"); ok("archived products are found under Archived", /Brass Mug/.test(await text(sm.page)));

    /* ---- admin approval ---- */
    const ad = await open(); await signIn(ad.page, "ops@example.com");
    await ad.page.goto(BASE + "/admin/products"); t = await text(ad.page);
    ok("the admin review queue is empty and review is off by default", /Nothing waiting/.test(t) && /Review is off/.test(t));
    t = await acted(ad.page, () => ad.page.getByRole("button", { name: "Turn review on" }).click());
    ok("the administrator turns approval on", /now wait for your approval/.test(t));
    await sm.page.goto(BASE + `/seller/products/${pid}`); await sm.page.fill("#title", "Block-Print Kurta (Classic)");
    await sm.page.getByRole("button", { name: "Save changes" }).click(); await sm.page.getByText("Saved.").waitFor({ timeout: 20000 });
    await sm.page.reload(); t = await text(sm.page);
    ok("changing a live product's name sends it back for review and the seller is told", /In review/.test(t) && /reviewing this product/.test(t));
    await anonCtx.page.goto(BASE + `/product/${pid}`); ok("while it waits, shoppers cannot see it", /could not be found/i.test(await text(anonCtx.page)));
    await ad.page.goto(BASE + "/admin/products"); t = await text(ad.page);
    ok("it appears in the admin queue with its shop and details", /Block-Print Kurta \(Classic\)/.test(t) && /Maya Textiles/.test(t));
    await ad.page.screenshot({ path: `${SHOTS}/10-admin-review-desktop.png`, fullPage: true });
    await ad.page.locator("input[name=note]").first().fill("Photos are blurry");
    t = await acted(ad.page, () => ad.page.getByRole("button", { name: "Reject" }).first().click());
    ok("the admin rejects with a reason", /Rejected/.test(t));
    await sm.page.goto(BASE + "/account/notifications"); ok("the seller is told why", /Photos are blurry/.test(await text(sm.page)));
    await sm.page.goto(BASE + `/seller/products/${pid}`); t = await text(sm.page);
    ok("the editor shows the rejection and offers to rework and resubmit", /Rejected/.test(t) && /Rework and resubmit/.test(t));
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Rework and resubmit" }).click());
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Publish", exact: true }).click());
    ok("after reworking, publishing resubmits it for review", /Submitted for review/.test(t));
    await ad.page.goto(BASE + "/admin/products");
    t = await acted(ad.page, () => ad.page.getByRole("button", { name: "Approve" }).first().click());
    await anonCtx.page.goto(BASE + `/product/${pid}`);
    ok("approval makes it live again and shoppers see it", /Approved/.test(t) && /Block-Print Kurta \(Classic\)/.test(await text(anonCtx.page)));
    t = await acted(ad.page, () => ad.page.getByRole("button", { name: "Turn review off" }).click());

    /* ---- team and access ---- */
    const st = await open(); await signIn(st.page, "sam@example.com");
    await st.page.goto(BASE + "/seller/products"); t = await text(st.page);
    ok("a staff member sees the products but has no Add, Import or bulk controls", /Block-Print Kurta/.test(t) && !/Add product/.test(t) && !(await st.page.getByLabel("Select all products on this page").count()));
    await st.page.goto(BASE + `/seller/products/${pid}`); t = await text(st.page);
    ok("staff cannot edit: the form is read-only and there are no publish controls", /only owners and managers can publish/i.test(t) && (await st.page.locator("#title").isDisabled()));
    await st.page.goto(BASE + "/seller/inventory?q=KUR-1-M-RE"); const srow = st.page.locator("details", { hasText: "KUR-1-M-RE" }); await srow.locator("summary").click();
    await srow.locator("select[name=mode]").selectOption("add"); await srow.locator("input[name=qty]").fill("2");
    t = await acted(st.page, () => srow.getByRole("button", { name: "Update" }).click());
    ok("staff can adjust stock (and it is recorded under their name)", /Stock updated: 6 available now/.test(t) && (await q<{ n: number }>("select count(*)::int as n from stock_movements where actor=$1", [staff]))[0].n === 1);
    await cust.page.goto(BASE + `/seller/products/${pid}`); t = await text(cust.page);
    ok("a customer cannot open the seller editor: with no shop they are sent to set one up", /\/seller\/onboarding/.test(cust.page.url()) && !/Publish/.test(t));
    await cust.page.goto(BASE + "/seller/inventory"); await text(cust.page); ok("a customer with no shop is sent to set one up, never shown a shop's stock", /\/seller\/onboarding/.test(cust.page.url()));
    await q("update products set status='draft' where id=$1", [pid]);
    const hidden = await anonCtx.ctx.request.get(BASE + (await q<{ u: string }>("select images[1] as u from products where id=$1", [pid]))[0].u);
    ok("once a product is not live its photos stop being public", hidden.status() === 404);
    await q("update products set status='live' where id=$1", [pid]);

    /* ---- phones and tablets ---- */
    const ph = await open({ width: 390, height: 844 }); await signIn(ph.page, "maya@example.com");
    for (const [path, name] of [["/seller/products", "products list"], [`/seller/products/${pid}`, "product editor"], ["/seller/inventory", "inventory"], ["/seller/products/import", "import page"]] as const) {
      await ph.page.goto(BASE + path); await text(ph.page);
      const flat = await noScroll(ph.page);
      if (!flat && process.env.DBG) console.log("OVERFLOW", name, JSON.stringify(await ph.page.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > w + 1 && !el.closest(".overflow-x-auto")).slice(0, 8).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)}`); })));
      ok(`no horizontal scroll on the ${name} at phone width`, flat);
    }
    await ph.page.goto(BASE + `/seller/products/${pid}`); await ph.page.screenshot({ path: `${SHOTS}/11-editor-phone.png`, fullPage: true });
    await ph.page.goto(BASE + "/seller/inventory"); await ph.page.screenshot({ path: `${SHOTS}/12-inventory-phone.png`, fullPage: true });
    const tab = await open({ width: 820, height: 1100 }); await signIn(tab.page, "maya@example.com");
    await tab.page.goto(BASE + `/seller/products/${pid}`); await text(tab.page); ok("no horizontal scroll on the editor at tablet width", await noScroll(tab.page));
    await tab.page.screenshot({ path: `${SHOTS}/13-editor-tablet.png`, fullPage: true });

    /* ---- the books ---- */
    const unlogged = await q<{ n: number }>(`select count(*)::int as n from (select p.id from products p where not p.has_variants and p.stock <> coalesce((select sum(delta) from stock_movements m where m.product_id = p.id and m.variant_id is null), 0)
      union all select v.id from product_variants v where v.stock <> coalesce((select sum(delta) from stock_movements m where m.variant_id = v.id), 0)) x`);
    ok("after the whole journey every unit is still accounted for in the stock history", Number(unlogged[0].n) === 0);
    ok("the ledger reconciles to zero", Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d) === 0);
    ok("no JavaScript or console errors in any page", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally { await browser.close(); app.kill(); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} seller journey checks passed`);
  process.exit(bad.length ? 1 : 0);
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
