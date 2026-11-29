# SECURITY (state on 2026-11-29)

## Verified today (live `bazaar-ai`, by `supabase/tests/rls_and_ledger.test.sql`, 35 checks pass)
- Seller A cannot read B's draft products, orders or ledger, cannot update B's products or shop, cannot call `advance_order` on B's order.
- A seller cannot change own commission, status, owner or payment account; cannot self-register as active; cannot insert orders.
- Invalid order transitions are rejected; a customer cannot call `refund_order`.
- Anonymous users see no orders, ledger, non-live products, or products of suspended vendors.
- Ledger rows cannot be updated, deleted or truncated; duplicate postings and unbalanced events are rejected; duplicate payment capture is a no-op.

## Application-level controls present in code (exercised by evals, not re-audited today)
Server-side price/stock/refund authority; signed webhook verification; prompt-injection and price-manipulation refusals in the assistant; untrusted product text and reviews; HttpOnly signed demo cookies; CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS in production (`next.config.ts`); upload checks for video (signature, duration, size).

## Fixed 2026-11-29: buyer and public exposure of seller financials
- App: `/orders/[id]` now renders a whitelist DTO (`src/lib/buyer-views.ts`), checks that the viewer owns the order (or is admin) and no longer shows commission or payout. 9 evals assert the shape.
- Database (migration 0007): commission, payout, settled, bank, GSTIN and Route account moved to vendor/admin-only tables (`order_settlements`, `order_item_settlements`, `vendor_private`, kept in sync by triggers); column-level grants hide the sensitive columns on `orders`, `order_items`, `vendors` from `anon`/`authenticated`. `supabase/tests/privacy.test.sql`: PASS (43 checks) on the hosted project.
- Side effect: API clients must list columns explicitly (`select *` on those three tables is denied to anon/authenticated).
- Also fixed (migration 0008): `refund_order` could never succeed for its only permitted callers (server roles) because it required an admin JWT claim.

## Fixed 2026-11-29: payment path
Each item is replayed as an attack in `scripts/evals.ts` (group `payment-security`) and must be rejected without changing order state:
- Forged webhook signed with the public demo secret when real keys are configured (the secret had a public fallback).
- Free "payment" through the mock gateway once real keys exist (the mock gateway is now disabled then).
- Replay of a valid checkout signature from a cheap order against a different, expensive group (the Razorpay order id must now match the group).
- Signed webhook with a wrong amount, a missing amount (with real keys) or a different gateway order id.
Remaining demo-mode caveat: with no Razorpay keys the mock gateway is intentionally open (it is a demo); never deploy real products in that mode.

## AI spending control
Paid AI never runs by default. It needs `AI_PAID_ENABLED=1`, an API key, `AI_DAILY_BUDGET_USD > 0` and `AI_PRICE_IN_PER_MTOK`/`AI_PRICE_OUT_PER_MTOK`; blocked attempts make no network request; a per-minute rate limit applies to every provider; transport errors are never retried. Covered by 22 evals.

## Real authentication (2026-11-29, verified against the real Supabase Auth server locally)
- Roles only from `app_metadata`; a user can write `user_metadata` but it is ignored (mutation-tested); signup and `PUT /user` cannot set `app_metadata`; seller approval, shop suspension and team changes are admin/owner-only functions that write the audit log with the caller's identity.
- Sessions: HttpOnly cookies, `getClaims()` verification, refresh rotation (replaying a token two rotations old fails; one-step replay is tolerated by design for failed saves), expired tokens rejected, password reset ends all sessions, suspended accounts cannot sign in or refresh (auth-server ban plus profile status).
- Enumeration: sign-up and reset give the same answer whether or not an address exists; login errors are neutral.
- Demo authentication cannot operate silently in production: `AUTH_MODE` unset means unconfigured (private areas denied). Forged demo cookies are ignored in real and unconfigured modes.
- Open redirects blocked (`safeNext`). Service key is never read by the app; only the publishable key is used.
- Not covered yet: rate limiting of login (rely on the auth server's limits, configure on hosted), MFA, CAPTCHA, email-link scanners consuming one-time codes.

## Catalogue visibility (migration 0012)
Shoppers read products through column-level grants: `flag_reason`, `moderation_note` and the embedding are not readable by `anon`/`authenticated` at all. The storefront queries as the viewer, so a suspended shop's products, drafts and held reviews are invisible without any application filter to forget. Reviews: only through `submit_review` (paid order required, one per customer, hold on links/instruction-like text); direct inserts and updates are denied; ratings are derived by trigger. Covered by `npm run catalogue:test` and `npm run e2e:storefront`.

## Checkout, payment and cancellation for real accounts (verified by `payments:test`, `e2e:storefront`)
Checkout/payment endpoints require sign-in (401), act only on the caller's own checkout (others get 404), recompute all money in the database, and are idempotent. The test gateway is refused while Razorpay keys exist; with keys, confirmation and webhooks need the right signature, amount and gateway order id. Cancellation is a database function that checks ownership and state, refunds through the same ledger path as an admin refund, restocks, and audits with the buyer's identity. Idle-connection errors no longer crash the server.

## Open risks
1. **Auth is a demo role cookie** (`DEMO_MODE`). Set `DEMO_MODE=off` and wire Supabase Auth before any real use.
2. ~~Buyer can see other sellers' commission/payout~~ fixed, see above.
3. **App does not use RLS yet**: it uses the service role on the server for shared mode. The service-role key is in `.env.local` (gitignored, verified with `git check-ignore`). Never put it in client code or Vercel public vars.
4. `my_vendor_ids()` is executable by anon and authenticated (accepted, DECISIONS D-07; it returns only the caller's own ids).
5. `vector` and `pg_trgm` extensions are in the `public` schema (advisor WARN); low risk, move later.
6. Rate limiting exists for agent endpoints only; none for login (there is none yet) or uploads beyond size checks.
7. No security scanning in CI; no dependency audit run today.
8. Razorpay: signature code never run against real Razorpay; Route transfers are simulated.

## Rules
Secrets only in ignored env files or Vercel env; `.env.example` lists names only. Financial actions are server-side and audited; corrections are reversing ledger events. AI proposes, never executes money or account changes.
