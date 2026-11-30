# Engineering contracts for the completion workstreams

Status: binding for new and changed code in the parallel completion missions. Existing public routes keep their response shape unless a versioned migration is deliberately reviewed. Shared TypeScript provider contracts live in `src/modules/platform/contracts.ts`.

## Ownership and integration

- The integration coordinator owns the feature branch, shared contracts, migration ordering, `package.json` and lockfile, root navigation/dictionaries, integration conflict resolution, preview deployment and final reports.
- A mission changes only its assigned directories and its assigned new migration. It does not rewrite an earlier migration, edit another mission's files, install dependencies, push, deploy, or merge into `main` or the feature branch.
- New business rules belong in server-side modules under `src/modules/<domain>`, not duplicated in React pages or route handlers. Route handlers and server actions authenticate, validate transport input, invoke the service, and map its result.
- Migration identifiers: AI `0024`; integrations `0025`; admin `0026`; customer `0027`; seller `0028`; Growth/Reels `0029`. Later repair migrations receive a new identifier from the coordinator. Migrations must be additive and independently testable against the base schema; cross-mission runtime dependencies go through the coordinator.
- Every mission commits its own reviewed changes. Typecheck, lint and the relevant real-PostgreSQL and browser suites are required before review. Existing assertions may not be weakened to obtain a pass.

## Identity, authorization and data access

- Real mode uses Supabase Auth claims from `getClaims()`. Administrator authorization comes only from `app_metadata.role === "admin"`; seller authorization comes from `shop_members` and shop status. `user_metadata`, cookies supplied by a browser, and an agent-selected shop id are not authority.
- User-facing database work runs through `withUser()` with transaction-local claims and the `authenticated` or `anon` role. Service-role access is confined to server-owned workflows that cannot run as a user, and is never exposed to the browser or a model.
- Cross-tenant reads return the same not-found result as missing records where that convention already exists. Every new seller tool, route and function is tested with Seller A, Seller B, staff, manager, customer, administrator and signed-out cases as applicable.
- Sensitive actions use existing audited business functions and transactions. AI may propose but never directly execute refunds, payouts, suspensions, publishing, spending, or other consequential writes. Approval is explicit, entitlement-checked, atomic and audited.
- Ledger entries and historical commission snapshots are immutable. Internal settlement or refund records never imply that an external provider moved money.

## Data representation

- Money is a signed integer number of paise in TypeScript and PostgreSQL; never floating-point rupees. Currency is currently `INR`. Display formatting happens only at the UI boundary.
- Timestamps are ISO 8601 strings at API boundaries and `timestamptz` in PostgreSQL. Ids are UUIDs unless an existing provider id is explicitly a string.
- Persisted status changes use the existing state machines. New states require a checked transition function, audit event and tests for invalid and concurrent transitions.
- New list APIs return `{ items, nextCursor }`; `nextCursor` is null at the end and limits are bounded server-side. Existing page-number APIs remain compatible.
- New structured errors use `{ code, message, retryable, details? }` internally (`AppError`). Routes may preserve the established `{ error: string }` external body, but provider and validation failures must remain distinguishable in server logs and tests. Never expose credentials, SQL, stack traces or private records to clients.

## AI execution

- Provider adapters declare their actual capabilities; structured JSON, streaming text and tool calling are separate capabilities and separate tests. Do not emulate a successful tool call in prompt text and call it provider-native tool calling.
- Every tool has a Zod input schema, a typed output schema, an agent allowlist, a timeout and database/server authorization. There is no arbitrary SQL, arbitrary URL fetch or unrestricted write tool.
- Model-driven orchestration is bounded to at most 6 model steps and 12 tool calls per run, with a total deadline, retry limits and an auditable stop reason. Invalid tool arguments, unknown tools, unauthorized calls, malformed model output and provider failures produce structured errors rather than fabricated answers.
- Deterministic business calculations remain in code. Model output is grounded in tool results and carries evidence references (product, order, run or record ids as appropriate). Seller and executive figures must come from authorized records.
- Streaming uses the typed `AgentStreamEvent` contract. Complete and streaming execution share the same runner, authorization, limits and run logging; streaming is not a second unsecured execution path.
- Mock mode is labelled and never presented as a live model. Missing runtime AI credentials or an unavailable provider produces an honest error or an explicitly labelled deterministic response according to the feature's existing contract.

## External providers and webhooks

- Adapters implement the shared interfaces in `src/modules/platform/contracts.ts`. A provider can be `disabled`, `mock`, `sandbox` or `live`; configuration, reachability, sandbox verification and live verification are reported separately.
- Razorpay Route, Cashfree Easy Split, Shiprocket, Supabase Storage, email/SMS/WhatsApp and social publishing are used only within the capabilities actually available to the configured account. A generic payment gateway is not evidence of marketplace split settlement.
- Webhook handling verifies the raw-body signature before parsing or acting, binds provider event/object ids and amount/order metadata to local records, stores a unique event id, and is idempotent under retries and out-of-order delivery. Replayed successful events do not repeat ledger, stock, notification or refund effects.
- Provider writes use a stable idempotency key derived from the local business operation. Timeouts and retryable failures are distinguished from permanent refusal. Reconciliation reads provider state where supported; an internal `confirmed` status requires provider evidence or an explicitly labelled administrator attestation.
- No secret values appear in source, tests, fixtures, logs, screenshots or documentation. `.env.example` contains names and safe examples only. No paid or live call is made without existing authorization and configuration.

## Media, notifications and Growth

- Growing media uses the `ObjectStore` boundary with ownership validation, content-signature validation, size limits, safe access responses and processing states. Existing PostgreSQL/demo media remains functional as an adapter or fallback; Reels does not create a second creative-library store.
- Notifications have per-channel provider status. In-app persistence does not prove email, SMS or WhatsApp delivery. Sending is idempotent and provider outcomes are recorded without recipient secrets in logs.
- Growth metrics distinguish measured first-party events, seller-reported values and unavailable platform metrics. Publishing and advertising spend require seller authorization and a real provider result; manual completion is labelled as such.
- Reels attribution connects the reel/product click, visitor/campaign identifiers and actual paid order without counting unpaid, duplicate or refunded payment as gross paid conversion.

## Verification levels

Reports must name the exact level achieved: implemented, unit tested, tested on local PostgreSQL with real claims, browser tested locally, tested on a staging Preview, sandbox provider verified, or live provider verified. A green deterministic suite is not evidence of live provider behavior, and a demo Preview is not evidence of database-backed staging behavior.
