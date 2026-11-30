import type { Product } from "./types";

/**
 * Read-only product suggestions computed from the catalogue's own tags (no purchase data, so nothing here
 * claims "people also bought"). Used by the gift finder and the product page's "Goes well with" row.
 */
const has = (p: Product, ...words: string[]) => words.some((w) => p.tags.includes(w));

export interface GiftOccasion { slug: string; emoji: string; match: (p: Product) => boolean }
export const GIFT_OCCASIONS: GiftOccasion[] = [
  { slug: "christmas", emoji: "🎄", match: (p) => p.category === "festive" && !has(p, "newyear") },
  { slug: "mom", emoji: "💐", match: (p) => has(p, "mom", "maa", "womens", "ladies") },
  { slug: "dad", emoji: "👔", match: (p) => has(p, "papa", "dad", "mens") },
  { slug: "brother", emoji: "🎀", match: (p) => has(p, "rakhi", "bhai", "brother", "mens") },
  { slug: "diwali", emoji: "🪔", match: (p) => has(p, "diwali", "festive", "tyohar", "pooja", "puja") },
  { slug: "wedding", emoji: "💍", match: (p) => has(p, "wedding", "shaadi", "bridal", "dulhan") },
  { slug: "home", emoji: "🏡", match: (p) => p.category === "home" },
  { slug: "under1000", emoji: "🏷️", match: (p) => p.price < 1000_00 },
];

/** Gift ideas for an occasion (or all gift-tagged products): in stock first, gift-tagged first, then best rated. */
export function giftIdeas(products: Product[], slug?: string): Product[] {
  const occ = GIFT_OCCASIONS.find((o) => o.slug === slug);
  const list = products.filter((p) => (occ ? occ.match(p) : has(p, "gift")));
  return list.sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || Number(has(b, "gift")) - Number(has(a, "gift")) || b.rating - a.rating);
}

/** Sub-groups of the Christmas & New Year collection (/christmas), by product tag. */
export const XMAS_GROUPS = [
  { slug: "decor", tag: "xdecor", emoji: "🎄" },
  { slug: "wear", tag: "xwear", emoji: "🎅" },
  { slug: "toys", tag: "xtoys", emoji: "🧸" },
  { slug: "gifts", tag: "xgifts", emoji: "🎁" },
  { slug: "newyear", tag: "newyear", emoji: "🎉" },
] as const;

// Tags that say little about what goes together.
const WEAK = new Set(["gift", "sasta", "set", "box", "c", "daily", "deal", "christmas", "newyear", "xdecor", "xwear", "xtoys", "xgifts"]);

/**
 * "Goes well with": products sharing meaningful tags (e.g. diwali, pooja, wedding), a little extra for the
 * same maker or a different kind of item, then best rated. In stock only; topped up from the same maker.
 */
export function goesWellWith(p: Product, products: Product[], n = 4): Product[] {
  const mine = p.tags.filter((t) => !WEAK.has(t));
  const scored = products
    .filter((q) => q.id !== p.id && q.stock > 0)
    .map((q) => {
      const shared = q.tags.filter((t) => mine.includes(t)).length;
      const score = shared * 2 + (shared && q.sellerId === p.sellerId ? 1 : 0) + (shared && q.category !== p.category ? 0.5 : 0);
      return { q, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.q.rating - a.q.rating)
    .map((x) => x.q);
  const fill = products.filter((q) => q.id !== p.id && q.stock > 0 && q.sellerId === p.sellerId && !scored.includes(q)).sort((a, b) => b.rating - a.rating);
  return [...scored, ...fill].slice(0, n);
}
