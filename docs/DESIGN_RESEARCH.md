# DESIGN RESEARCH AND DIRECTION DECISION (2026-11-29)

Supersedes the "Paper & Ink" identity (D-28..D-41). `docs/DESIGN_REFERENCES.md` keeps the earlier source log.

## 1. Why the previous design was replaced
Paper & Ink was clean and accessible (Lighthouse a11y 100) but read as a generic "editorial beige template": ivory ground, serif headline, hairline cards. Nothing about it said *Indian multi-vendor bazaar*, and the seller and admin screens looked like any admin template. Quality is not the absence of clutter.

## 2. What was actually inspected, and limits
Honest log. Nothing below is claimed beyond what a tool returned.

| Source | Outcome |
|---|---|
| Framer e-commerce template page | Read (see DESIGN_REFERENCES.md). Print-magazine feel, floating pill nav, slide-out cart with free-shipping bar. |
| Framer listing, Awwwards e-commerce category | Names and tags only; no per-site pattern could be attributed. |
| Dribbble, Mobbin, Land-book, Godly, Refero, SaaSFrame, Lapa | Blocked, redirected or empty to automated fetch. Nothing learned from them. |
| Apple, Nike, Farfetch, SSENSE, Etsy, Shopify, Stripe, Linear, Ramp, Vercel, Notion | Not fetched successfully. Their patterns are cited from general public knowledge and labelled *recalled, unverified* below. |
| Official `frontend-design` skill (Anthropic plugin) | Installed and read. Its rules were applied: avoid default-AI tells, choose one bold move and spend it in one place, commit to a tone, plan tokens before writing screens. |
| Claude Design canvas (Artifact Design) | Used. Three full artboards (storefront slice plus seller workspace slice, with real demo order and product data) at https://claude.ai/artifact/Rqr5nNze5mgocBSEyPRbCW |
| Figma | Not connected. Image generation (ComfyUI) offline. Not used. |

## 3. Patterns and lessons (source and confidence)
| Pattern | Source | Confidence | Lesson for Bazaar |
|---|---|---|---|
| Floating pill nav, slide-out cart with free-shipping progress | Framer template (fetched) | verified | Keep the cart as a drawer, add a progress cue. |
| Colour-blocked fields, one product per colour field | Etsy gift-guide / Farfetch campaign pages, SSENSE editorial grids | recalled, unverified | Colour carries brand when photography is uneven (our 40 demo photos are). |
| Command-style global search, keyboard `/` | Linear, Vercel, Stripe | recalled, unverified | Search is the primary customer tool; make it visible and fast. |
| Dense tables, tabular numerals, status chips, one next action per row | Stripe, Shopify Polaris | recalled, unverified | Seller/admin screens reward density and a single primary action. |
| Money shown as a split (you get / platform fee) | Own PRD | verified (repo) | Keep the visible commission split everywhere money appears. |
| Awning stripes, arch (mehrab) frames, hand-painted price tags | Indian bazaar and festival signage | observation | Original, culturally specific motifs nobody else in e-commerce uses. |

## 4. Opportunities
1. Own the look of an Indian bazaar instead of Western minimalism.
2. Devanagari is first-class: Rozha One and Mukta both cover it, so Hindi headings are set in the same display face as English instead of falling back.
3. Photos vary in quality; colour fields and arch masks make mixed photography look intentional.
4. One system, two registers: a loud storefront and a calm workbench for sellers and admins.

## 5. Three directions (all on the canvas)
- **A. Indigo Edit**: premium editorial commerce. Gloock serif over a cool pale ground, indigo ink, marigold tag. Elegant and safe.
- **B. Market Stall**: expressive marketplace. Rozha One + Mukta; mango, peacock, gulabi, ink; awning stripes, arch-masked photos, rotated price tags, pill controls.
- **C. Commerce OS**: next-generation platform. Sora + IBM Plex; cool grey, ultramarine; three-pane workspace, command search, copilot callouts.

### Evaluation (1 to 5)
| Criterion | A | B | C |
|---|---|---|---|
| Customer appeal (Indian handmade market) | 3 | 5 | 3 |
| Seller usability (dense work) | 3 | 3 | 5 |
| Distinctiveness | 2 | 5 | 2 |
| Memorability | 3 | 5 | 3 |
| Scalability across ~60 screens | 4 | 4 | 5 |
| Feasibility in Tailwind + existing components | 5 | 4 | 5 |
| Devanagari support | 2 (Gloock is Latin only) | 5 | 3 |
| **Total** | 22 | 31 | 26 |

## 6. Decision: **B, Market Stall, as the brand; C's density for the workbench**
Chosen without consultation, per brief.

Rationale: B is the only direction that is unmistakably *Bazaar*, and its type pair solves Hindi. C is the best seller tool but is visually interchangeable with any SaaS; A is pleasant but is the "premium template" the owner already rejected. So: **one token set (B), two registers**.
- **Stall register** (customer): colour-block fields, awning stripe, arch masks, rotated tags, pill controls, large Rozha One headlines.
- **Counter register** (seller, admin): same palette and type, but white surfaces, ink sidebar (C's pane structure), compact tables with IBM-Plex-style tabular numerals via Mukta tabular figures, sparing colour used only for state and the one primary action.

### Tokens
| Token | Light | Dark | Use |
|---|---|---|---|
| ink | #1A1523 | #F4F1F8 | text, frame |
| bg | #FFFFFF | #15111C | page |
| surface-2 | #F4F1F8 | #221B2D | quiet fields |
| peacock | #0B6E6E (white on it 6.05:1) | #4FD1C5 | primary action, links |
| gulabi | #D01F68 (white 5.15:1) | #FF7AA8 (ink on it 7.32:1) | sale, cart count, attention |
| mango | #FFB000 (ink on it 9.75:1) | #FFB000 | highlight, price tags, stripe |
| muted | #5A5163 (7.5:1 on white) | #B3A9C2 | secondary text |

Type: Rozha One (display, headings, price tags), Mukta 400/500/600/700/800 (body, UI). Radii: pills for controls, 10px for panels, arch (full top radius) for hero photos.

### Rejected ideas
- Scroll-jacking and parallax (cost, little value).
- Full-bleed video hero (LCP).
- Neon "AI" gradients and glass cards (the default-AI look the frontend-design skill warns against).
- Copying any referenced site's layout or assets.

## 7. Known limitations of this design pass
- Visual QA is by headless-browser screenshots and automated contrast/axe checks plus independent model critique where available; no human usability study.
- Referenced products were not fetched; their patterns above are marked recalled.
- Fonts load from Google Fonts at build time through `next/font` (self-hosted afterwards).
