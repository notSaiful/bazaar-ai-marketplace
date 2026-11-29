import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
/**
 * Browser journey for Growth Studio against the real app + real local PostgreSQL:
 * seller creates a campaign, strategy, page, publishes -> a separate buyer arrives with UTM tags, checks out, pays -> seller sees the
 * attributed result and asks the copilot. Also privacy, cross-seller isolation, and screenshots at desktop and phone widths.
 *   (see npm run e2e:growth) needs: DATABASE_URL set for the server, AI_PROVIDER=mock for determinism.
 */
const BASE = process.env.E2E_BASE ?? "http://localhost:3105";
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots";
mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, cond, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errors = [];
const watch = (p, who) => { p.on("pageerror", (e) => errors.push(`${who} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${who} console: ${m.text()}`); }); };

/* ---------- seller ---------- */
const sellerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const seller = await sellerCtx.newPage(); watch(seller, "seller");
await sellerCtx.request.post(`${BASE}/api/role?role=seller&sid=s_rangrez`);
await seller.goto(BASE + "/seller/growth");
await seller.getByRole("heading", { name: "New campaign" }).waitFor();
ok("Growth Studio opens for a seller (database connected)", (await seller.locator("body").innerText()).includes("Growth Studio"));
const name = "E2E Diwali Lights " + Date.now().toString().slice(-5);
await seller.fill("input[name=name]", name);
const boxes = seller.locator("input[name=products]");
await boxes.nth(0).check(); await boxes.nth(1).check();
await seller.screenshot({ path: `${SHOTS}/1-seller-new-campaign-desktop.png`, fullPage: true });
await seller.getByRole("button", { name: "Create campaign" }).click();
await seller.waitForURL(/\/seller\/growth\/[0-9a-f-]{36}/);
const campaignUrl = seller.url().split("?")[0];
ok("a campaign is created and its workspace opens", (await seller.locator("body").innerText()).includes(name));
await seller.getByRole("button", { name: "Generate strategy" }).click();
await seller.getByText("Sample strategy:").waitFor({ timeout: 60000 });
let body = await seller.locator("body").innerText();
ok("a strategy is generated and clearly labelled as a sample when no model runs", /Sample strategy/.test(body) && /hypothes/i.test(body));
ok("creative drafts are listed, including a storyboard that says it is not a video", /storyboard/i.test(body) && /not produce finished videos/i.test(body));
await seller.getByRole("button", { name: "Create landing page" }).click();
await seller.getByRole("button", { name: "Publish" }).waitFor();
await seller.getByRole("button", { name: "Publish" }).click();
await seller.locator("a[href^='/c/']").first().waitFor();
const href = await seller.locator("a[href^='/c/']").first().getAttribute("href");
ok("the landing page is published with a public link", !!href && /^\/c\/[a-z0-9-]+$/.test(href), href ?? "");
await seller.screenshot({ path: `${SHOTS}/2-seller-campaign-desktop.png`, fullPage: true });

/* ---------- a separate buyer ---------- */
const buyerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
const buyer = await buyerCtx.newPage(); watch(buyer, "buyer");
const beacon = buyer.waitForResponse((r) => r.url().includes("/api/growth/event") && r.request().method() === "POST");
await buyer.goto(`${BASE}${href}?utm_source=instagram&utm_medium=reel&utm_campaign=e2e`);
ok("the visit beacon is accepted", (await beacon).status() === 200);
await buyer.screenshot({ path: `${SHOTS}/3-public-page-phone.png`, fullPage: true });
const pageText = await buyer.locator("body").innerText();
ok("the public page shows real prices from the catalogue and no seller financials", /₹/.test(pageText) && !/commission|payout/i.test(pageText));
await buyer.fill("input[name=name]", "Asha Buyer"); await buyer.fill("input[name=phone]", "9999999999"); await buyer.fill("input[name=pincode]", "411001");
await buyer.fill("input[name=address]", "12 MG Road"); await buyer.fill("input[name=city]", "Pune");
await buyer.getByRole("button", { name: "Continue to payment" }).click();
await buyer.waitForURL(/\/pay\/[0-9a-f-]{36}/);
const payUrl = buyer.url();
ok("checkout lands on a review-and-pay page with the real total", /Pay ₹/.test(await buyer.locator("body").innerText()));
await buyer.screenshot({ path: `${SHOTS}/4-pay-phone.png`, fullPage: true });
await buyer.getByRole("button", { name: /^Pay ₹/ }).click();
await buyer.waitForURL(/\/thanks\/[0-9a-f-]{36}/);
const thanks = await buyer.locator("body").innerText();
ok("payment confirms the order; the buyer sees items and totals only", /Order confirmed/.test(thanks) && /Paid/.test(thanks) && !/commission|payout|platform fee/i.test(thanks));
await buyer.screenshot({ path: `${SHOTS}/5-thanks-phone.png`, fullPage: true });

/* ---------- a stranger cannot reach this buyer's checkout ---------- */
const strangerCtx = await browser.newContext(); const stranger = await strangerCtx.newPage();
const sr = await stranger.goto(payUrl);
ok("another visitor cannot open someone else's pay page (404)", sr.status() === 404);
const sr2 = await stranger.request.post(`${BASE}/api/growth/pay`, { form: { slug: href.replace("/c/", ""), group: payUrl.split("/pay/")[1] } });
ok("another visitor cannot pay someone else's order (403)", sr2.status() === 403);

/* ---------- seller sees the attributed result ---------- */
await seller.goto(campaignUrl);
await seller.getByRole("heading", { name: "4. Results" }).waitFor();
body = (await seller.locator("body").innerText()).replace(/\s+/g, " ");
ok("the seller sees 1 visitor and 1 paid order from the page", /visitors 1\b/i.test(body) && /paid orders 1\b/i.test(body), body.match(/visitors \d+ add to cart \d+ paid orders \d+ net revenue ₹[\d,.]+/i)?.[0] ?? "");
ok("not-measurable items are listed as unavailable and spend is seller-reported", /Not available:/.test(body) && /seller-reported/i.test(body));
await seller.screenshot({ path: `${SHOTS}/6-seller-results-desktop.png`, fullPage: true });
await seller.goto(`${campaignUrl}?ask=${encodeURIComponent("Which campaign generated the most revenue?")}`);
await seller.getByText("No AI model wrote this").waitFor();
body = await seller.locator("body").innerText();
ok("the copilot answers from the real numbers and names the campaign", body.includes(name) && /brought the most/.test(body) && /No AI model wrote this/.test(body));
await seller.goto(`${campaignUrl}?ask=${encodeURIComponent("Write me a poem")}`);
await seller.getByText("No AI model wrote this").waitFor();
ok("the copilot declines questions outside the data it can read", /from your own data/i.test(await seller.locator("body").innerText()));

/* ---------- another seller cannot see this campaign ---------- */
await sellerCtx.request.post(`${BASE}/api/role?role=seller&sid=s_ghar`);
await seller.goto(campaignUrl);
await seller.getByText("could not be found").waitFor();
ok("another seller gets 'not found' for this campaign", !(await seller.locator("body").innerText()).includes(name));
await seller.goto(BASE + "/seller/growth");
await seller.getByRole("heading", { name: "New campaign" }).waitFor();
ok("another seller's campaign list does not include it", !(await seller.locator("body").innerText()).includes(name));

/* ---------- phone layout of the seller workspace ---------- */
await sellerCtx.request.post(`${BASE}/api/role?role=seller&sid=s_rangrez`);
await seller.setViewportSize({ width: 390, height: 844 });
await seller.goto(campaignUrl);
await seller.getByRole("heading", { name: "4. Results" }).waitFor();
const overflow = await seller.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
ok("the seller workspace has no horizontal scroll at phone width", overflow <= 1, `overflow=${overflow}px`);
await seller.screenshot({ path: `${SHOTS}/7-seller-campaign-phone.png`, fullPage: true });
const bOverflow = await buyer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
ok("the public page has no horizontal scroll at phone width", bOverflow <= 1, `overflow=${bOverflow}px`);

ok("no page errors or console errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} passed; screenshots in ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
