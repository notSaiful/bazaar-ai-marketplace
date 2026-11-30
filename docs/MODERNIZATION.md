# MODERNIZATION PROGRESS RECORD (started 2026-11-29)

Scope: consolidate the Seller and Admin experiences, remove the header portal selector, rebuild Reels on the real database, and modernize legacy areas without breaking completed work. This file is updated as work lands; "tested" means a named suite ran green on that date.

## 1. Audit (what was found)
Method: every route under `src/app` (63 pages and handlers), the proxy, layouts, header, footer, side navigation, the demo store audit (`docs/MEMORY_STORE_AUDIT.md`), and the media, video and ads code.

| Finding | Evidence | Decision |
|---|---|---|
| **Two seller portals.** Demo sellers got a dark rail shell and a dashboard at `/seller`; real sellers got the customer shell with a tab strip and a different page at `/seller/hub`. `/seller` for real accounts was rewritten to the hub. | `src/app/seller/layout.tsx`, `src/proxy.ts`, root `layout.tsx` (`shop = role === "customer"`; real accounts are always "customer") | **Consolidated** to one portal: `/seller` is the overview in both modes, one workspace shell (rail), `/seller/hub` redirects. |
| **Portal selector in the public header** (demo role dropdown) and portal links in the real header (`My shop`, `Admin`). | `header.tsx`, `role-switcher.tsx`, `auth-status.tsx` | **Removed.** The shop header is shopping only. Seller entry is the footer (`Sell on Bazaar`, `Seller Portal`); demo roles moved to a labelled panel on `/preview`; admins keep an `Admin` link visible only to them. |
| **Shell chosen by role cookie, not by area.** A demo "seller" saw the rail on the homepage. | root layout | **Fixed.** Shell is chosen by URL (`/seller`, `/admin`) and shown only to someone allowed in that area (`src/lib/workspace.ts`). |
| **Duplicate navigation** (rail plus `PortalNav` tab strips, three different admin navs). | `side-nav.tsx`, `portal-nav.tsx`, both layouts | **One rail per workspace.** Real admins see only pages that run on the database. |
| **Seller overview and earnings did not exist for real accounts** (fenced as "being moved"). | `proxy.ts` `MEMORY_PAGES` | **Rebuilt** on PostgreSQL (`modules/seller-portal`). |
| **Seller onboarding for real accounts lived in the hub; the demo one was fenced.** | `seller/hub`, `seller/onboarding` | **One onboarding page**, dual-mode. Status banners for pending and suspended shops. |
| **"Ads" / "Samples" were an in-memory demo feature** (demo store only; fenced for real accounts). | `app/samples`, `seller/ads`, `store.ts` ads | **Replaced by Reels** (PostgreSQL). Old URLs redirect. The demo keeps its in-memory sample reels, labelled. |
| Admin pages for sellers, orders, ledger, overview still on the demo store. | memory-store audit (unfinished list) | **Not migrated in this pass** (see section 5). |

## 2. Consolidation done
- One Seller Portal (`/seller/*`), one workspace shell, one nav. Real and demo accounts use the same routes; only the data source differs.
- Public header: no selector. Footer: `Sell on Bazaar` (pitch and entry; signed-in sellers go straight on) and `Seller Portal`; no admin link.
- `/sell` entry rules (real accounts): signed out sees Register and Sign in (both return to `/sell`); signed in with a shop goes to `/seller`; signed in without one goes to `/seller/onboarding`; pending and suspended shops get an explanation inside the portal.
- Admin Control Centre stays separate, with its own shell, administrator-only access and no shop-membership path in.
- Retired with redirects: `/seller/hub`, `/seller/ads`, `/samples`.

## 3. Reels (rebuilt on PostgreSQL, migration 0018, local only)
- Tables: `reels`, `reel_media`, `reel_products`, `reel_likes`, `reel_saves`, `reel_events`, `reel_reports`, `reel_moderation_log`, `reel_settings`. No client write grants: every change is a SECURITY DEFINER function.
- Lifecycle: draft, in review, approved, published, unpublished, rejected, removed. Editing approved or live content sends it back to review. Moderation can be switched off by an administrator (then submissions publish at once and are logged as such).
- Seller Reels Studio: upload with progress and retry, in-browser cover capture, preview, title, caption, up to six own products, categories, drafts, submit, publish, unpublish, delete, status help, moderator notes, history, real performance.
- Customer feed: vertical full-screen snap feed, tagged products with prices, add to cart, like, save, share link, report, mute, pause, buffering indicator, keyboard control, paging, shared-link deep link, accessible labels.
- Admin: review queue with video, shop and tags; approve, reject (reason), remove (reason), restore; shopper reports; setting; decision log; audit entries.
- Honest limits: no transcoding (a video plays as uploaded; MP4 or MOV, 3 to 60 s, up to 4 MB because of the serverless request limit); videos are stored in PostgreSQL (fine for a pilot; move to object storage before scale); no recommendations or "related" ranking beyond newest-first; views count unique viewer-days.

## 4. Test evidence
All run on 2026-11-29 on the final build, same commit:

| Suite | Result | What it proves |
|---|---|---|
| `npm run reels:test` (real PostgreSQL, real claims) | **73/73** | Ownership, tagging only own products, lifecycle and re-review on edit, moderation with reasons, append-only log and audit, public visibility (draft, pending, suspended shop, removed), likes and saves privacy, reports admin-only, event dedupe, nobody writes tables directly, admin-only functions refused for seller and customer |
| `npm run e2e:reels` (real app, Supabase Auth, browser) | **57/57** | The four required journeys (navigation, seller, administrator, customer), cross-seller boundaries, cross-site refusals, mobile no horizontal scroll |
| `npm run e2e:auth` | 45/45 | Sign-up, shop approval, role escalation attempts, sign-out; updated for the single portal |
| `npm run e2e:storefront` | 50/50 | Real catalogue, cart, checkout, reviews, suspended shops |
| `npm run e2e:seller` | 59/59 | Product, variant and inventory journeys (two assertions updated: customers go to onboarding instead of the retired hub) |
| `npm run e2e:fulfilment` | 36/36 | Order lifecycle (one assertion updated: a customer is sent to onboarding and sees no order data) |
| `seller:test` 114, `fulfilment:test` 95, `catalogue:test` 26, `jobs:test` 24, `db:test` 43 + 35 | all pass | Database layers unchanged |
| `npm run e2e` (demo, two servers) | 93/93 | Demo journeys incl. sample reels and seller upload, now under `/reels` and `/seller/reels` |
| `npm run preview:check` | 55/55 | Every area and role, links, mobile |
| evals 208/208, typecheck, lint (0 errors, 0 warnings) | pass | |
| Lighthouse (local build) | accessibility **100** on `/sell`, `/reels`, `/preview`; performance 93, 88, 92 | |

Defects the suites found and that were fixed (not loosened): `toItem` called from a server component (500 on `/reels`); cookie-less clients could inflate views (anonymous viewers are now a daily-rotating hash of address and browser, no cookie); the workspace shell was shown to an unauthorised visitor on an unconfigured server; the sticky buy bar missed fast scrolls (earlier milestone); a PL/pgSQL `IF ... CASE ... THEN` parse error.

## 4b. Admin Control Centre on PostgreSQL (migration 0019, local only; 2026-11-30)
- **Commission rules** (append-only, effective-dated; platform, category, shop, shop and category; most specific wins). Checkout resolves the rule in force and snapshots it on each order item, so a rule change never touches an existing order. Legacy `vendors.commission_bps` values become shop rules automatically.
- **Settlements**: eligible = delivered, past a configurable hold (default 7 days, the return window), unsettled, not already in a settlement. Lifecycle: request, approve (a different administrator when four-eyes is on), transfer outside Bazaar, then confirmation with a bank reference. Only the confirmation books the ledger and marks orders settled; creating or approving moves no money. Failure releases the orders.
- **Admin read models** (administrators only): overview, global orders with search, filters, sort, pagination and exception flags (not accepted in 24 h, stalled 72 h, delivery problem, over 10 days in transit), order detail end to end, ledger overview and entries, shops overview, commission report, nine reconciliation checks. Phone and address are masked; revealing them needs a reason and is audited.
- **CSV exports** (orders, ledger, settlements, commission rules), administrator-only, formula-injection safe.
- Pages: Overview, Shops (replaces the old shops page, which redirects), Orders and order detail, Money (ledger and reconciliation), Commissions, Settlements. All real accounts; the demo keeps its own simpler pages.
- Evidence: `admin:test` 53/53 (real PostgreSQL, claims; includes the database refusing unbalanced entries and reconciliation catching a balanced but unjustified one), `e2e:admin` 29/29 (browser, two administrators, Scenario A), and every earlier suite re-run green after the checkout function changed (payments 43, concurrency 16, parity 16, seller 114, fulfilment 95, catalogue 26, jobs 24, growth 66, auth 43, db 43+35, e2e:auth 45, demo e2e 136).
- Honest limits: Bazaar does not call any payment provider's payout API; "paid" means an administrator confirmed a transfer. Refunding an order after it was settled needs a clawback flow that is not built. Discounts, partial refunds and returns (next milestone) will extend the same money functions.

## 4c. Coupons and promotions (migration 0020) and returns with partial refunds (migration 0021), local only; 2026-11-30
- **Coupons** (percent or fixed; minimum order, cap, start and end, total and per-customer limits, categories or products; platform or shop scope). One per checkout, no stacking (D-46). Allocation to the paisa across sellers; platform-funded discounts are booked as promotional expense and the seller keeps the full payout; shop-funded discounts reduce the commission base. Redemptions are reserved under a lock, applied on payment, released on failure or expiry. Cart, checkout and the price API show exactly what the database will charge (shared pricing function).
- **Returns** (D-47): item-level requests with photos, approve or reject with a reason (seller owner/manager or administrator), ship-back with tracking, inspection and restock choice, partial or full refund with exact ledger reversal (customer refund, commission share, seller payable share, promotional share). Open returns keep an order out of settlement. Refund provider status is `pending_provider` until an administrator records the provider reference or marks it simulated (D-48).
- Pages: customer `/account/returns`, `/account/returns/new`, `/account/returns/[id]` and a Return items button on delivered orders; seller `/seller/returns`; admin `/admin/returns` (returns and refunds); photos served by an access-checked route.
- Evidence (all run 2026-11-30 on real PostgreSQL and real Supabase Auth locally): `coupons:test` 40/40, `e2e:coupons` 19/19 (Scenario D), `returns:test` 51/51, `e2e:returns` 19/19 (Scenario B). Regression after both migrations: admin 53, reels 73, seller 114, fulfilment 95, catalogue 26, jobs 24, payments 43, concurrency 16, parity 16, growth 66, auth 43, db:test pass, e2e:auth 45, e2e:storefront 50, e2e:seller 59, e2e:fulfilment 36, e2e:reels 57, e2e:admin 29, demo e2e 136, preview:check 55, evals 208, typecheck and lint clean.
- Defects the regression found and that were fixed (not loosened): the admin navigation label "Commissions" was shipped to every visitor's browser and tripped the storefront privacy test, so admin-only labels now come from the server only for administrators; the reels end-to-end test still expected shop approval on the old admin overview and approved the wrong (seeded) applicant once pointed at the Shops page, so it now approves the named shop (the page changed on purpose).
- Honest limits: an intermittent React error #419 appeared in some storefront and seller runs. **Root cause found on 2026-11-30:** it only appears on a page that calls `notFound()` inside a route that has a `loading.tsx` (product 404s, and an unknown id on seller pages). The loading boundary has already started streaming, so Next keeps status 200 (documented, with a noindex tag) and React reports a client-render fallback. New seller and admin pages now render an inline "could not be found" message instead of throwing. **Still open for the public product and shop pages:** a removed product returns 200 with the not-found content and the intermittent console error; the options are to drop those two `loading.tsx` files (real 404 status, but no instant skeleton on navigation) or accept it; this is a product decision, not changed. Refund after a settlement was paid out is refused, not clawed back. No payment-provider refund API is connected. The "order_settled" guard cannot be hit inside the return window with the default hold, so it is defence in depth and untested end to end.

## 4d. Customer support and the AI Support Agent (migration 0022, local only; 2026-11-30)
- Tickets with messages, photos, internal notes, assignment, priority, status (open, waiting for customer, resolved, closed) and an append-only audit trail; customer pages `/account/support`, `/account/support/new`, `/account/support/[id]`; shop `/seller/support`; administrator queue and detail `/admin/support`; photos through an access-checked route. Decision D-49.
- AI Support Agent (`src/modules/support/agent.ts`) built on the existing structured-AI layer (budget guard, retries, usage log, labelled mock): classification, grounded draft, warnings, forced human decision, rule-based fallback.
- Evidence: `support:test` 53/53 (visibility per role, internal notes, photo validation, assignment, limits, facts contain no contact details, grounding catches a model that obeys an injected instruction, invalid output refused, drafts cannot be sent without confirmation, the ledger is unchanged) and `e2e:support` 21/21 (Scenario C in a browser).
- Honest limits: no e-mail or SMS delivery (alerts are in-app); the real model path is unit-tested with a stub provider, not against a live model; ticket SLA timers, canned replies and bulk actions are not built; the AI draft is a proposal for administrators only (sellers do not get it).

## 4e. Team, shop settings, customers (CRM) and messaging (migration 0023, local only; 2026-11-30)
- **Team and permissions** (D-50): invitations (hashed one-time token, 7-day expiry, revocation, verified-e-mail match), role changes, removal, leave, append-only team history, a permission matrix shown on the page. `/seller/team`, `/team/accept`.
- **Shop settings**: name, city, tagline, public description (shown on the shop page), private support e-mail and phone, dispatch days, return notes; owner edits, others read; field-level validation. `/seller/settings`.
- **Customers (CRM)** (D-51): `/seller/customers` with segments, search, notes and tags.
- **Messaging** (D-52): `/account/messages`, `/seller/messages`, block, report to support, read-only admin view `/admin/messages/[id]`; Message the shop on shop pages and orders.
- Evidence: `shopops:test` 61/61 (real PostgreSQL: hashed tokens, expiry, wrong or unverified account, single use, least privilege, removal effect, settings validation and privacy, CRM scope and minimisation, messaging access, read state, limits, duplicates, blocking, reports, immutability, no money moved) and `e2e:shopops` 38/38 (Scenarios E and F in a browser).
- Test-harness findings (not product defects): the first invitation's link stays on screen until replaced, so the test waits for the new link; streamed admin pages need an explicit wait for content; the local auth shim gained the `email_confirmed_at` column real Supabase has.
- Honest limits: no invitation e-mail; no per-member read receipts or attachments in messages; no CSV export of customers; no automated expiry reminders; CRM segments are fixed rules, not custom.

## 5. Outstanding (not done in this pass)
- Admin customers list and AI monitoring screens.
- Persistent cart/wishlist/compare, notifications centre beyond alerts, email delivery.
- Analytics beyond Reels, settlement statements.
- Recompose the customer search, account, wishlist, compare pages and the seller tables to the Market Stall layouts.
- Real Growth Studio workspace redesign.

## 6. Preview deployments
(see docs/DEPLOYMENT.md)
