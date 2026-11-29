-- Hardening from the Supabase security advisor.
-- Money/stock functions are server-only (service role): no one can call them with the public anon key.
revoke execute on function reserve_stock(jsonb) from public, anon, authenticated;
revoke execute on function release_group(uuid, group_status) from public, anon, authenticated;
revoke execute on function capture_payment(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function refund_order(uuid) from public, anon, authenticated;
-- Vendors advance their own orders while signed in; never anonymously.
revoke execute on function advance_order(uuid, order_status) from public, anon;

-- Pin search_path so functions cannot be hijacked by objects in other schemas.
alter function assert_event_balanced() set search_path = public;
alter function app_role() set search_path = public;
alter function my_vendor_ids() set search_path = public;
alter function reserve_stock(jsonb) set search_path = public;
alter function release_group(uuid, group_status) set search_path = public;
alter function capture_payment(uuid, text, jsonb) set search_path = public;
alter function advance_order(uuid, order_status) set search_path = public;
alter function refund_order(uuid) set search_path = public;
alter function search_products(text, vector, int) set search_path = public;

-- The reconciliation view follows the caller's RLS instead of its owner's.
alter view ledger_reconciliation set (security_invoker = true);
