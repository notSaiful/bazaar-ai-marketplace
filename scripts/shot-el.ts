/** Screenshot one element after scrolling it into view:  npx tsx scripts/shot-el.ts <url> <css-selector> <out.png> [width] */
import { chromium } from "playwright-core";
const [url, sel, out, w = "1440"] = process.argv.slice(2);
void (async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const p = await (await b.newContext({ viewport: { width: Number(w), height: 900 } })).newPage();
  await p.goto(url, { waitUntil: "networkidle" });
  const el = p.locator(sel).first(); await el.scrollIntoViewIfNeeded(); await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelectorAll("[data-reveal]").forEach((e) => e.classList.add("in")));
  await el.screenshot({ path: out }); await b.close();
})();
