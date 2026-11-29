# TESTING

## Commands and last results (2026-11-29)
| Command | What it covers | Result |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | pass |
| `npm run lint` | ESLint (Next config) | 8 errors, pre-existing, UI hooks |
| `npm run evals` | 156 checks: commission rounding, refund scenario, ledger balance, webhook signature/replay, last-unit stock race, failed-payment release, tenancy and transitions, Hinglish golden set, agent price/stock accuracy, injection/refusal sets, MCP flow, replay determinism, Samples, Claude fallbacks with a fake model. Writes `evals/report.md` | 156/156 pass |
| `npm run build` | production build (runs `scripts/client-keys.ts` first) | pass |
| `npm run e2e` | real-browser journeys on two production servers sharing only cookies (needs Chrome: `PORT=3101 npm start & PORT=3102 npm start & sleep 5 && npm run e2e`) | not run today; the archived PROGRESS file records 41/41 from the earlier QA round (date not stated there) |
| `supabase/tests/rls_and_ledger.test.sql` | database-level RLS, tenant isolation, ledger integrity, stock | PASS (35 checks) on live project |

## How to run the SQL test
Run the file's contents in the Supabase SQL editor (or `execute_sql`) on a database with migrations 0001–0006. It always ends in a deliberate exception; the first line is `RESULT: PASS (n checks)` or `RESULT: FAIL (k of n)`, followed by one line per failed check. It rolls back all its data. Do not point it at a database where a rollback would be unacceptable.

Test-writing lessons from today: (1) JWT claims set with `set_config(..., true)` persist across `reset role`, so clear them before testing `anon` (a missed reset produced a false "anon sees orders"); (2) Postgres refuses `TRUNCATE` while deferred triggers are pending, flush with `set constraints all immediate`.

## Not tested yet
Concurrent purchases on Postgres (the in-memory eval covers the last-unit race, the SQL function relies on row locks and CHECK but is not exercised in parallel); Supabase Auth flows; seller isolation through the HTTP/API layer on Postgres; accessibility and Lighthouse after recent UI changes; any live Razorpay or Anthropic call; anything in Growth Studio.
