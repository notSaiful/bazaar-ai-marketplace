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

## Preview deployment (demo) for visual review: 2026-11-29
A Vercel **Preview** (never production) of branch `feat/postgres-store-and-growth-studio` was created from the CLI so the product can be explored without a database:

`https://vendora-marketplace-fuja4xexr-notsaifuls-projects.vercel.app` (Preview, protected by Vercel Authentication: open it while logged into the owning Vercel account).

How it was made, and why it is safe:
- `vercel deploy --target preview` with per-deployment settings only (nothing was added to the project's saved environment): `AUTH_MODE=demo`, `SHARED_STATE=off`, `AI_MODE=mock`, `PREVIEW_BANNER=1`, a freshly generated `DEMO_STATE_SECRET`, and the two public Supabase variables blanked. The project's Preview target has no service-role key and no `DATABASE_URL`, so nothing can read or write the unconfirmed hosted Supabase project.
- `vercel.json` disables Git-triggered deployments for this one branch, because a Git build would inherit only the project's incomplete settings (no `AUTH_MODE`, so every privileged area would be denied). Merge to `main` is unaffected.
- Demo authentication (`AUTH_MODE=demo`) was set only on this deployment. It is a role switcher with no passwords; sessions live in the visitor's browser cookie.
- Production was not changed: no `--prod`, no promotion, no domain or DNS change. The newest production deployment before and after is the same.

To redeploy the same preview: `SECRET=$(openssl rand -hex 24); vercel deploy --target preview -e AUTH_MODE=demo -e SHARED_STATE=off -e PREVIEW_BANNER=1 -e AI_MODE=mock -e DEMO_STATE_SECRET="$SECRET" -e NEXT_PUBLIC_SUPABASE_URL= -e NEXT_PUBLIC_SUPABASE_ANON_KEY= --build-env NEXT_PUBLIC_SUPABASE_URL= --build-env NEXT_PUBLIC_SUPABASE_ANON_KEY=`.
Audit any running deployment with `npm run preview:check -- <url>`.

Side effect to know about: `vercel curl` created a **Protection Bypass for Automation** token on the project (used only for verification, never printed or stored in the repository). Revoke it in Vercel: Project, Settings, Deployment Protection, Protection Bypass for Automation.

For real accounts on Vercel (not done): set `AUTH_MODE=supabase`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL` (a confirmed database), `SITE_URL`, and `CRON_SECRET` (16+ characters; Vercel Cron sends it) so `/api/cron/maintenance` can run; schedule it every minute or two.

## Preview 2: the "Paper & Ink" redesign (2026-11-29)
`https://vendora-marketplace-tokrdalnn-notsaifuls-projects.vercel.app` (Preview, protected: open it while logged into the owning Vercel account). Built from commit `5cd26a2` with the same per-deployment settings as the first preview. The first preview (`...fuja4xexr...`) still exists and shows the earlier design.

- The protection-bypass token created earlier by `vercel curl` was **revoked** (the project now has 0 tokens) and none was created for this deployment. A protected deployment therefore cannot be browsed by automation; verification of this preview was: target `preview`, status Ready, anonymous request redirects to Vercel SSO (protection on), clean build log, production untouched (no production deployment created; newest is 28 Nov 22:20), `main` unchanged. The same build, with the same environment, was audited locally: `npm run preview:check` 55/55, Lighthouse accessibility 100 on three key pages, all journeys green. Please open the live URL and report anything that differs.
- Do not run `vercel curl` against this project: it silently creates a new protection-bypass token.

## Preview 3: the "Market Stall" redesign (2026-11-29)
`https://vendora-marketplace-d0zvrawgy-notsaifuls-projects.vercel.app` (Preview, protected: open it while logged into the owning Vercel account). Built from commit `b66430f` on `feat/postgres-store-and-growth-studio` with the same per-deployment settings as the earlier previews (demo auth, no database, mock AI, preview banner, blank public Supabase variables). Previews 1 and 2 still exist.

Verification: `vercel inspect` shows target `preview`, status Ready; an anonymous request returns 302 (deployment protection is on); no bypass token was created or used. The same build was audited locally with the same environment: `preview:check` 55/55, `e2e` 93/93, `e2e:storefront` 50/50, evals 208/208, Lighthouse accessibility 100 (home, product). I could not open the protected URL, so what the live page looks like is verified only through the local copy; please report any difference.

Observed while deploying (not caused by this work): a production deployment (`...ff1ahw3d3...`, target production) was created at 21:35 IST from commit `2794de5` pushed to `main` ("page transitions and keyboard/screen-reader fixes") by another actor. This branch has not been merged and `main` was not touched here; `main` has moved ahead of this branch, so the branches will need a merge or rebase before this redesign can ship.

## Preview 4: Market Stall, product page and review fixes (2026-11-29)
`https://vendora-marketplace-b95n7l8wg-notsaifuls-projects.vercel.app` (Preview, protected). Built from the commit after `b57367c` (message starts "feat: product page in Market Stall"). Same per-deployment settings. `vercel inspect`: target preview, Ready; anonymous request 302 (protection on); no bypass token created. Local audit of the same build: e2e 93/93, e2e:storefront 50/50, evals 208/208, lint and typecheck clean. Not opened by me (protected), so live appearance is unverified.

## Preview 5: portal consolidation and Reels (2026-11-29)
Branch `feat/postgres-store-and-growth-studio`, same demo-only per-deployment settings as earlier previews (no database, no real accounts). The demo shows the single Seller Portal shell, the footer entry (`/sell`), the Reels feed with the sample reels and the demo Reels Studio. **The database-backed Reels (migration 0018: upload, review, approval, publishing, likes, reports, analytics, moderation) cannot run in this preview** because it has no database; it is verified locally on real PostgreSQL and real Supabase Auth (`reels:test` 73/73, `e2e:reels` 57/57). Migration 0018 is local only, like 0010 to 0017; nothing was applied to the hosted Supabase project.

URL: `https://vendora-marketplace-7f5ibs8af-notsaifuls-projects.vercel.app` (Preview, protected). `vercel inspect`: target preview, Ready; anonymous request returns 302 (protection on); no bypass token created. Not opened by me, so its live appearance is unverified; the same build passed `preview:check` 55/55 and demo `e2e` 93/93 locally. Another actor has again pushed to `main` and Vercel deployed it to production (not from this branch, not by me); `main` has diverged from this branch and needs a merge or rebase before shipping.

## Preview 6: merged main, Reels feed unification and the Admin Control Centre (2026-11-30)
`https://vendora-marketplace-r8out1d9r-notsaifuls-projects.vercel.app` (Preview, protected; target preview, Ready; anonymous request 302; no bypass token). Same demo-only settings (no database, no real accounts), so **the real-database Admin Control Centre and database-backed Reels cannot run in this preview**; they are verified locally on real PostgreSQL and Supabase Auth (`admin:test` 53/53, `e2e:admin` 29/29, `reels:test` 73/73, `e2e:reels` 57/57). The preview shows the merged demo storefront (gift finder, delivery check, Shorts-style Reels), the single Seller Portal and the demo admin. Not opened by me (protected). Migrations 0018 and 0019 are local only.

## Preview 7: coupons and returns with partial refunds (2026-11-30)
`https://vendora-marketplace-2nodieamb-notsaifuls-projects.vercel.app` (Preview, protected; target preview, Ready; anonymous request returns 302; no bypass token). Same demo-only settings (no database, no real accounts), so **coupons, returns, refunds and the admin returns page cannot run in this preview**; they are verified locally on real PostgreSQL and Supabase Auth (`coupons:test` 40/40, `e2e:coupons` 19/19, `returns:test` 51/51, `e2e:returns` 19/19, full regression green). The preview shows the demo storefront, Seller Portal and demo admin only. Not opened by me (protected). Migrations 0018 to 0021 are local only; nothing was applied to any hosted database. The first deploy attempt failed with a transient `fetch failed` and was retried; the second succeeded.

## Preview 8: customer support and the AI Support Agent (2026-11-30)
`https://vendora-marketplace-4zhlstj2d-notsaifuls-projects.vercel.app` (Preview, protected; target preview, Ready; anonymous request returns 302; no bypass token). Same demo-only settings (no database, no real accounts), so **support tickets and the AI Support Agent cannot run in this preview**; they are verified locally on real PostgreSQL and Supabase Auth (`support:test` 53/53, `e2e:support` 21/21, full regression green). Not opened by me (protected). Migrations 0018 to 0022 are local only; nothing was applied to any hosted database.

## Preview 9: team, shop settings, customers and messaging (2026-11-30)
`https://vendora-marketplace-79nxu3hj6-notsaifuls-projects.vercel.app` (Preview, protected; target preview, Ready; anonymous request returns 302; no bypass token). Same demo-only settings (no database, no real accounts), so **team invitations, settings, the customer list and messaging cannot run in this preview**; they are verified locally on real PostgreSQL and Supabase Auth (`shopops:test` 61/61, `e2e:shopops` 38/38, full regression green). Not opened by me (protected). Migrations 0018 to 0023 are local only; nothing was applied to any hosted database.
