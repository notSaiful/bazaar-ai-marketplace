# TESTING

## Commands and last results (2026-11-29)
| Command | What it covers | Result |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | pass |
| `npm run lint` | ESLint (Next config) | 0 errors, 0 warnings |
| `npm run evals` | 208 checks: commission rounding, refund scenario, ledger balance, webhook signature/replay, last-unit stock race, failed-payment release, tenancy and transitions, buyer privacy and order ownership, Hinglish golden set, agent accuracy, injection/refusal sets, MCP flow, replay determinism, Samples, Claude fallbacks with a fake model. Writes `evals/report.md` | 208/208 pass |
| `npm run build` | production build | pass |
| `npm run e2e` | real-browser journeys on two production servers sharing only cookies (`SHARED_STATE=off PORT=3101 npm start & ... 3102`, then `npm run e2e`; needs Chrome) | 93/93 pass |
| `npm run db:test` | migrations 0001-0009 on PGlite + `supabase/tests/*.test.sql` | PASS privacy (43), PASS rls_and_ledger (35) |
| `npm run parity` | 16 scenarios through the memory and Postgres commerce adapters in lockstep; compares stock, order states, commission/payout, ledger rows, reconciliation | 16/16 |
| `npm run concurrency` | genuine races on real PostgreSQL 17.12 (embedded-postgres): last unit, oversubscription, idempotency, duplicate webhook/refund/accept, payment-vs-cancel | 16/16 |
| `npm run growth:test` | Growth Studio on real Postgres: grounding, funnel, attribution vs real orders, RLS isolation, consent, copilot | 66/66 |
| `npm run e2e:growth` | browser journey seller -> buyer -> attributed result (needs `npm run dev:db`, app started with DATABASE_URL and AI_PROVIDER=mock) | 20/20 |
| `npm run auth:test` | real Supabase Auth server + RLS: verification, escalation attempts, isolation, team, refresh, suspension, reset, switching, expiry | 43/43 |
| `npm run e2e:auth` | browser journeys with real accounts incl. unconfigured-production denial (`npm run build` first) | 45/45 |
| `npm run catalogue:test` | memory vs PostgreSQL catalogue parity and storefront privacy | 26/26 |
| `npm run e2e:storefront` | real-account storefront journey (build first) | 50/50 |
| `npm run payments:test` | checkout, test gateway, signed confirmation/webhooks, cancellation on real Postgres | 43/43 |
| `npm run fulfilment:test` | seller lifecycle on real Postgres with real claims: accept/reject/pack/ship/track/deliver/failed delivery/return-to-origin, invalid and cross-shop transitions, concurrent accepts, two sellers fulfilling one order independently, derived master status, notifications, minimal address disclosure, refunds + ledger, auto-cancel of orders never accepted, the app layer (messages, ISO timestamps) | 95/95 |
| `npm run e2e:fulfilment` | browser journey with real accounts: customer buys from two sellers; each seller (own account) accepts, packs, ships with tracking, reports failed delivery, delivers, rejects, or receives a returned parcel; customer sees tracking, master status and alerts; other people's orders 404; phone layout | 36/36 |
| `npm run seller:test` | seller catalogue, variants and inventory on real Postgres with real claims: product CRUD and inline validation, team-role permissions, photo upload safety, approval workflow, variants, variant-aware checkout/cancel/restock, the stock audit log (every unit accounted for), adjustments and alerts, import/export, forecast, bulk edit, shopper variant pricing, 40-way concurrency | 114/114 |
| `npm run e2e:seller` | browser journey with real accounts: create and validate a product, upload a photo, publish, build variants, a shopper buys one, inventory adjust/history/alerts/file import, CSV product import, bulk edit, admin approval and rejection, staff permissions, phone and tablet layout | 59/59 |
| `npm run jobs:test` | scheduled maintenance on real Postgres: unpaid checkouts released, unaccepted orders cancelled and refunded, idempotent, never overlapping, retries, crash recovery, secret-protected endpoint | 24/24 |
| `npm run preview:check -- <url>` | audit of a running demo/preview: every area for customer, seller and admin, a purchase, every internal link, AI endpoint, phone layout, screenshots | 55 checks |
| Same SQL tests on hosted `bazaar-ai` (rolled back) | 43 + 35 | pass |

Parity harness quality: it was mutation-tested. Removing the SQL stock clamp produced 4 failures. Changing commission rounding to `+ 4999` was first NOT detected (the scenarios never hit a half-paise boundary); boundary scenarios were added and the mutation is now caught.

## How to run the SQL test
Run the file's contents in the Supabase SQL editor (or `execute_sql`) on a database with migrations 0001–0006. It always ends in a deliberate exception; the first line is `RESULT: PASS (n checks)` or `RESULT: FAIL (k of n)`, followed by one line per failed check. It rolls back all its data. Do not point it at a database where a rollback would be unacceptable.

Test-writing lessons from today: (1) JWT claims set with `set_config(..., true)` persist across `reset role`, so clear them before testing `anon` (a missed reset produced a false "anon sees orders"); (2) Postgres refuses `TRUNCATE` while deferred triggers are pending, flush with `set constraints all immediate`.

## Not tested yet
Parallel purchases on a real Postgres (PGlite is single-connection); Supabase Auth flows (not built); seller isolation through HTTP on Postgres (app not switched yet); accessibility and Lighthouse after recent UI changes; any live Razorpay or AI-provider call; the CI workflow itself (needs a push); everything in Growth Studio.

## Fulfilment suite: how it was checked (2026-11-29)
Three mutations of `0014_fulfilment.sql` were each caught: removing the shop-membership check (10 failures), allowing a return without a failed delivery (2), counting cancelled sub-orders as active in the master status (1). Bugs the suites found while this was built: abandoned checkouts leave `cancelled` orders that would have shown in a seller's list (now hidden: only paid groups are listed); `pg` returns timestamps as `Date`, which crashed the detail page in the browser while the SQL tests passed (now normalised and tested); a test helper raced on an unchanged redirect URL (results now carry a unique `r` parameter).
