-- 0013: address book and buyer cancellation (LOCAL/DEV ONLY until the hosted environment is confirmed).

create table addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null default 'Home' check (length(label) between 1 and 30),
  name text not null check (length(trim(name)) between 2 and 80),
  phone text not null check (phone ~ '^[0-9+ -]{8,15}$'),
  line1 text not null check (length(trim(line1)) between 5 and 200),
  city text not null check (length(trim(city)) between 2 and 60),
  pincode text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index addresses_user_idx on addresses (user_id);
create unique index addresses_one_default on addresses (user_id) where is_default;
alter table addresses enable row level security;
create policy addresses_own on addresses for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on addresses from anon;

-- Refund accounting as one internal function, so a refund and a customer cancellation post exactly the same ledger entries.
-- (refund_order keeps its signature, guard and behaviour; its body now lives here.)
create or replace function refund_order_core(p_order uuid, p_final order_status, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ev text;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status not in ('placed','accepted','packed','shipped','delivered') then raise exception 'not_refundable'; end if;
  ev := 'evt_refund_' || o.id;
  insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
    (ev, 'refund', 'seller_payable:' || o.vendor_id, o.payout_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'platform_commission', o.commission_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'gateway_clearing', 0, o.gross_paise, o.id, o.vendor_id, 'refund');
  if o.status in ('placed','accepted','packed') then
    update products p set stock = p.stock + i.qty from order_items i where i.order_id = o.id and i.product_id = p.id;
  end if;
  update orders set status = p_final, refunded_paise = gross_paise where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, p_final, p_note);
end $$;
revoke execute on function refund_order_core(uuid, order_status, text) from public, anon, authenticated;

create or replace function refund_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' then
    raise exception 'admin_only';
  end if;
  perform refund_order_core(p_order, 'refunded', 'Refunded; commission and payout reversed');
end $$;
revoke execute on function refund_order(uuid) from public, anon, authenticated;

-- A customer may cancel their own order until the seller has packed it. Refund and restock are automatic and audited.
-- Someone else's order is indistinguishable from one that does not exist.
create or replace function buyer_cancel_order(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); st order_status; buyer uuid;
begin
  if uid is null then raise exception 'sign_in_required'; end if;
  select o.status, g.buyer_id into st, buyer from orders o join order_groups g on g.id = o.group_id where o.id = p_order for update of o;
  if st is null or buyer is distinct from uid then raise exception 'order_not_found'; end if;
  if st not in ('placed', 'accepted') then raise exception 'cannot_cancel:%', st; end if;
  perform refund_order_core(p_order, 'cancelled', 'Cancelled by the customer; refund issued');
  insert into audit_log (actor, action, target) values (uid, 'order_cancelled_by_buyer', p_order::text);
  return 'cancelled';
end $$;
revoke execute on function buyer_cancel_order(uuid) from public, anon;

-- Abandon an unpaid checkout: releases the reserved stock at once instead of waiting for the 10-minute window.
create or replace function buyer_cancel_checkout(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); buyer uuid; st group_status;
begin
  if uid is null then raise exception 'sign_in_required'; end if;
  select buyer_id, status into buyer, st from order_groups where id = p_group for update;
  if st is null or buyer is distinct from uid then raise exception 'order_not_found'; end if;
  if st <> 'pending_payment' then raise exception 'cannot_cancel:%', st; end if;
  perform release_group(p_group, 'failed');
end $$;
revoke execute on function buyer_cancel_checkout(uuid) from public, anon;
