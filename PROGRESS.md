# PROGRESS

Last updated: 2026-11-29 (third session: real authentication). Everything here was run or read on that date; code existing is never counted as working.
Branch `feat/postgres-store-and-growth-studio` (local commits only, nothing pushed). Earlier prototype QA history: `docs/PROGRESS_PROTOTYPE_QA_ROUND.md`.

## RESUME POINT (read this first in the next session)
**Next exact task:** Phase 2, migrate the legacy storefront to PostgreSQL. Start with the read path: product catalogue, search and filters, product page, seller storefront, homepage (repository module `src/modules/catalogue/` on the `Sql` interface, same shape as `src/modules/growth/`), then cart and checkout through the existing `postgresCommerce` adapter, then `/account/*`, then seller product/inventory/orders pages, then admin orders/finance/analytics. Each migrated page removes its entry from `MEMORY_PAGES`/`MEMORY_API` in `src/proxy.ts` (that list is the migration checklist: while a path is listed, real accounts are shown a "being moved" notice instead of demo data).
**Then:** variants, coupons, reviews, shipments, returns, seller verification documents, video/social/ads adapters, observability, subscriptions and AI credits.
**How to run everything locally:** `npm run auth:build` once (builds the official Supabase Auth server), `npm run dev:db` for a dev database, `npm run e2e:auth` (self-contained). Demo mode in production builds needs `AUTH_MODE=demo`.

## Completed and verified
- **Real authentication with the official Supabase Auth server, locally (no Docker, hosted project untouched).** `npm run auth:build` builds Supabase Auth v2.199.0 with a project-local, checksum-verified Go toolchain; `scripts/lib/authstack.ts` runs it with embedded PostgreSQL 17, an SMTP sink and an API gateway. App integration follows the current official pattern: `@supabase/ssr` server client, `proxy.ts` refreshing sessions, `getClaims()` (never the unvalidated session), HttpOnly session cookies, PKCE email links.
- **Authorization model:** roles come only from `app_metadata` (server-set); `user_metadata` is never read for authorization (mutation-tested). A seller is a shop membership (`shop_members`, migration 0011), not a JWT role; shop approval, suspension and team changes are audited admin/owner-only database functions. `withUser()` runs queries as the signed-in user with transaction-local claims, so RLS applies to application reads.
- **Demo vs real authentication are strictly separate (`authMode()`):** `AUTH_MODE=supabase` real; `AUTH_MODE=demo` explicit demo; unset means demo in development and **denied in production** (never silent). In real mode the demo role cookie is ignored, the role switcher and demo assistant are hidden, the in-memory checkout/payments/mcp APIs return 503 and memory-backed pages show a "being moved to the database" notice. Open redirects are blocked (`safeNext`).
- **Real screens:** `/login`, `/register` (customer or seller), email confirmation, `/forgot-password` and `/reset-password` (reset ends all sessions), `/seller/hub` (register a shop, pending/active/suspended), `/admin/shops` (approve, reject, suspend, reinstate with reason and audit log), `/account/orders` (a customer's own orders via RLS), Growth Studio on the real seller identity.
- **Seller Growth Studio (new, runs on real PostgreSQL)**, migration 0010 (**local/dev only, NOT applied to the hosted project**, which stays frozen until you confirm its environment): campaigns, creative drafts, landing-page funnels, first-party events, consent-gated leads, assisted-publishing calendar, order attribution, a database trigger that records purchases, and `campaign_report()` (measured / seller-reported / unavailable). A funnel sells through the real `create_checkout`; payment, duplicate webhooks, failed payment and refund all flow into the report exactly (checked against the order rows). AI strategy is grounded in the real catalogue and 30-day sales; invented prices, discounts and free-shipping claims are flagged (also amounts written like `799 INR`, and in positioning/angles/CTAs). The seller copilot answers only from four typed read-only tools. Screens: `/seller/growth`, `/seller/growth/[id]`, public `/c/[slug]` with pay and thank-you pages.
- **Real multi-connection PostgreSQL 17.12 for dev and tests** (`embedded-postgres`, no Docker): `npm run concurrency` (16 genuine races: last unit, 40 sessions for 10 units, duplicate webhooks, duplicate refund, payment-vs-cancel; mutation-tested), `npm run growth:test` (66 checks), `npm run dev:db` (persistent dev database seeded from the demo catalogue).
- **Live check of the local AI model**: a full campaign strategy from `qwen3.8-claude` on Ollama: 167 s, 1 attempt, 1,029 tokens, $0 (`npm run growth:live`). Earlier attempts failed and led to real fixes: the prompt now states the schema limits, the schema tolerates list-shape slips, generation runs in the background with a status banner.
- **Buyer/public privacy leak fixed** (app and database). Buyers see a whitelist DTO (`src/lib/buyer-views.ts`) with an ownership check; commission, payout, bank, GSTIN and Route ids moved to vendor/admin-only tables and hidden from `anon`/`authenticated` by column grants (migration 0007). The same sweep found and fixed: any visitor could open any order by id; vendor bank/GSTIN/commission were publicly readable; `refund_order` could not succeed for its only permitted callers (0008).
- **Database integrity** (0006): append-only ledger, one posting per (event, account), vendor column guard trigger, FK indexes, cached `auth.uid()` in policies.
- **Postgres commerce core behind a port** (`src/lib/commerce/`, migration 0009): checkout with server-side pricing, per-line commission snapshot, stock clamp and all-or-nothing reservation, idempotency keys, fulfilment transitions, expiry release, a state guard so a late payment cannot revive an expired group, and an automatic refund audit row. Proven equal to the memory store by a lockstep parity harness (below).
- **Payment security holes found and fixed** (11 evals replay each attack): the webhook secret fell back to a public demo string when `RAZORPAY_WEBHOOK_SECRET` was unset (forgeable "paid" events); `/api/payments/mock` could mark any order paid for free once real keys exist; `/api/payments/verify` accepted a valid signature from a cheap order for any other group (cheap-signature replay); captured webhooks did not check amount or gateway order id. Keyless demo behaviour is preserved.
- **Provider-independent AI layer with a hard spending guard** (`src/lib/ai/`): mock, local Ollama (free), Anthropic (paid, blocked unless enabled + key + daily budget + token prices). Zod-validated output with one repair retry, timeout, prompt versions, usage log, mocked-output labelling. Live check on the local model returned valid JSON in 5.6 s at $0 (`npm run ai:smoke`); that run found a reasoning model spending its whole budget thinking, fixed and tested. Existing AI features still use `claude.ts`; migrating them to the new layer is not done.
- **All 8 lint errors fixed** with idiomatic patterns (no suppressions); lint now has 0 errors and 0 warnings.
- **End-to-end tests run for the first time**: 93 browser checks pass on two independent production servers. Three assertions were stale (they expected the fee split on the buyer page); updated, plus new checks for buyer privacy and "a stranger gets 404". The e2e run also caught a real regression in my own change (agent pay links created orders owned by `agent_*`), fixed and covered by an eval.
- **SQL tests run without any external service**: `npm run db:test` boots PGlite, applies migrations 0001-0009, runs the two SQL test files (78 checks); the same files pass on the hosted project.
- **CI workflow written** (`.github/workflows/ci.yml`): typecheck, lint, evals, db:test, parity, build, then browser e2e. **Not yet executed**; running it needs a push, which is not authorized.
- Hosted Supabase state verified and documented (D-12): migrations 0001-0009 applied, project treated as development.

## Tests (commands actually executed, results today)
| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | 0 errors, 0 warnings |
| `npm run evals` | **207/207** (156 original + 51 new: buyer privacy, claim ownership, AI layer 22, payment security 11, auth-mode matrix 8) |
| `npm run build` | pass |
| `npm run auth:test` (real Supabase Auth server + RLS, 43 checks) | **43/43**: email verification, no escalation via user_metadata/app_metadata/signup, tenant and customer isolation, team add/remove, refresh rotation, suspension, password reset, 60-way account switching, session expiry |
| `npm run e2e:auth` (real app + real auth + real Postgres + Chrome) | **42/42**, run twice in a row after fixing my own test races: sign-up with emailed confirmation, shop registration, admin approval with audit, Growth Studio on a real seller, a real customer's order with ownership, second seller isolation, password reset end to end, global sign-out on reset, suspension, forged demo cookies useless, unconfigured production closed |
| `npm run e2e` (two servers, real Chrome; start with `AUTH_MODE=demo`) | **93/93** (one run timed out once on the sticky buy bar and passed on re-run: a flake in a feature not touched here) |
| (previous) `npm run e2e`, re-run after the payment changes (first run 88/91: 3 stale assertions; a later run exposed an ownership regression, fixed) |
| `npm run db:test` (PGlite) | PASS privacy 43 checks, PASS rls_and_ledger 35 checks |
| `npm run parity` (memory vs Postgres, 16 scenarios) | **16/16** |
| `npm run concurrency` (real Postgres, 16 races) | **16/16**; removing the row lock in `create_checkout` is detected |
| `npm run growth:test` (real Postgres) | **66/66**; two attribution mutations (unpaid counted as revenue, purchase trigger off) both detected |
| `npm run e2e:growth` (real app + real Postgres + Chrome) | **20/20**: seller builds and publishes a campaign, a separate buyer arrives with UTM tags, pays, the seller sees 1 visitor / 1 order / ₹799 and the copilot names the campaign; stranger gets 404/403; another seller gets not-found; no horizontal scroll at phone width |
| Parity mutation tests | removing the stock clamp: 4 failures (caught). Changing rounding to +4999: **initially not caught**, so half-paise boundary scenarios were added; then caught (2 failures). SQL restored afterwards |
| Hosted `bazaar-ai`: privacy.test.sql, rls_and_ledger.test.sql | PASS 43 and PASS 35, each run rolled back, 0 rows left |
| Hosted 0009 smoke test | pass (checkout total, clamp, idempotent replay, capture, duplicate, recon 0, wrong-vendor rejected, refund audit, late capture refused, anon/authenticated cannot execute server functions) |

## In progress / not done
- **Growth Studio gaps (honest list):** no coupon discounts (the checkout has no coupon engine yet, so none are claimed); no finished-video generation (storyboards only; Creatomate/ElevenLabs adapters not built); no social account connection or API publishing (assisted flow only); no ad platform integration (spend is seller-reported; ROAS only from that number); funnel pages show no product images yet (seeding does not carry images into Postgres); the strategy page copy is English-only; Growth Studio uses the demo seller identity (role cookie) mapped to a Postgres vendor by slug, until Supabase Auth exists; background generation runs in the server process (works on a normal Node host; serverless needs a queue such as Inngest).
- **The app still calls `store.ts` directly.** The Postgres adapter exists, is tested, and is not yet the default. Moving reads (catalogue, search, dashboards, analytics) and switching call sites is the next phase of D-04. "PostgreSQL passes all 156 evals" is **not** claimed: parity currently covers the money path (16 scenarios drawn from the eval areas: checkout, payment, ledger, refund, stock race, expiry), not search, assistant, copilot, samples or analytics.
- **Real authentication (Supabase Auth)** not started. Auth is still the demo role cookie.
- Still not started: switching the legacy storefront/seller/admin to Postgres (the money path has an adapter, the 50 pages still read the memory store), product variants, shipments, returns, coupons, reviews tables, seller documents/verification, **Growth Studio**, observability (Sentry/PostHog/Langfuse), a full payment-provider interface (Razorpay sandbox calls are still unrun; only the signature/webhook handling was hardened and tested).

## Issues and risks
0. **PostgreSQL adoption is NOT complete.** In real-account mode the legacy storefront, cart, checkout, seller products/orders/earnings and admin orders/finance are fenced off (503 / "being moved") because they still run on the in-memory store. Only authentication, shop registration/approval, Growth Studio, funnel checkout and customer order history run on PostgreSQL for real accounts. Real-mode seller product management does not exist yet (the browser test seeds products by SQL).
0b. Auth is verified against the **local** official Supabase Auth server. The hosted project is unconfirmed and untouched; hosted-only settings (email templates, SMTP, redirect allow-list, JWT expiry, rate limits, asymmetric signing keys) must be configured and re-verified there before any real use.
0c. Migrations 0010 and 0011 are local/dev only (not applied to hosted).
1. Auth is a demo role cookie; `DEMO_MODE=off` plus Supabase Auth is required before real use.
2. PGlite has no pgvector: the vector column, HNSW index and semantic `search_products` are stripped locally and verified only on the hosted project.
3. Concurrent last-item purchase is tested serially (PGlite is single-connection). The SQL relies on row locks (`for update`) and `CHECK (stock >= 0)`; a parallel test needs a real Postgres connection pool. Not run.
4. CI workflow unexecuted.
5. The duplicate sensitive columns still exist on the base tables (hidden by grants); drop them once the Postgres adapter owns all writes (needs approval: destructive).
6. `select *` on `orders`, `order_items`, `vendors` is denied to API roles by design; clients must list columns.
7. Node 26.8.1 is on PATH; LTS version not verified, CI uses `lts/*`.
8. Stash `stash@{0}: On main: supabase shared state` from an earlier session still exists; its content is already in the committed shared-state work.

## Integrations
| Provider | Status |
|---|---|
| Supabase `bazaar-ai` | Configured, migrations 0001-0009 applied, empty tables, treated as development. Auth/Storage not wired |
| Vercel | Project exists; not touched; no deploy |
| Local Ollama | Running, models `qwen3.8-claude`, `abliterant/qwen3.5-rana`; free; will be the default non-paid AI provider |
| Anthropic / Gemini / OpenAI | No API keys in the environment; no paid calls made. The AI layer refuses paid calls by default |
| Razorpay | Mock checkout; real code unrun; sandbox needs test keys (connector present but unauthenticated) |
| Creatomate, ElevenLabs, Meta, Shiprocket, Resend, Sentry, PostHog, Langfuse, Inngest | Not started |

## Next execution steps
1. Payment provider interface (mock + Razorpay sandbox adapter, refunds, reconciliation) on top of the commerce port; needs Razorpay test keys to run for real.
2. Persist AI usage to `ai_runs` and move the existing AI features onto the new layer.
3. Switch the app's money path to the port (feature flag, memory default until proven), then reads.
4. Supabase Auth with roles in `app_metadata`, seller membership, RLS-backed reads.
5. Growth Studio first vertical slice on real catalogue and orders (campaign generator, funnel page with UTM, first-party events, attribution against a real test order).
