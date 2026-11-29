# Design review evidence (2026-11-29)

Folders: `before/` (Paper & Ink, the identity the owner rejected; 14 desktop and mobile shots) and `after/` (Market Stall, this milestone). Direction canvas (three directions): https://claude.ai/artifact/Rqr5nNze5mgocBSEyPRbCW (private to the owner's account).

## Screen inventory and status
| Area | Screen | Market Stall status |
|---|---|---|
| Customer | Homepage, header, search box | Done (colour-blocked hero, arch frames, craft tiles, collections, makers, trust, story) |
| Customer | Cart page and drawer | Done (stall bands per maker, bill panel, steps) |
| Customer | Checkout (address) | Done (steps, bill panel, mobile CTA) |
| Customer | Pay | Done (ink ticket, awning) |
| Customer | Order confirmation and tracking (demo and real) | Done (route of stops, stall bands) |
| Customer | Orders list | Done (framed rows) |
| Customer | Category / search, product page, storefront page, wishlist, compare, account, addresses | Token-level only (new colour, type, buttons); layouts not yet recomposed |
| Seller | Shell (rail), dashboard home, KPI tiles (`Stat`) | Done |
| Seller | Orders, products, inventory, editor | Token-level (dense tables keep structure) |
| Admin | Shell (rail), overview, ledger | Token-level plus `Stat`; tables not yet recomposed |
| Growth Studio | All | Not yet redesigned (next milestone) |

## Visual QA results (this milestone)
- Lighthouse (local production build, mobile emulation): home perf 84 to 85, accessibility 100, LCP 4.2 s (earlier baseline 4.2 s, perf 86); product page perf 85, accessibility 100. A first run flagged white text at 80 to 90 percent opacity on the peacock and gulabi fields (4.4:1); fixed by removing the opacity.
- Font cost: Latin faces only are declared for preload; Devanagari is a separate non-preloaded instance fetched by unicode-range; the language switch uses the system face so English pages never download Devanagari.
- `npm run preview:check` 55/55, `npm run e2e` 93/93, `npm run e2e:storefront` 50/50, evals 208/208, typecheck and lint clean.
- Contrast pairs are listed with ratios in docs/DESIGN_SYSTEM.md.

## Known issues
- The "From the spice shelf" card looked empty in the full-page capture only because its deferred image had not mounted; an element capture after scrolling shows the photograph. It is the 800 px honey photo stretched across a wide card, so it is soft; a wider crop or a different photo would help.
- Perf score is 84 to 85, about 2 points under the Paper & Ink baseline (86); the LCP element is the hero headline, which waits for the display font.
- Remaining screens above are token-level only.
- No human usability study; independent critique by another model has not yet been run on this milestone.
