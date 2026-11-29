# DEPLOYMENT

## Current
Vercel project `vendora-marketplace` (team notsaifuls-projects), live URL https://vendora-marketplace-eight.vercel.app. Git remote: `notSaiful/bazaar-ai-marketplace` on GitHub. Not redeployed today; the deployed build may differ from `feat/supabase-shared-state`.

## Authentication modes (production builds)
`AUTH_MODE=supabase` (real accounts: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`, optional `SITE_URL`), or `AUTH_MODE=demo` (explicit demo, never for real shoppers). With neither, privileged areas are denied. Hosted-only auth settings to configure and verify before real use: redirect allow-list for `/auth/callback`, SMTP, email templates, JWT expiry, refresh-token reuse, rate limits.

**Important for the existing public demo:** it runs a production build, so after the next deploy it will refuse the seller/admin demo areas until `AUTH_MODE=demo` is set in its environment on purpose. That is the intended safety behaviour, not a bug.

## Environment variables (names from `.env.example`; set values in Vercel, never in git)
| Variable | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase clients |
| `SUPABASE_SERVICE_ROLE_KEY` (server only) | shared state, server-side commerce |
| `DEMO_STATE_SECRET` | signs demo cookies, long random value in production |
| `DEMO_MODE=off` | disable role switcher once real auth exists |
| `SHARED_STATE=off` | force per-visitor cookies even with Supabase configured |
| `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_MODE` | live AI, `AI_MODE=mock` forces off |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | real payments in test mode |
| `NEXT_PUBLIC_SITE_URL` | sitemap |

## Release checklist (use before any production deploy)
1. `npm run typecheck && npm run lint && npm run evals && npm run build` all green (lint currently has 8 known errors).
2. Apply new migrations to the Supabase project, run `supabase/tests/rls_and_ledger.test.sql`, check security and performance advisors.
3. Preview deploy first (`vercel deploy`), smoke test checkout, pay, seller order, admin refund.
4. Production only after owner approval. Payments stay in sandbox until provider approval is documented in `INTEGRATIONS.md`.

## Not set up
GitHub Actions CI, preview-environment secrets, error monitoring, custom domain.
