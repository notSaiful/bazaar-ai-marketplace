# ARCHITECTURE (as built, 2026-11-29)

## Stack (from `package.json`)
Next.js 16.4.6 App Router, React 19.3, TypeScript 5, Tailwind 4.3.3, Zod 4, `@supabase/supabase-js`, `@anthropic-ai/sdk`, `lucide-react`. Tests: `tsx scripts/evals.ts` (156 checks), `scripts/e2e.mjs` (Playwright core, real Chrome). No component library, no ORM, no charts library (SVG in `src/components/charts.tsx`).

## Layers today
```
src/app/            routes: storefront, /seller, /admin, /pay, /samples, API routes, /.well-known/ucp
src/components/     UI (about 60 files)
src/lib/store.ts    ALL domain logic: catalogue, checkout, stock, ledger, refunds, payouts, analytics (932 lines)
src/lib/state.ts    signed cookie mutation log + tokens;  persist.ts writes it after each mutation
src/lib/shared.ts   optional: one shared event log in Supabase (table event_log) instead of per-visitor cookies
src/lib/search.ts   hybrid keyword + concept ranker, reciprocal rank fusion
src/lib/claude.ts   one gateway for model calls: Zod-validated output, timeout, deterministic fallback
src/lib/assistant*.ts, ai.ts, copilot.ts, agent-tools.ts   guarded assistant, photo-to-listing, read-only copilot, MCP tools
src/lib/webhook.ts, razorpay.ts   signed idempotent webhook handler, real-order code (never run against Razorpay)
supabase/migrations 0001-0006: schema, RLS, atomic functions, event log, hardening, ledger integrity
supabase/tests/     SQL regression test for RLS and ledger
```

## Data flow
Every mutating store function is wrapped in `logged(...)`, is deterministic (virtual clock, content-hash ids) and appends to a log. State = deterministic seed + replay of the log. Modes:
1. **Default / no Supabase:** log lives in a signed cookie per visitor.
2. **Shared mode** (when `supabaseService()` is available and `SHARED_STATE` is not `off`): one ordered `event_log` in Postgres; each server instance replays it and pulls newer rows; appends use optimistic concurrency (`append_events`).

Postgres tables for orders, ledger, payments, products exist and are RLS-protected, but **the app does not read or write them**. They are tested in isolation by `supabase/tests/rls_and_ledger.test.sql`.

## Invariants kept (and tested by evals)
Money is integer paise; server owns prices, stock and refunds; AI only proposes; every ledger event balances; webhook capture is idempotent; stock reservation is all-or-nothing.

## Known architectural limits
- Business logic is concentrated in one 932-line file; the cookie mode caps history (~100 actions).
- Auth is a role cookie, not Supabase Auth.
- No variants, carts table, refunds table (partial refunds), shipments, returns, coupons, reviews table in SQL.
- Images are generated illustrations or checked-in photos; uploads not durable except via the planned Supabase Storage flow in README.

## Commerce port (added 2026-11-29, approved migration path)
`src/lib/commerce/port.ts` defines `CommerceStore` (createCheckout, capturePayment, failPayment, advanceOrder, refundOrder, snapshot). `memory.ts` wraps the existing store; `postgres.ts` calls atomic SQL functions (migration 0009 and earlier) through a tiny `Sql` interface, so the same adapter runs on PGlite in tests and on Postgres in production. `scripts/commerce-parity.ts` is the gate: both adapters must produce identical state after every scenario. The app has **not** been switched to the port yet; call sites still use `store.ts`.

## Growth Studio (Postgres-native, added 2026-11-29)
`src/modules/growth/` (repository with explicit ownership checks, grounded AI generation, typed-tool copilot, visitor cookie), `src/lib/pg.ts` (pool from `DATABASE_URL`), pages under `/seller/growth` and public `/c/[slug]`, API routes under `/api/growth/*`. Reads and writes go to PostgreSQL through the same `Sql` interface as the commerce adapter. Local real Postgres: `scripts/lib/localpg.ts`, `npm run dev:db`.

## Target (approved; remaining work tracked in PROGRESS.md)
`Store` interface with two adapters (in-memory log, Postgres). Server actions call the interface. Postgres adapter calls the existing SQL functions (`reserve_stock`, `capture_payment`, `advance_order`, `refund_order`) through the service role, with user-facing reads through RLS. Switch default after the eval suite passes on both. Growth Studio and further modules get their own folders under `src/modules/<domain>` rather than growing `store.ts`.
