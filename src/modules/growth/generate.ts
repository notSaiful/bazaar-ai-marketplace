/**
 * AI campaign generation grounded in the seller's real catalogue and recent sales. The model proposes; the server validates the
 * shape (Zod), flags any price, discount or shipping claim that is not backed by catalogue data, and stores everything as a
 * hypothesis with its provider/model/prompt version. With no model available a deterministic, still-grounded sample is used and labelled.
 */
import type { Sql } from "../../lib/commerce/postgres";
import { generateStructured, registerPrompt, type AiResult, type Env } from "../../lib/ai/structured";
import type { AiProvider } from "../../lib/ai/providers";
import { formatINR } from "../../lib/money";
import { StrategySchema, type Strategy } from "./schemas";
import { assertOwns, getCampaign, saveGenerated } from "./repo";

export const CAMPAIGN_PROMPT = registerPrompt({ id: "growth.campaign", version: 1 });

export interface Fact { title: string; pricePaise: number; stock: number; unitsSold30d: number }

/** Returns a warning for each money amount that is not a catalogue price, and for discount/sale/free-shipping wording. */
export function groundingWarnings(text: string, allowedPaise: number[]): string[] {
  const allowed = new Set(allowedPaise.map((p) => p / 100));
  const out: string[] = [];
  // Amounts written before the currency (₹499, Rs 499, INR 499) and after it (499 INR, 499 rupees, 499/-).
  const amounts = [...text.matchAll(/(?:₹|Rs\.?|INR)\s?([\d,]+(?:\.\d{1,2})?)/gi), ...text.matchAll(/([\d,]+(?:\.\d{1,2})?)\s?(?:INR|rupees?|Rs\b\.?|\/-)/gi)];
  for (const m of amounts) {
    const v = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(v) && !allowed.has(v)) out.push(`The price ₹${v} is not a price in your catalogue`);
  }
  if (/\b\d{1,3}\s?%\s?(off|discount)|\b(flat|upto|up to)\b[^.]{0,20}\boff\b|\bsale\b|\bdiscount\b|\bfree (shipping|delivery)\b/i.test(text))
    out.push("Mentions a discount, sale or free delivery that is not configured in the marketplace");
  return [...new Set(out)];
}

/** A schema-valid strategy built only from the facts (used when no model is available). */
export function sampleStrategy(name: string, objective: string, facts: Fact[]): Strategy {
  const lead = facts[0];
  const list = facts.slice(0, 3).map((f) => f.title).join(", ");
  const verb = { sales: "Shop now", awareness: "Discover", clearance: "Grab yours", launch: "Be the first" }[objective] ?? "Shop now";
  return {
    positioning: `${name}: ${list}, made and sold by one independent seller on Bazaar.`,
    audienceHypotheses: [
      { segment: "Repeat buyers of this seller", why: "They already trust the shop; test this before spending on cold audiences." },
      { segment: "Gift shoppers", why: `${lead.title} at ${formatINR(lead.pricePaise)} suits a gifting budget; confirm with early clicks.` },
    ],
    angles: [
      { name: "Maker story", hook: `Meet the maker behind ${lead.title}.` },
      { name: "Everyday use", hook: `How ${lead.title} fits into a normal week.` },
    ],
    captions: [`${lead.title} is here. ${verb} on Bazaar.`, `${list}: handpicked by the seller. ${verb}.`],
    hashtags: ["#bazaar", "#handmade", "#shoplocal"],
    reelScripts: [{ title: `${lead.title} in 15 seconds`, scenes: [
      { seconds: 4, visual: `Close-up of ${lead.title}`, voiceover: `This is ${lead.title}.` },
      { seconds: 6, visual: "Seller packing the order", voiceover: "Packed and shipped by the seller." },
      { seconds: 5, visual: "Product with the page link on screen", voiceover: `${verb} from the link.` },
    ] }],
    callsToAction: [verb, "See the collection"],
    landingSections: [
      { type: "hero", heading: name, body: `${list}.` },
      { type: "benefits", heading: "Why buy from this seller", body: "Sold directly by an independent seller. Payment is handled by the marketplace." },
      { type: "story", heading: "About the shop", body: "Every order is packed by the seller who made or chose the product." },
    ],
    calendar: [{ day: 1, platform: "instagram", idea: `Announce ${lead.title}` }, { day: 4, platform: "instagram", idea: "Maker story reel" }, { day: 7, platform: "whatsapp", idea: "Share the page with past buyers" }],
    metricsToWatch: ["Visitors to the page", "Add-to-cart rate", "Orders and revenue from this page"],
    budgetNote: "Spend only what you can afford to test; enter your real ad spend afterwards to see return on spend.",
  };
}

export async function loadFacts(sql: Sql, campaignId: string): Promise<Fact[]> {
  const rows = await sql.query<{ title: string; price_paise: number; stock: number; units: number }>(
    `select p.title, p.price_paise::float8 as price_paise, p.stock,
            coalesce((select sum(i.qty) from order_items i join orders o on o.id = i.order_id
                      where i.product_id = p.id and o.status not in ('pending_payment','cancelled','refunded') and o.created_at > now() - interval '30 days'), 0)::int as units
     from campaign_products cp join products p on p.id = cp.product_id where cp.campaign_id = $1::uuid order by p.title`, [campaignId]);
  return rows.map((r) => ({ title: r.title, pricePaise: Number(r.price_paise), stock: Number(r.stock), unitsSold30d: Number(r.units) }));
}

export async function generateCampaign(sql: Sql, vendorId: string, campaignId: string, deps: { env?: Env; provider?: AiProvider } = {}): Promise<AiResult<Strategy> & { warnings?: string[] }> {
  await assertOwns(sql, vendorId, campaignId);
  const { campaign } = await getCampaign(sql, vendorId, campaignId);
  const facts = await loadFacts(sql, campaignId);
  const brief = { campaign: campaign.name, objective: campaign.objective, channel: campaign.channel, budgetRupees: Number(campaign.budget_paise) / 100, products: facts.map((f) => ({ title: f.title, priceRupees: f.pricePaise / 100, inStock: f.stock, unitsSoldLast30Days: f.unitsSold30d })) };
  const r = await generateStructured({
    feature: "growth.campaign", prompt: CAMPAIGN_PROMPT, schema: StrategySchema, env: deps.env, provider: deps.provider,
    system: [
      "You are a marketing strategist for one independent seller on an Indian marketplace. Reply with ONLY a JSON object.",
      "Use only the facts provided. Do not invent product features, materials, certifications, ratings, reviews or customer quotes.",
      "Do not state any price except those provided. Do not mention discounts, sales, offers or free shipping: none are configured.",
      "Everything you write is a hypothesis for the seller to review, not a verified result.",
      "Keys and HARD LIMITS (output is rejected if any is broken; keep everything short):",
      "positioning (string, max 300 chars); audienceHypotheses (2 items {segment max 80, why max 160}); angles (2 items {name max 40, hook max 120});",
      "captions (exactly 3 strings, each 20 to 200 chars); hashtags (4 to 6 strings, each starting with # and one word); reelScripts (exactly 1 item {title max 60, scenes: 3 to 4 items {seconds 3 to 8, visual max 100, voiceover max 120}});",
      "callsToAction (2 strings, each max 40 chars); landingSections (exactly 3 items {type one of hero|benefits|story, heading max 70, body max 250});",
      "calendar (3 items {day 1 to 14, platform one of instagram|facebook|youtube|whatsapp, idea max 120}); metricsToWatch (3 strings max 60 chars); budgetNote (string max 200).",
    ].join("\n"),
    user: JSON.stringify(brief),
    sample: () => sampleStrategy(campaign.name, campaign.objective, facts),
  });
  if (!r.ok) return r;
  const allowed = [...facts.map((f) => f.pricePaise), Number(campaign.budget_paise)];
  const s = r.data;
  const warn = (text: string) => groundingWarnings(text, allowed);
  const assets = [
    ...s.captions.map((c, i) => ({ kind: "caption", title: `Caption ${i + 1}`, body: { text: c }, warnings: warn(c) })),
    { kind: "hashtags", title: "Hashtags", body: { tags: s.hashtags }, warnings: [] as string[] },
    ...s.reelScripts.map((rs) => ({ kind: "script", title: rs.title, body: rs, warnings: warn(rs.scenes.map((x) => x.voiceover + " " + x.visual).join(" ")) })),
    ...s.reelScripts.map((rs) => ({ kind: "reel_storyboard", title: `Storyboard: ${rs.title}`, body: { totalSeconds: rs.scenes.reduce((a, x) => a + x.seconds, 0), scenes: rs.scenes, note: "A storyboard to shoot or send to a video tool. It is not a finished video." }, warnings: [] as string[] })),
  ];
  // Everything the model wrote is scanned, not only the captions: positioning, angles, calls to action and the page copy.
  const landingWarnings = [...new Set([...s.landingSections.flatMap((x) => warn(`${x.heading} ${x.body}`)), ...warn(s.positioning), ...s.angles.flatMap((a) => warn(`${a.name} ${a.hook}`)), ...s.callsToAction.flatMap((c) => warn(c)), ...warn(s.budgetNote)])];
  await saveGenerated(sql, vendorId, campaignId, s, { ...r.meta, groundedOn: "catalogue and last-30-days sales", landingWarnings }, assets);
  return { ...r, warnings: [...new Set([...assets.flatMap((a) => a.warnings), ...landingWarnings])] };
}
