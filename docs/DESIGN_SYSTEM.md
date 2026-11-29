# DESIGN SYSTEM: "Market Stall" (2026-11-29)

Replaces "Paper & Ink". Why and how it was chosen: `docs/DESIGN_RESEARCH.md` (three directions on a Claude Design canvas, scored, B chosen). Tokens live in `src/app/globals.css`; components in `src/components/ui.tsx`, `src/components/checkout.tsx` and `src/components/seller/*`.

## Idea
An Indian bazaar, not a Western boutique. Colour-blocked stalls, an awning stripe, arch (mehrab) photo frames, rotated hand-painted price tags, pill controls, big Rozha One headlines. **Two registers, one token set:**
- **Stall** (customer pages): loud. White ground, coloured fields, arches, awning.
- **Counter** (seller and admin, `body.counter`): calm. Lilac-grey ground so white panels read as panels, an always-dark ink rail with a mango active pill, compact tables, colour only for state and the one main action.

## Colour
| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` / `--surface` / `--surface-2` | #ffffff / #ffffff / #f4f1f8 | #15111c / #1d1726 / #272031 | page, panels, wells |
| `.counter` overrides | bg #f4f1f8, surface-2 #ebe6f2 | bg #110d17 | seller and admin ground |
| `--fg` / `--muted` / `--border` | #1a1523 / #5a5163 / #e3deea | #f4f1f8 / #b3a9c2 / #382f45 | text, hairlines |
| `--accent` (peacock) | #0b6e6e, text on it #fff (6.05:1) | #4fd1c5, text #0f1a1a | primary action, links, selected |
| `--pop` (gulabi) | #d01f68, #fff on it (5.15:1) | #ff7aa8, ink on it (7.3:1) | sale, cart count, attention |
| `--sun` (mango) | #ffb000, ink on it (9.75:1) | same | highlight, price tags, awning, secondary CTA |
| `--ink` | #1a1523 | #f4f1f8 | 2px frames, outline buttons |
| `--ok` / `--warn` / `--bad` | #1d6b2f / #8f4a00 / #b42318 | #7fd49a / #ffc266 / #ff8d84 | status |
| `.field-peacock / -gulabi / -sun / -ink` | fixed fills (#0b6e6e, #d01f68, #ffb000, #1a1523) with fixed text | `.field-ink` lifts to #261d33 | colour blocks that keep their contrast in both themes |

## Type
Display **Rozha One** (one weight, Latin + Devanagari; `h1`, `.font-display`, prices on tags, bill totals, KPI numerals). Body and UI **Mukta** 400 to 800 (Latin + Devanagari). `font-synthesis: none` and `font-weight: 400 !important` on display so no utility fakes a bold. Both via `next/font/google`, self-hosted with `swap`.

## Shape and motifs
Controls are pills (`rounded-full`); panels `rounded-xl` with a 2px ink frame on customer pages and a 1px line in the counter; arches (`.arch`) for hero and craft photographs; `.awning` mango stripe on the header, cart drawer, pay card and story band; `.tag` rotated price tag.

## Components
`btn` (primary peacock, secondary mango, outline 2px ink), `Card`, `Ticket` (stall-band card), `OrderProgress` (route of stops: done peacock, current mango), `CheckoutSteps` (Basket, Address, Pay, Done), `Bill` (per-maker lines, free delivery, total), `Stat` (left colour bar, Rozha numeral), `StatusPill`, `Badge`, `EmptyState`, `PageHeader`, `SearchBox` (pill with mango AI button), rail `SideNav`.

## Rules
- No colour carries meaning alone: status always has text.
- Every fill/text pair is in the table above and passes AA; new pairs must be added here with a ratio.
- Hindi is set in the same faces; Devanagari glyphs come from the font, not a fallback.
- Motion is short and removed under `prefers-reduced-motion`.
- Demo mode is labelled; real accounts never show sample data.
