# PROGRESS

Last updated: 2026-11-29. Everything here was run or read on that date; code existing is never counted as working.
Branch `feat/postgres-store-and-growth-studio` (local commits only, nothing pushed). Earlier prototype QA history: `docs/PROGRESS_PROTOTYPE_QA_ROUND.md`.

## Completed and verified
- **Buyer/public privacy leak fixed** (app and database). Buyers see a whitelist DTO (`src/lib/buyer-views.ts`) with an ownership check; commission, payout, bank, GSTIN and Route ids moved to vendor/admin-only tables and hidden from `anon`/`authenticated` by column grants (migration 0007). The same sweep found and fixed: any visitor could open any order by id; vendor bank/GSTIN/commission were publicly readable; `refund_order` could not succeed for its only permitted callers (0008).
- **Database integrity** (0006): append-only ledger, one posting per (event, account), vendor column guard trigger, FK indexes, cached `auth.uid()` in policies.
- **Postgres commerce core behind a port** (`src/lib/commerce/`, migration 0009): checkout with server-side pricing, per-line commission snapshot, stock clamp and all-or-nothing reservation, idempotency keys, fulfilment transitions, expiry release, a state guard so a late payment cannot revive an expired group, and an automatic refund audit row. Proven equal to the memory store by a lockstep parity harness (below).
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
| `npm run evals` | **166/166** (156 original + 10 new: buyer privacy, claim ownership) |
| `npm run build` | pass |
| `npm run e2e` (two servers, real Chrome) | **93/93** (first run 88/91: 3 stale assertions; second run exposed an ownership regression, fixed) |
| `npm run db:test` (PGlite) | PASS privacy 43 checks, PASS rls_and_ledger 35 checks |
| `npm run parity` (memory vs Postgres, 16 scenarios) | **16/16** |
| Parity mutation tests | removing the stock clamp: 4 failures (caught). Changing rounding to +4999: **initially not caught**, so half-paise boundary scenarios were added; then caught (2 failures). SQL restored afterwards |
| Hosted `bazaar-ai`: privacy.test.sql, rls_and_ledger.test.sql | PASS 43 and PASS 35, each run rolled back, 0 rows left |
| Hosted 0009 smoke test | pass (checkout total, clamp, idempotent replay, capture, duplicate, recon 0, wrong-vendor rejected, refund audit, late capture refused, anon/authenticated cannot execute server functions) |

## In progress / not done
- **The app still calls `store.ts` directly.** The Postgres adapter exists, is tested, and is not yet the default. Moving reads (catalogue, search, dashboards, analytics) and switching call sites is the next phase of D-04. "PostgreSQL passes all 156 evals" is **not** claimed: parity currently covers the money path (16 scenarios drawn from the eval areas: checkout, payment, ledger, refund, stock race, expiry), not search, assistant, copilot, samples or analytics.
- **Real authentication (Supabase Auth)** not started. Auth is still the demo role cookie.
- Product variants, shipments, returns, coupons, reviews tables, seller documents/verification, Growth Studio, AI provider layer, observability, payment-provider abstraction: not started (AI layer and payment abstraction are next).

## Issues and risks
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
| Anthropic / Gemini / OpenAI | No API keys in the environment; no paid calls made |
| Razorpay | Mock checkout; real code unrun; sandbox needs test keys (connector present but unauthenticated) |
| Creatomate, ElevenLabs, Meta, Shiprocket, Resend, Sentry, PostHog, Langfuse, Inngest | Not started |

## Next execution steps
1. AI provider abstraction (mock, Ollama, Anthropic) with a spending guard that blocks paid providers unless explicitly enabled and budgeted; usage tracking; prompt versions; evals.
2. Payment provider abstraction (mock + Razorpay sandbox adapter, signature verification, idempotent webhooks) on top of the commerce port.
3. Switch the app's money path to the port (feature flag, memory default until proven), then reads.
4. Supabase Auth with roles in `app_metadata`, seller membership, RLS-backed reads.
5. Growth Studio first vertical slice on real catalogue and orders (campaign generator, funnel page with UTM, first-party events, attribution against a real test order).
