# IMPLEMENTATION PLAN

Honest sizing: the master brief (full marketplace, seller OS, admin, commerce engine, AI agents, Growth Studio, observability, deploy) is many weeks of engineering. This plan orders it into verifiable slices. A slice is done only when its tests ran and passed. Status column reflects 2026-11-29.

| Phase | Scope | Status |
|---|---|---|
| 0 Audit and setup | repo, tools, live DB audit, docs | **done** (this session) |
| 1a DB integrity | ledger append-only, vendor column guard, indexes, RLS test | **done**, applied and tested |
| 1b Source of truth | `Store` port, Postgres adapter, parity evals | not started, **needs approval (D-04)** |
| 1c Auth | Supabase Auth (email), roles in `app_metadata`, replace role cookie, RLS-backed reads | not started |
| 1d Privacy fix | settlement figures out of buyer-readable `orders`; test | not started |
| 2 Catalogue | categories, brands, variants, images, pagination, Postgres search | partly in prototype (search, product page); variants missing |
| 3 Seller portal | exists in prototype (onboarding, products, inventory, orders, earnings); needs Postgres + variants, bulk import, payout reports | partial |
| 4 Commerce | multi-seller split exists; add partial refunds table, shipments, returns, coupons, sandbox payments with real provider | partial |
| 5 Admin | exists (approvals, moderation, orders, ledger, commission); add audit log UI, permissions, settings | partial |
| 6 AI | assistant, listing, copilot exist with fallbacks; add prompt versions, usage/cost tracking, tool audit, live-model evals | partial |
| 7 Growth Studio | campaigns, creatives, funnels, social, ads, attribution | **not started** |
| 8 Quality | lint fixes, a11y, perf budget (Lighthouse), concurrency test on Postgres, e2e against deployed URL | partial |
| 9 Deploy | env vars on Vercel, preview, CI | not started |

## Order of work after approval
1. Commit current branch in focused commits (needs owner OK).
2. 1d (small, high value), then 1b, then 1c. Each adds SQL tests next to the SQL.
3. Growth Studio MVP vertical slice before breadth: pick a real product, generate campaign copy (Claude, validated, labelled as hypotheses), landing page at `/c/<slug>` with UTM + first-party events, add-to-cart through the real checkout, attribution query on real orders. Social publishing and Meta Ads stay "assisted/draft" until credentials and app review exist.
4. Observability (Sentry, PostHog, Langfuse) added when there is a deployed environment to observe.

## Not doing, on purpose
Kubernetes, microservices, a second database, a separate search engine (see DECISIONS D-11).
