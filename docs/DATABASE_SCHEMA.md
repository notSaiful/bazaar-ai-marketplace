# DATABASE SCHEMA (live project `bazaar-ai`, Supabase Postgres 17, migrations 0001–0006)

All tables have RLS enabled. Money is integer paise. Source: `supabase/migrations/*.sql`; verified against the live project on 2026-11-29 (13 tables, all empty).

| Table | Purpose | Client access |
|---|---|---|
| `profiles` | one row per auth user | self read/update; admin read |
| `vendors` | shops: status (pending/active/suspended), `commission_bps` (0–5000), Route account id | public reads active; owner reads/updates own; protected columns guarded by trigger; admin all |
| `products` | catalogue, stock (CHECK ≥ 0), generated `fts` tsvector, `embedding vector(1536)`; indexes: GIN fts, HNSW embedding, `(vendor_id,status)` | public reads live products of active vendors; vendor writes own (cannot publish while pending); admin all |
| `order_groups` | one per checkout, razorpay order id, 10-minute expiry | buyer reads own; admin |
| `orders` | one per seller per group; gross, commission, payout (CHECK gross−commission=payout), refunded | vendor reads own; buyer reads own group; admin. **No client writes** |
| `order_items` | lines with snapshotted commission rate | inherits `orders` visibility |
| `order_events` | status timeline | inherits `orders` visibility |
| `payments` | gateway payment id is the primary key (idempotency) | admin read |
| `ledger_entries` | double-entry rows; per-event balance enforced by deferred constraint trigger; **append-only; unique (event_id, account)** | vendor reads own; admin; no client writes |
| `payouts` | simulated Route transfers | vendor reads own; admin |
| `ai_runs` | feature, model, latency, input hash | admin read |
| `audit_log` | actor, action, target | admin read |
| `event_log` | shared demo-state log (service role only) | none (no policies) |

Views/functions: `ledger_reconciliation` (security invoker; must read 0), `reserve_stock`, `release_group`, `capture_payment` (idempotent), `advance_order` (validated transitions, vendor only), `refund_order` (admin only, reverses commission and payout), `search_products` (FTS + vector via reciprocal rank fusion), `append_events`/`reset_events`, `forbid_ledger_mutation`, `protect_vendor_columns`, helper `app_role()`, `my_vendor_ids()`.

Role model: admin = `app_metadata.role = 'admin'` in the JWT (users cannot edit app_metadata); `customer` default; seller = owns a `vendors` row.

## Gaps against the master brief
Not in SQL yet: categories, brands, variants/attributes tables, inventory movements and reservations table, carts, refunds (partial), shipments and events, returns, cancellations, reviews, wishlists, coupons and redemptions, notifications, support, disputes, moderation actions, idempotency keys, webhook events, commission rules, seller verification documents, Growth Studio and AI conversation tables. Add them only with the feature that needs them, each with RLS and a test.

## Migrations 0007 and 0008
- 0007 adds `vendor_private`, `order_settlements`, `order_item_settlements` (vendor/admin read, no client writes) with sync triggers, and column-level SELECT grants on `vendors` (id, name, slug, tagline, city, status, created_at), `orders` (id, group_id, vendor_id, status, gross_paise, refunded_paise, created_at) and `order_items` (id, order_id, product_id, title, qty, unit_price_paise, line_total_paise). The base tables still hold the sensitive columns for server code and SECURITY DEFINER functions; a later cleanup can drop the duplicates.
- 0008 fixes the `refund_order` guard.
