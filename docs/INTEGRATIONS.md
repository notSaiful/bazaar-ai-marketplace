# INTEGRATIONS (status 2026-11-29)

Statuses: Not configured · Credentials missing · Sandbox configured · Sandbox tested · Awaiting approval · Production configured · Production verified.

| Provider | Used for | Status | Notes / what is needed |
|---|---|---|---|
| Supabase `bazaar-ai` (ref `ogbfygbieaurbbwtxcxh`, ap-south-1) | Postgres, RLS, later Auth and Storage | **Configured**; schema applied; SQL tests pass. Auth and Storage **not wired** | Keys are in `.env.local` (ignored). Vercel env vars not verified today |
| Vercel (`vendora-marketplace`, https://vendora-marketplace-eight.vercel.app) | hosting | Project exists, deployment not re-checked today | Vault says env vars were empty on 2026-11-28; set `SUPABASE_*`, `DEMO_STATE_SECRET`, optional `ANTHROPIC_API_KEY` |
| Anthropic | assistant, listing, captions | Credentials missing; code falls back deterministically | `ANTHROPIC_API_KEY`, optional `AI_MODEL`; add a spending cap before enabling |
| Razorpay | payments, Route split | Sandbox **not** tested. Mock checkout default; real order and verify code present, never run | Needs test keys and webhook secret. Route linked accounts need provider approval. A Razorpay connector exists in this environment but is unauthenticated |
| Cashfree | alternative | Not started | Compare split-settlement support before choosing |
| Shiprocket | shipping | Not started | |
| Resend | email | Not started | |
| Creatomate / ElevenLabs | video, voice | Not started (an ElevenLabs connector exists, unauthenticated) | Growth Studio phase |
| Meta Marketing API, Instagram, YouTube, TikTok | ads, publishing | Not started | Needs app review and business verification; assisted-publishing fallback planned. No spend without explicit seller authorization |
| Sentry, PostHog, Langfuse, Inngest | observability, workflows | Not started | Add once a deployed environment exists |
| MCP / UCP agent endpoint (`/api/mcp`, `/.well-known/ucp`) | agent commerce | Implemented, covered by evals | UCP document not validated against the official schema |

Rule: a missing key must never break unrelated features, and no screen may imply a live connection that does not exist.
