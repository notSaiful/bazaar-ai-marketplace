# DESIGN REFERENCES (2026-11-29)

## How this research was done, and its limits
References were read through a web-fetch tool. What each source actually yielded:

| Source | Result |
|---|---|
| Framer "E-commerce" template page | **Useful.** Described itself as having "the feel of a print magazine": full-bleed photo hero with a word-by-word headline reveal, square-edged product photography with thin dividers, a forest-green and cream palette, a floating pill navigation, a slide-out cart with a free-shipping progress bar, product CMS fields (price, badge, category, rating, featured), related items, a homepage order of category grid, bestsellers, new arrivals, reviews, FAQ, newsletter, and a Journal with read time. Eleven pages in all. |
| Framer e-commerce category listing | Names, creators and prices only (for example Kannelur, Ourlett, Kestrel Outerwear, Orveli). Sorted by vertical (fashion, beauty, furniture, food, wellness). No design detail in the listing. |
| Awwwards e-commerce category | Names and the site-wide tag list only (Minimal, Storytelling, Typography, Microinteractions, Unusual Navigation, Horizontal Layout and others). No per-site description, so no pattern could be tied to a specific site. |
| Dribbble (three search pages) | **Blocked**: automated requests returned empty responses. Nothing was learned from them. |
| Shopify Polaris layout guidance | The URL now redirects to a different host; it was not followed. Nothing was learned from it. |

So the **storefront** direction rests on the Framer template evidence above plus general editorial-commerce practice. The **seller and admin** direction rests on well-established, publicly documented admin design practice (Shopify Polaris, Stripe Dashboard, Linear, Vercel dashboards) as I know it. It was *not* fetched or verified this session, and is labelled that way here.

## What was adopted, and where it shows up
| Pattern | Source | In Bazaar |
|---|---|---|
| Print-magazine feel: large serif headline, thin dividers, warm restrained palette | Framer template | Paper and ink palette, Fraunces display type, hairline rules instead of heavy cards |
| Homepage sequence: category grid, collections, bestsellers, new arrivals, makers, trust, story | Framer template | `src/app/(home)/page.tsx` |
| Lightweight navigation with few top-level links | Framer template | Header: wordmark, Shop, Collections, Makers, search |
| Square, uncropped studio photography on a neutral ground | Framer template | Cards crop craft photographs to 4:5; white-background studio shots (electronics) are contained on paper |
| Product card as structured fields: badge, price, rating, maker | Framer template | Discount chip, maker line, price with struck MRP, rating |
| Restrained motion: fade-ins, hover zoom, headline rise | Framer template | CSS `rise` and reveal, 1.035 hover zoom, Motion crossfade in the product gallery, all off under `prefers-reduced-motion` |
| Brand story block | Framer template (Journal) | Story band on the homepage; a Journal is not built |
| One navigation per workspace, dense hairline tables, tabular numerals, status badges, KPI strip, bulk-action bar | Established admin practice (not fetched) | Seller orders and product tables, inventory list, one sidebar (tabs only on small screens) |

## Deliberately not done
- No copying of any site's layout, assets, code or branding: the identity (palette, type pairing, collage, collections, copy) is original.
- No full-bleed scroll-jacking or parallax: they cost performance and add little for a catalogue of 40 to 4,000 products.
- Not built from the references yet (recorded as backlog): free-shipping progress bar in the cart, Journal, newsletter, FAQ, a word-by-word headline reveal.

## Image direction
All 40 demo photographs were reviewed on a contact sheet. The strongest and most coherent (diya, kundan jhumkas, block-print textiles, honey, copper, spices, pearls, anklets) are chosen for hero, collections and bestsellers; the weakest (studio shots of chargers and cables, museum display cases, cluttered scenes) stay on their category pages and are never used for hero or editorial slots. Real catalogues fall back to the best-rated products that have a photograph. These are licensed or public-domain photographs credited on `/credits`; no new photography was added this session.
