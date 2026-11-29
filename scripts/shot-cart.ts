import { chromium } from "playwright-core";
const base = "http://localhost:3220", out = process.argv[2];
(async () => {
  const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  for (const [w, theme] of [[1440, "light"], [390, "light"], [1440, "dark"]] as const) {
    const ctx = await b.newContext({ viewport: { width: w, height: w < 700 ? 844 : 900 } });
    await ctx.addInitScript(([t, c]) => { try { localStorage.setItem("theme", t); localStorage.setItem("bazaar_cart", c); } catch {} }, [theme, JSON.stringify([{ productId: "p_09", qty: 1 }, { productId: "p_29", qty: 2 }, { productId: "p_06", qty: 1 }])] as const);
    const p = await ctx.newPage();
    for (const path of ["/cart", "/checkout"]) {
      await p.goto(base + path); await p.waitForLoadState("networkidle").catch(() => {}); await p.waitForTimeout(800);
      await p.screenshot({ path: `${out}/${path.slice(1)}-${w}-${theme}.png`, fullPage: true });
    }
    await ctx.close();
  }
  await b.close();
})();
