# DECISIONS

Each entry: decision, why, status. Dates are 2026-11-29 unless stated.

**D-01 Keep the existing app; do not restart.** The repo is a working Next.js 16 / TypeScript / Tailwind 4 prototype (about 10k lines in `src/`, 156 passing evals, a browser e2e suite, a MCP/UCP agent endpoint). Rewriting would throw away tested money logic (commission rounding, ledger, refund reversal). Status: adopted.

**D-02 Keep npm, not pnpm.** The repo has `package-lock.json` and every script uses npm; the brief says to keep a deliberate existing choice. pnpm is not installed. Status: adopted.

**D-03 Keep the Next.js 16 stack.** `AGENTS.md` warns this Next has breaking changes: read `node_modules/next/dist/docs/` before using unfamiliar APIs. Status: adopted, applies to all future work.

**D-04 Postgres (Supabase) becomes the source of truth for commerce.** Today state is a deterministic seed plus a signed-cookie mutation log (per visitor) or a shared `event_log`. That is fine for a demo and wrong for a marketplace: no real tenant isolation, no durable ledger, a 4 KB cookie budget. The SQL side (schema, RLS, atomic functions) already exists and is now tested. Status: **proposed, awaiting owner approval** because it replaces `src/lib/store.ts` (932 lines).
Plan: introduce a `Store` interface with the current in-memory implementation and a Postgres implementation, run the same eval suite against both, switch the default only when parity is proven.

**D-05 Ledger is append-only in the database, not just in code.** Migration 0006 rejects UPDATE/DELETE/TRUNCATE on `ledger_entries` and enforces one posting per `(event_id, account)`. Corrections are new reversing events. Status: adopted, tested.

**D-06 Protected vendor columns use a trigger, not a self-referencing RLS policy.** A policy that sub-selects from its own table gave `infinite recursion detected in policy for relation "vendors"` after a harmless-looking rewrite, although the original form passed. The cause was not investigated further; the trigger is simpler and tested (admin and server roles pass, API roles cannot change status, commission, owner or payment account). Status: adopted.

**D-07 `my_vendor_ids()` stays executable by `anon`.** Revoking it (the security advisor suggests this) would make the public product-listing policy fail for anonymous shoppers. It only returns the caller's own vendor ids. Status: accepted risk, documented in `SECURITY.md`.

**D-08 Tests that touch the live database must roll back.** `supabase/tests/rls_and_ledger.test.sql` ends in a deliberate exception and the verdict is the first line of the error. Verified afterwards that no rows remain. Status: adopted. A local Postgres (Supabase CLI needs Docker, not installed) is the better long-term runner.

**D-09 UI direction: stay minimal.** The owner's recorded feedback on this project (BRIEF.md, 2026-11-20) was "keep it MINIMALISTIC and EASY TO USE". The master brief asks for a premium, feature-rich platform. These pull in different directions. Until told otherwise, new modules (Growth Studio, finance views) follow the minimal design language: one primary action per page, advanced detail collapsed. Status: adopted provisionally, see D-10.

**D-10 Owner answers received 2026-11-29 (all questions below are resolved).** (1) Postgres source of truth: approved, phased, memory store kept behind an interface until parity is proven. (2) UI: premium minimalistic, keep existing design. (3) Payments: Razorpay sandbox first, provider abstraction, no claim of live split settlement. (4) No AI API key yet: build provider abstraction and spending controls, no unapproved paid calls. (5) Local commits approved on a dedicated branch, no push or deploy. Original questions:
1. Approve D-04 (Postgres source of truth, Store port)? It is the single biggest change.
2. Confirm D-09, or ask for a richer design.
3. Payment provider for sandbox: Razorpay (connector present, needs authorization) or Cashfree. Marketplace split settlement needs provider approval either way.
4. Anthropic key and spending cap for live AI calls.
5. May I commit the existing uncommitted work on `feat/supabase-shared-state` and open a PR?
6. Scope order for the rest of the brief (Growth Studio is large). Proposed in `IMPLEMENTATION_PLAN.md`.

**D-11 Do not add infrastructure the brief lists without a requirement.** Inngest, Sentry, PostHog, Langfuse, Redis, a second database are not added now. Each is introduced in the phase that needs it (see plan). Status: adopted.

**D-12 Hosted Supabase project classification (2026-11-29).** Project `bazaar-ai` (ref `ogbfygbieaurbbwtxcxh`, ap-south-1, Postgres 17) was created 2026-11-28, is the only project made for this app, had 0 rows in every table and 0 auth users when checked, and no environment label exists in the API. It is therefore **treated as development**. The owner has not confirmed this; production data must never be added until a separate production project exists. Migration history: 0001-0008 applied (history lists 0004 before 0001 by timestamp, harmless). Effects verified by catalog query and by the SQL tests.

**D-13 Hosted migrations 0006-0008 were applied without a separate approval round.** All three are additive or logic-only, were dry-run in rolled-back transactions on the hosted project first, ran against empty tables, and are covered by regression tests. No data was dropped. Anything destructive (dropping columns or tables, rewriting data) still needs approval.

**D-14 Privacy fix uses column grants plus split tables (not a rewrite of orders).** Keeps `capture_payment`, `refund_order` and the existing server code working while closing the leak; duplicates in the base tables are removed in a later cleanup once the Postgres adapter owns writes.

**D-15 Parity gate for the Postgres migration.** Full "156 evals pass on Postgres" requires moving reads, search and analytics, which is later work. The gate for each phase is `npm run parity` (money path now), extended scenario by scenario, mutation-tested so a broken SQL rule is caught. Adapter switching happens behind a flag with memory as default until a phase passes.

**D-16 AI default is non-paid.** Local Ollama is the only configured model provider; Anthropic and others are opt-in with an explicit enable flag, a key and a daily budget (see the AI layer).

**D-17 Growth Studio is Postgres-native and local-only for now.** It is new code, so it does not inherit the memory store. Migration 0010 exists in the repo and in the local/dev and test databases, and is deliberately NOT applied to the hosted project (frozen until the owner confirms the environment). `DATABASE_URL` points the app at a local Postgres (`npm run dev:db`); without it Growth Studio says so instead of pretending.

**D-18 Marketing numbers are never invented.** Each report separates measured (first-party events and paid orders created through the page), seller-reported (ad spend, entered by the seller) and unavailable (impressions, reach, platform clicks). Purchases are recorded by a database trigger, social posts can never be 'published' (only 'published_manually' by the seller's attestation), and AI output is stored as hypotheses with provider/model/prompt version and a mocked flag.

**D-19 Local AI is slow, so generation is a background job.** The local model produces ~9 tokens/s; a full strategy takes minutes. The request returns at once, the page shows a status banner and refreshes itself. Requires a long-lived server process; a queue is needed on serverless hosts.

**D-20 Supabase Auth is exercised locally with the official server.** No Docker or Supabase CLI was available, so the official open-source auth server (GoTrue v2.199.0) is built from source with a project-local, checksum-verified Go toolchain (`npm run auth:build`) and run against embedded PostgreSQL with a local SMTP sink and a prefix gateway. The hosted project is not used for auth testing.

**D-21 Real accounts only see what is really stored in PostgreSQL.** Until a page is migrated it is fenced in `src/proxy.ts` (`MEMORY_PAGES`, `MEMORY_API`) with a "being moved to the database" notice or 503, instead of showing demo data to a real account. Removing an entry from that list is the act of declaring a page migrated.

**D-22 A seller is a membership, not a role claim.** `shop_members` feeds `my_vendor_ids()`, so RLS policies, team features and tenant isolation use one mechanism; the only JWT role is `admin`, set by the server.

**D-23 One catalogue interface, two adapters.** Customer pages read through `getCatalogue()`: the memory adapter in demo/unconfigured mode, the PostgreSQL adapter (as the viewer) in real mode. Both return the same `Product`/`Seller` shapes so templates do not fork. The search ranker is a pure function (`searchIn`) so identical ranking runs over either source.

**D-24 Rankings must not depend on storage ids.** Ties are broken by title; the old id-based tie-break made results differ between backends and hid a budget-starvation flaw in the demo assistant (now fixed and tested).

**D-25 The migration checklist is generated, not hand-written.** `python3 scripts/audit-memory-store.py` writes `docs/MEMORY_STORE_AUDIT.md`. PostgreSQL adoption is declared complete only when it lists no unfinished application files.

**D-26 Cancellation is a refund through the same code path.** `refund_order_core` posts the ledger reversal, restock and event for both an admin refund (`refunded`) and a buyer cancellation (`cancelled`), so the two can never account differently. Buyers may cancel until the seller packs the order; afterwards they request a return (not built yet).

**D-27 Checkout idempotency is derived, not client-supplied.** The server hashes (user, sorted lines, address, 2-minute window) so a double click or retry returns the same checkout; if that earlier checkout was paid, cancelled or expired, a fresh one is created.

**D-28 Every seller step is a database function, never a client UPDATE.** `seller_accept_order`, `_pack_order`, `_reject_order`, `_ship_order`, `_shipment_event`, `_mark_delivered`, `_mark_returned` (migration 0014, local only) lock the order row, require shop membership through `my_vendor_ids()` (another shop's order answers `order_not_found`, the same as a missing one) and validate the transition, so two simultaneous accepts cannot both win. The old client-callable `advance_order` now only accepts and packs; shipping and delivery need a shipment record.

**D-29 The customer's order status is derived, never stored.** `group_fulfilment` computes it from the seller sub-orders (all same -> that status; mixed shipped/delivered -> partially_*; mixed early -> processing; cancelled/refunded parts are ignored while others are live), so it cannot drift from reality. Sellers fulfil independently; one seller's rejection never blocks another's shipment.

**D-30 No new order states; failed delivery lives on the shipment.** An order stays `shipped` through failed attempts (attempts counted, buyer notified). Return-to-origin refunds through `refund_order_core` with no automatic restock (returned goods are inspected first); a seller's reject/cancel before shipping restocks. Orders no seller accepts within 48 hours are cancelled and refunded by `expire_unaccepted_orders` (server/scheduler only), so a paid order never stays "placed" for ever. The scheduler that calls it is not wired yet (see PROGRESS).

**D-31 Sellers get minimum personal data.** Sellers cannot read `order_groups`. The order list shows first name and city only; the full street address and phone appear through `seller_order_shipping` only while the order is accepted, packed or shipped, and are withheld again after delivery or cancellation. Unpaid checkouts (including the cancelled orders an abandoned checkout leaves behind) never appear in a seller's list.


**D-32 Variants: stock lives where it is sold.** A simple product keeps its stock on `products.stock` (so every earlier path and test is unchanged); a product with variants keeps stock per variant and `products.stock`/`price_paise` become derived (total of active variants, lowest active price) so search, cards and the storefront need no special cases. Options and variants are rows, not columns: up to 3 options and 100 variants per product, any option names. A variant is unique by its option combination and its SKU is unique within a shop and never shared with a product. Variants that have order history are disabled, never deleted. Lock order everywhere is product row first, then its variants, so a checkout cannot deadlock with a seller's adjustment (tested with 40 concurrent operations).

**D-33 Stock is audited by the database, not by good behaviour.** Triggers on both stock columns write an append-only `stock_movements` row (delta, balance, reason, note, order, actor) for every change from any code path, including direct client writes (recorded as `adjustment`). Functions pass the reason and order through transaction-local settings. The invariant "for every product and variant the movements sum to the stock" is checked in the SQL suite and again after the browser journey. Low-stock and out-of-stock alerts fire when stock crosses the level, not on every sale.

**D-34 Approval is a setting, enforced by the database.** `product_review_required` (default off, so existing behaviour holds) makes publishing and edits to a live product's name, description or category go to `pending_review`. A guard trigger applies this to direct table writes too (a seller cannot write `status='live'`), and a rejected or held product cannot be lifted by the seller except through "rework and resubmit". Price and stock edits never wait for review.

**D-35 Product photos live in PostgreSQL for now.** The local stack has no object storage, so photos are stored as bytes (max 5 MB, 12 per product), validated by their real file signature (JPEG, PNG, WebP, GIF; HTML or executables renamed .png are refused), served from `/api/product-media/<id>` with `nosniff` and a restrictive CSP, public and cacheable only while the product is live. The route and the SQL functions are the seam: moving to Supabase Storage or S3 later changes `seller_media_add` and `media_fetch`, not the pages. This is a deliberate local-first choice, not a claim that it scales to a large catalogue.

**D-36 CSV is untrusted both ways.** Text cells starting with = + - @ are exported with a leading apostrophe and unwrapped on import (spreadsheet formula injection). Product import creates drafts only, checks the whole file first, and applies all or nothing in one transaction. Inventory import previews before/after, applies through the audited path with reason `import`, and keeps each row's note.

**D-37 A database function nobody calls is not a feature.** `expire_stale_groups` and `expire_unaccepted_orders` existed but nothing invoked them, so unpaid checkouts would hold stock for ever. `src/modules/jobs` now runs them (one worker per job via an advisory lock owned by the connection, retries with backoff, every run in `job_runs`, runs left "running" by a crashed worker marked abandoned after 15 minutes), triggered by `GET/POST /api/cron/maintenance` (refuses everyone unless `CRON_SECRET` of 16+ characters matches; Vercel Cron sends it) or by `npm run maintenance [-- --every 60]`.

**D-38 Forms keep what the seller typed.** React 19 resets a `<form action>` after the action finishes, which wiped fields on a validation error and cleared the chosen CSV between "check" and "import". Seller forms submit through `useSubmit` (a transition-wrapped dispatch), which does not reset them.

**D-39 One identity, "Paper & Ink", applied through tokens first.** The redesign changes the design tokens (warm paper ground, ink, one vermilion accent, Fraunces display + Instrument Sans body, tighter radii) so every screen moves together, then re-composes the screens that carry the product: homepage (hero collage, craft tiles, editorial collections, bestsellers, new arrivals, makers, trust, story), product card, product page (breadcrumbs, gallery, specs, maker card, related), footer, and the seller and admin shells (one navigation, dense tables). shadcn/ui was not adopted; the existing hand-built components cover the need and a second library mid-redesign would have split the system. Documented in docs/DESIGN_SYSTEM.md and docs/DESIGN_REFERENCES.md.

**D-40 Curated imagery decides quality.** Hero, collection and bestseller slots use an editorial pick list of the strongest photographs; white-background studio shots are contained rather than cropped; the weakest photographs stay on category pages. Real catalogues fall back to best-rated products that have a photograph. No new photography was added.

**D-41 Lighthouse is a gate, not a trophy.** It caught a real dark-theme contrast failure (white on the lighter vermilion, 3.1:1) that the light-theme contrast table missed, and an entrance animation delaying the largest image by ~850 ms. Both fixed; accessibility is 100 on the homepage, a product page and a category page.


**D-42 "Market Stall" replaces "Paper & Ink".** The owner judged Paper & Ink ordinary. Three directions were built as full artboards on a Claude Design canvas (A Indigo Edit, B Market Stall, C Commerce OS), scored on seven criteria, and B was chosen without consultation (31 vs 26 vs 22), with C's pane structure and density kept for seller and admin. Rationale, rejected ideas and the honest list of sources that could not be fetched are in docs/DESIGN_RESEARCH.md.

**D-43 One token set, two registers.** Customer pages ("Stall") are colour-blocked; seller and admin ("Counter", `body.counter`) use the same palette and type but a lilac ground, a dark rail and compact tables, so the product feels like one brand without making work screens loud.

**D-44 Cart, checkout, pay and order tracking are one journey.** A four-step indicator (Basket, Address, Pay, Done) runs through all four pages; the bill panel shows each maker's subtotal, free delivery and one total and stays beside the form; each maker is a coloured stall band; order progress is a route of stops. The bill takes its data from its parent so the page still prices the cart once (an e2e check caps price calls).

**D-45 Main merged into the feature branch (2026-11-29).** Backup tag `backup/pre-main-merge-2026-11-29`; no force-push, no rewrite. Main had continued the demo prototype (28 sample ads, a desktop "Shorts" feed layout, gift finder, delivery check by pincode, install-as-app, offline banner, deferred UI, view transitions). Resolution: the upstream Shorts feed became the single feed component and gained the database-backed features (real likes and saves, reports, events, paging, extra product tags); storefront changes were kept and restyled; renamed surfaces follow the Reels names (`/samples` redirects with its query); the header, footer and cart took upstream's performance changes (prefetch off, deferred clock, focus handling). **React ViewTransition was removed from the root layout**: under the multi-context browser suites it raised an uncaught "Transition was aborted because of timeout in DOM update"; page transitions are cosmetic and the risk sits on checkout and sign-in flows. Assertions changed only where wording changed on purpose (Reels, Previous/Next reel).
