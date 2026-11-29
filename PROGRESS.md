# PROGRESS

Last updated: 2026-11-29. Everything below is something that was run or read on that date. Nothing is claimed from code existing alone.
The previous prototype QA history (114 evals, 41 e2e, axe results) is kept in `docs/PROGRESS_PROTOTYPE_QA_ROUND.md`.

## Completed
- **Phase 0 audit** of repository, tooling and the live Supabase project (findings in `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`).
- **Database hardening, migration `0006_ledger_integrity_and_perf.sql`**, dry-run in a rolled-back transaction, then applied to the live `bazaar-ai` Supabase project:
  - `ledger_entries` is now append-only (UPDATE, DELETE and TRUNCATE are rejected) with one posting per `(event_id, account)`.
  - `reserve_stock` refuses stock from suspended vendors (still all-or-nothing).
  - Vendor `status`, `commission_bps`, `owner_id`, `razorpay_account_id` can only be changed by an admin or the server (trigger), replacing a self-referencing RLS policy that raised `infinite recursion detected in policy` after the auth.uid() rewrite.
  - 11 foreign-key indexes added; 7 RLS policies now evaluate `(select auth.uid())` once per statement.
- **Regression test** `supabase/tests/rls_and_ledger.test.sql`: seller isolation, buyer/anon visibility, admin powers, ledger integrity, idempotent capture, stock reservation. Result on the live project after migration: `RESULT: PASS (35 checks)`; it rolls back everything it creates (verified: 0 rows left).
- Docs written: `docs/` ARCHITECTURE, IMPLEMENTATION_PLAN, DATABASE_SCHEMA, INTEGRATIONS, SECURITY, TESTING, DEPLOYMENT, DECISIONS, PROJECT_BRIEF.

## In progress
- Nothing is mid-flight in code. The big open item is the architecture move from the signed-cookie event log to Postgres as source of truth (Phase 1, see `docs/IMPLEMENTATION_PLAN.md`). It is **not started** and needs the owner's go-ahead because it replaces `src/lib/store.ts` (932 lines) that all 156 evals exercise.

## Tests
| Command | Result (2026-11-29) |
|---|---|
| `npm run typecheck` | passes, no output |
| `npm run lint` | **8 errors**, all `react-hooks/set-state-in-effect` and similar in UI files (e.g. `src/components/theme-toggle.tsx:9`, `side-nav.tsx:160`); present before this session |
| `npm run evals` | **156/156 checks passed** (the docs previously said 114) |
| `npm run build` | succeeds |
| `npm run e2e` | **not run** this session (needs two servers and Chrome) |
| `supabase/tests/rls_and_ledger.test.sql` on live `bazaar-ai` | PASS (35 checks) |
| Supabase security advisor | 0 errors. Remaining warnings are understood: `my_vendor_ids()` must stay executable by anon/authenticated because the public product policy calls it; `advance_order` is meant for signed-in sellers; `vector` and `pg_trgm` live in `public`; `event_log` has RLS and no policy on purpose (service role only) |

## Issues
1. **Buyers can read every seller's `commission_paise` and `payout_paise` for orders in their own group** (confirmed by test: RLS shows the whole group). The README calls the split intentional, but it exposes one seller's financials to the buyer and to other sellers' customers. Proposed fix: move settlement figures to a vendor/admin-only table. Not changed yet because it alters the order schema.
2. **The app does not use the database for commerce yet.** Orders, ledger and stock live in the in-memory store; Postgres only holds the `event_log` used by the optional shared mode. The Postgres ledger and functions are tested but not wired to the UI.
3. **Auth is a demo role cookie**, not Supabase Auth. Server actions check it, but it is not a security boundary.
4. 8 lint errors (above). The documented "lint is clean" was out of date.
5. Uncommitted work from the earlier session (`feat/supabase-shared-state`: `shared.ts`, `instrumentation.ts`, migrations 0004/0005, edits to `store.ts` and routes) is still uncommitted; a backup patch was saved in the session scratchpad. Migration 0006 and the tests are also uncommitted.
6. With the Supabase keys in `.env.local`, shared mode is active locally (`sharedEnabled()`); `event_log` has 0 rows so far.
7. Node 26.8.1 is on PATH (`~/node-24` also exists). I did not verify which is LTS; pin it in CI after checking.

## Integrations
| Provider | Status |
|---|---|
| Supabase (`bazaar-ai`, ap-south-1) | Configured. Migrations 0001–0006 applied; tables empty; used for the optional `event_log` only. Auth not wired |
| Vercel (`vendora-marketplace`, team notsaifuls-projects) | Project exists; vault notes it had no env vars set as of 2026-11-28 (not re-checked today) |
| Anthropic | Code path exists with deterministic fallback; key not set, live call untested |
| Razorpay | Mock checkout by default; real order/verify code never run against Razorpay; Route transfers simulated. The Razorpay MCP connector is present but unauthenticated |
| Creatomate, ElevenLabs (API), Meta Marketing API, Shiprocket, Resend, Sentry, PostHog, Langfuse, Inngest | Not started |

## Next execution steps
1. Owner decisions listed in `docs/DECISIONS.md` (D-10): approve the Postgres source-of-truth move, and the minimal-vs-rich UI direction.
2. Commit the current branch in logical commits once approved.
3. Fix the buyer-visibility leak (Issue 1) in a migration plus a test.
4. Phase 1: `Store` port with a Postgres adapter, Supabase Auth, and the same 156 evals running against both adapters.
5. Fix the 8 lint errors.
