# DESIGN SYSTEM: "Paper & Ink" (2026-11-29)

One identity across the storefront, seller workspace, admin and Growth Studio. Tokens live in `src/app/globals.css`; components in `src/components/ui.tsx` and `src/components/seller/*`.

## Brand
Name: **Bazaar** (wordmark in Fraunces, the lamp mark beside it). "Bazaar AI" is not used in the interface; the AI assistant is described by what it does. (The Vercel project is still named `vendora-marketplace`; that is infrastructure, not interface.)

## Colour
A warm ivory ground, near-black ink, one vermilion accent (kumkum) for sale, new and attention, a turmeric highlight for rating stars only, indigo for links.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` / `--surface` / `--surface-2` | #f7f3ec / #fffdf9 / #efe8dc | #14110e / #1c1814 / #26211b | page, cards, wells |
| `--fg` / `--muted` | #1b1612 / #6b6155 | #f3ece1 / #a39887 | text |
| `--border` | #e2d9ca | #322b23 | hairlines |
| `--accent` (primary buttons) | #1b1612 | #f3ece1 | ink buttons |
| `--pop` / `--pop-fg` | #b5361c / #ffffff | #ec6a4a / #14110e | discounts, eyebrows, hover emphasis; `--pop-fg` is the text colour on a `--pop` fill |
| `--sun` | #e9a23b | #f0b559 | decorative star glyphs only (never text) |
| `--link`, `--ok`, `--warn`, `--bad` | #2f4a8a, #386a1d, #a8530a, #b42318 | #8fa8e8, #8cc66a, #f0b45a, #f2877b | links and status |

Measured contrast (WCAG 2.2): ink on paper 16.2:1, muted on paper 5.5:1, muted on surface-2 5.0:1, vermilion on paper 5.4:1, link 7.7:1, ok 5.9:1, warn 4.9:1, bad 5.9:1, white on the vermilion badge 6.0:1. Dark: dark ink on the lighter vermilion badge 6.0:1 (white there would be only 3.1:1, which Lighthouse caught). Dark: ink 16.0:1, muted 6.6:1, vermilion 6.0:1, status colours 7.6:1 to 10.2:1. All text pairings pass AA (4.5:1).

## Typography
Display: **Fraunces** (variable, optical size), titles and editorial headings only (`h1`, `.font-display`). Body and UI: **Instrument Sans**. Both are open-licence (SIL OFL), self-hosted by `next/font` with `font-display: swap` and size-adjusted fallbacks; only the Latin subset is loaded. Devanagari falls back to the system face. Numerals are tabular in tables. Scale: eyebrow 11px/0.2em caps, body 14 to 16px, section titles 30 to 36px, hero 46 to 84px.

## Shape, spacing, elevation
Radius is deliberately tight (`lg` 8px, `xl` 10px, `2xl` 14px) so interfaces read as editorial and tool-like, not as stacks of pillows. Images use `lg` with a hairline inset ring. Elevation is almost absent: hairlines (`border-line`), one soft shadow only on lifted overlays. Page rhythm: 64 to 96px between homepage sections, 24px inside workspaces.

## Imagery
4:5 crops for craft photography; contained on paper for studio shots on white; one hairline ring on every frame; maker mosaics of three photographs; no emoji as a visual language (emoji remain only as the small glyph inside empty-state rings).

## Motion
Purposeful and short (150 to 700ms, ease-out). CSS: rise-in of hero text, scroll reveal, hover zoom. Motion library: product-gallery crossfade. Everything is disabled under `prefers-reduced-motion`.

## Components
Existing and restyled by tokens: Button (`btn`), Card, Badge, StatusPill, Stat, EmptyState, PageHeader, SplitBreakdown, Skeleton, ProductCard, cart drawer, header, footer. New this session: `Breadcrumbs`, `ProductGallery`, `VariantBuyBox`, dense order and product tables, `Field`, `ProductForm`, `MediaManager`, `VariantsEditor` (card per variant on phones), `PublishPanel`, `ConfirmButton`, `ShopSwitcher`, `Thumb`, `useSubmit` (forms that keep what was typed). The system is hand-built on Tailwind 4 and the tokens above; shadcn/ui was **not** adopted (the existing components already cover the need, and adding a second component library mid-redesign would have split the system).

## Responsive rules
Horizontal strips (craft tiles, new arrivals) scroll inside themselves and are positioned (`relative`) so visually-hidden labels cannot widen the page. Tables show fewer columns on small screens and move the dropped detail under the first cell. Fieldsets that contain tables use `min-w-0`. Every route is checked for horizontal overflow at 390px by `npm run preview:check` and the journeys.
