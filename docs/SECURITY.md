# SECURITY (state on 2026-11-29)

## Verified today (live `bazaar-ai`, by `supabase/tests/rls_and_ledger.test.sql`, 35 checks pass)
- Seller A cannot read B's draft products, orders or ledger, cannot update B's products or shop, cannot call `advance_order` on B's order.
- A seller cannot change own commission, status, owner or payment account; cannot self-register as active; cannot insert orders.
- Invalid order transitions are rejected; a customer cannot call `refund_order`.
- Anonymous users see no orders, ledger, non-live products, or products of suspended vendors.
- Ledger rows cannot be updated, deleted or truncated; duplicate postings and unbalanced events are rejected; duplicate payment capture is a no-op.

## Application-level controls present in code (exercised by evals, not re-audited today)
Server-side price/stock/refund authority; signed webhook verification; prompt-injection and price-manipulation refusals in the assistant; untrusted product text and reviews; HttpOnly signed demo cookies; CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS in production (`next.config.ts`); upload checks for video (signature, duration, size).

## Open risks
1. **Auth is a demo role cookie** (`DEMO_MODE`). Set `DEMO_MODE=off` and wire Supabase Auth before any real use.
2. **Buyer can see other sellers' commission/payout** on orders in their group (see PROGRESS Issue 1).
3. **App does not use RLS yet**: it uses the service role on the server for shared mode. The service-role key is in `.env.local` (gitignored, verified with `git check-ignore`). Never put it in client code or Vercel public vars.
4. `my_vendor_ids()` is executable by anon and authenticated (accepted, DECISIONS D-07; it returns only the caller's own ids).
5. `vector` and `pg_trgm` extensions are in the `public` schema (advisor WARN); low risk, move later.
6. Rate limiting exists for agent endpoints only; none for login (there is none yet) or uploads beyond size checks.
7. No security scanning in CI; no dependency audit run today.
8. Razorpay: signature code never run against real Razorpay; Route transfers are simulated.

## Rules
Secrets only in ignored env files or Vercel env; `.env.example` lists names only. Financial actions are server-side and audited; corrections are reversing ledger events. AI proposes, never executes money or account changes.
