/** Screenshot helper for design review:  npx tsx scripts/shot.ts <base> <outdir> <role|-> <path>[:w[:full]] ...   e.g. npx tsx scripts/shot.ts http://localhost:3220 /tmp/s - /:1440 /:390:full */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
async function main() {
  const [base, out, role, ...specs] = process.argv.slice(2); mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  for (const spec of specs) {
    const [path, w = "1440", full] = spec.split(":"); const ctx = await b.newContext({ viewport: { width: Number(w), height: Number(w) < 700 ? 844 : 900 } });
    if (process.env.THEME) await ctx.addInitScript((t) => { try { localStorage.setItem("theme", t); } catch { /* storage unavailable */ } }, process.env.THEME);
    if (role && role !== "-") { await ctx.request.post(`${base}/api/role?role=${role}`); if (role === "seller") await ctx.request.post(`${base}/api/role?sid=s_rangrez`); }
    const p = await ctx.newPage(); const errs: string[] = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(base + path.replace(/@/g, ":"), { waitUntil: "domcontentloaded" }); await p.waitForLoadState("networkidle").catch(() => {});
    // Scroll the whole page once so deferred (lazy) images mount before a full-page capture.
    await p.evaluate(async () => { const h = document.body.scrollHeight; for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
    await p.evaluate(() => document.querySelectorAll("[data-reveal]").forEach((e) => e.classList.add("in"))); await p.waitForTimeout(400);
    const name = `${(path === "/" ? "home" : path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""))}-${w}${full ? "-full" : ""}.png`;
    await p.screenshot({ path: `${out}/${name}`, fullPage: !!full }); console.log(name, errs.length ? `ERRORS: ${errs[0]}` : "ok"); await ctx.close();
  }
  await b.close();
}
void main().catch((e) => { console.error(e); process.exit(1); });
