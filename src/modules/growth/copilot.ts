/**
 * Seller Marketing Copilot. It answers only from the seller's own campaign, funnel, order and inventory records through four typed,
 * read-only tools. No free-form SQL, no model deciding what to read, no other seller's data. Each answer lists the facts it used,
 * which numbers are measured vs seller-reported vs unavailable, and where the sample is too small to trust.
 */
import type { Sql } from "../../lib/commerce/postgres";
import { formatINR } from "../../lib/money";
import { campaignReport, listCampaigns, type CampaignReport } from "./repo";

export interface CopilotAnswer { answer: string; tools: string[]; facts: unknown[]; uncertainty: string[] }
const SMALL = 30;

async function reports(sql: Sql, vendorId: string) {
  const cs = await listCampaigns(sql, vendorId);
  return Promise.all(cs.map(async (c) => ({ c, r: await campaignReport(sql, vendorId, c.id) })));
}
const rate = (n: number | null) => (n === null ? "not enough data" : `${(n * 100).toFixed(1)}%`);

export async function askMarketingCopilot(sql: Sql, vendorId: string, question: string): Promise<CopilotAnswer> {
  const q = question.toLowerCase();
  const uncertainty: string[] = [];
  const small = (r: CampaignReport) => r.measured.visitors < SMALL && uncertainty.push(`Only ${r.measured.visitors} visitors so far on one campaign; treat its rates as a rough hint, not a result.`);

  if (/(roas|spend|return on|cost)/.test(q)) {
    const all = await reports(sql, vendorId);
    if (!all.length) return { answer: "You have no campaigns yet.", tools: ["campaign_report"], facts: [], uncertainty };
    const lines = all.map(({ c, r }) => r.seller_reported.ad_spend_paise === null
      ? `${c.name}: ad spend not entered, so return on spend is unavailable. Net revenue from the page is ${formatINR(r.measured.net_revenue_paise)}.`
      : `${c.name}: you reported ${formatINR(Number(r.seller_reported.ad_spend_paise))} spend; net revenue ${formatINR(r.measured.net_revenue_paise)}; return on spend ${r.seller_reported.roas ?? "n/a"} (seller-reported spend).`);
    all.forEach(({ r }) => small(r));
    return { answer: lines.join("\n") + "\nThe marketplace cannot see what ad platforms charged you; spend is only what you enter.", tools: ["campaign_report"], facts: all.map((x) => x.r), uncertainty };
  }
  if (/(convert|not buying|drop|visit|funnel|abandon)/.test(q)) {
    const all = (await reports(sql, vendorId)).filter(({ r }) => r.measured.visitors > 0);
    if (!all.length) return { answer: "No visitors have reached any of your pages yet, so there is nothing to diagnose.", tools: ["campaign_report"], facts: [], uncertainty };
    const lines = all.map(({ c, r }) => {
      const m = r.measured; small(r);
      const stages: [string, number][] = [["visit a page", m.visitors], ["view a product", m.product_views], ["add to cart", m.add_to_cart], ["start checkout", m.checkouts_started], ["pay", m.orders]];
      let worst = "", lost = -1;
      for (let i = 1; i < stages.length; i++) { const drop = stages[i - 1][1] === 0 ? 0 : 1 - Math.min(stages[i][1], stages[i - 1][1]) / stages[i - 1][1]; if (drop > lost && stages[i - 1][1] > 0) { lost = drop; worst = `${stages[i - 1][0]} -> ${stages[i][0]}`; } }
      return `${c.name}: ${m.visitors} visitors, ${m.add_to_cart} add-to-cart, ${m.orders} paid orders (visitor-to-order ${rate(m.visitor_to_order_rate)}). Biggest drop: ${worst} (${(lost * 100).toFixed(0)}% lost).`;
    });
    return { answer: lines.join("\n"), tools: ["campaign_report"], facts: all.map((x) => x.r), uncertainty };
  }
  if (/(stock|inventory|running low|low on)/.test(q)) {
    const rows = await sql.query<{ name: string; title: string; stock: number; threshold: number }>(
      `select c.name, p.title, p.stock, p.low_stock_threshold as threshold from campaigns c join campaign_products cp on cp.campaign_id = c.id join products p on p.id = cp.product_id
       where c.vendor_id = $1::uuid and c.status in ('draft','active') and p.stock <= p.low_stock_threshold order by p.stock, p.title`, [vendorId]);
    return { answer: rows.length ? rows.map((r) => `${r.title} (campaign ${r.name}): ${r.stock} left${Number(r.stock) === 0 ? ", sold out: pause promotion" : ""}.`).join("\n") : "None of the products in your active campaigns are low on stock.", tools: ["promoted_stock"], facts: rows, uncertainty };
  }
  if (/(which products|what should i promote|promote)/.test(q)) {
    const rows = await sql.query<{ title: string; stock: number; units: number }>(
      `select p.title, p.stock, coalesce((select sum(i.qty) from order_items i join orders o on o.id = i.order_id where i.product_id = p.id and o.status not in ('pending_payment','cancelled','refunded') and o.created_at > now() - interval '30 days'),0)::int as units
       from products p where p.vendor_id = $1::uuid and p.status = 'live' and p.stock > 0 order by units desc, p.stock desc limit 5`, [vendorId]);
    if (!rows.length) return { answer: "You have no live, in-stock products to promote.", tools: ["product_sales"], facts: [], uncertainty };
    uncertainty.push("Based on units sold in the last 30 days and current stock only; it does not know seasonality or margins.");
    return { answer: "Strongest candidates (recent sales, in stock):\n" + rows.map((r) => `${r.title}: ${r.units} sold in 30 days, ${r.stock} in stock.`).join("\n"), tools: ["product_sales"], facts: rows, uncertainty };
  }
  if (/(revenue|most|best|top|sales|earn)/.test(q)) {
    const all = (await reports(sql, vendorId)).sort((a, b) => b.r.measured.net_revenue_paise - a.r.measured.net_revenue_paise);
    if (!all.length) return { answer: "You have no campaigns yet.", tools: ["campaign_report"], facts: [], uncertainty };
    all.forEach(({ r }) => small(r));
    const withSales = all.filter((x) => x.r.measured.orders > 0);
    const head = withSales.length ? `${withSales[0].c.name} brought the most: ${formatINR(withSales[0].r.measured.net_revenue_paise)} net from ${withSales[0].r.measured.orders} paid order(s).` : "None of your campaigns has a paid order through its page yet.";
    return { answer: head + "\n" + all.map(({ c, r }) => `${c.name}: ${formatINR(r.measured.net_revenue_paise)} net, ${r.measured.orders} orders, ${r.measured.visitors} visitors`).join("\n") + "\nOnly orders placed through a campaign page are counted.", tools: ["campaign_report"], facts: all.map((x) => x.r), uncertainty };
  }
  return { answer: "I can answer from your own data: which campaign earned the most, return on spend (from the spend you entered), why visitors are not buying, which promoted products are low on stock, and which products to promote.", tools: [], facts: [], uncertainty };
}
