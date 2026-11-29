# MEMORY-STORE REFERENCE AUDIT

Generated 2026-11-29 by `python3 scripts/audit-memory-store.py` (scans imports of the in-memory demo store). Every reference is classified:
**isolated** = deliberately the demo adapter, demo-store internals, or a test/seed harness; **dual-mode** = application code whose real-account path is already PostgreSQL and which keeps the memory store only as its demo-mode branch; **unfinished** = application code not yet migrated to PostgreSQL.

**PostgreSQL adoption is NOT complete: 24 application files are still on the demo store.** While a path is listed in `MEMORY_PAGES` / `MEMORY_API` in `src/proxy.ts`, real accounts get a "being moved to the database" notice (or 503) instead of demo data.

Migrated so far: homepage, search, product page, shop page, cart pricing and stock APIs, `ProductCard`, Growth Studio, shop registration/approval, order history and tracking with cancellation, funnel checkout, real reviews, checkout and payment routes (dual-mode).

## Dual-mode: real accounts on PostgreSQL, demo branch on the demo store (4)
| File | Note |
|---|---|
| `src/app/api/checkout/route.ts` | real accounts run on PostgreSQL in this file; the demo store is only its demo-mode branch |
| `src/app/pay/[id]/page.tsx` | real accounts run on PostgreSQL in this file; the demo store is only its demo-mode branch |
| `src/app/seller/layout.tsx` | real accounts run on PostgreSQL in this file; the demo store is only its demo-mode branch |
| `src/app/seller/orders/page.tsx` | real accounts run on PostgreSQL in this file; the demo store is only its demo-mode branch |

## Unfinished (24)
| File | Why |
|---|---|
| `src/app/actions.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/admin/ledger/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/admin/orders/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/admin/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/admin/sellers/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/agent/tools/[name]/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/ai/ad-caption/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/ai/listing/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/assistant/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/mcp/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/role/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/seller/ads/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/api/seller/notifications/route.ts` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/compare/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/orders/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/samples/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/ads/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/earnings/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/onboarding/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/products/[id]/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/products/new/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/seller/products/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |
| `src/app/wishlist/page.tsx` | still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only |

## Isolated demo adapter, internals and harnesses (26)
| File | Role |
|---|---|
| `scripts/catalogue-test.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `scripts/commerce-parity.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `scripts/dev-db.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `scripts/e2e-fulfilment.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `scripts/e2e-storefront.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `scripts/evals.ts` | test/seed harness (uses the demo store as the reference or as seed source) |
| `src/components/header.tsx` | reads the demo store only for demo-mode-only controls (role switcher, demo review form) |
| `src/components/reviews.tsx` | reads the demo store only for demo-mode-only controls (role switcher, demo review form) |
| `src/lib/ad-caption.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/agent-tools.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/assistant-ai.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/assistant.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/buyer-views.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/commerce/memory.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/copilot.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/nav.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/persist.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/search.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/session.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/shared.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/webhook.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/lib/wishlist.ts` | demo-store internals and demo-store features (demo adapter) |
| `src/modules/catalogue/memory.ts` | the catalogue's demo adapter (selected only in demo/unconfigured mode) |
| `src/modules/catalogue/port.ts` | module that deliberately wraps the demo store |
| `src/modules/catalogue/postgres.ts` | module that deliberately wraps the demo store |
| `src/modules/growth/session.ts` | module that deliberately wraps the demo store |
