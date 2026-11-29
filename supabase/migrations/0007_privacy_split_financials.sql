-- 0007: seller financials and private seller data are no longer readable by buyers or anonymous users.
-- RLS filters rows, not columns, so a buyer allowed to see an order row also saw commission_paise / payout_paise,
-- and anyone could read bank_last4, gstin and commission_bps of every active vendor. Fix (additive, nothing dropped):
--   1. new tables hold the sensitive figures with vendor/admin-only RLS, kept in sync by SECURITY DEFINER triggers;
--   2. column-level SELECT grants hide the sensitive columns on the base tables from the API roles (anon/authenticated).
-- The service role, the SECURITY DEFINER commerce functions and migrations are unaffected.
-- API clients must now list columns explicitly (SELECT * on these three tables is denied for anon/authenticated).

create table vendor_private (
  vendor_id uuid primary key references vendors on delete cascade,
  commission_bps int not null,
  bank_last4 text, gstin text, razorpay_account_id text,
  updated_at timestamptz not null default now()
);
create table order_settlements (
  order_id uuid primary key references orders on delete cascade,
  vendor_id uuid not null references vendors,
  commission_paise bigint not null, payout_paise bigint not null,
  settled boolean not null default false
);
create index order_settlements_vendor_idx on order_settlements (vendor_id);
create table order_item_settlements (
  order_item_id uuid primary key references order_items on delete cascade,
  order_id uuid not null references orders on delete cascade,
  vendor_id uuid not null references vendors,
  commission_bps int not null, commission_paise bigint not null
);
create index order_item_settlements_order_idx on order_item_settlements (order_id);
create index order_item_settlements_vendor_idx on order_item_settlements (vendor_id);

alter table vendor_private enable row level security;
alter table order_settlements enable row level security;
alter table order_item_settlements enable row level security;
create policy vendor_private_read on vendor_private for select
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
create policy order_settlements_read on order_settlements for select
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
create policy order_item_settlements_read on order_item_settlements for select
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
revoke all on vendor_private, order_settlements, order_item_settlements from anon, authenticated;
grant select on vendor_private, order_settlements, order_item_settlements to authenticated;

-- Keep the private tables in sync with the base tables (server code and commerce functions keep writing the base tables).
create or replace function sync_vendor_private() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into vendor_private (vendor_id, commission_bps, bank_last4, gstin, razorpay_account_id)
    values (new.id, new.commission_bps, new.bank_last4, new.gstin, new.razorpay_account_id)
  on conflict (vendor_id) do update set commission_bps = excluded.commission_bps, bank_last4 = excluded.bank_last4,
    gstin = excluded.gstin, razorpay_account_id = excluded.razorpay_account_id, updated_at = now();
  return null;
end $$;
create trigger vendors_sync_private after insert or update on vendors
  for each row execute function sync_vendor_private();

create or replace function sync_order_settlement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into order_settlements (order_id, vendor_id, commission_paise, payout_paise, settled)
    values (new.id, new.vendor_id, new.commission_paise, new.payout_paise, new.settled)
  on conflict (order_id) do update set commission_paise = excluded.commission_paise,
    payout_paise = excluded.payout_paise, settled = excluded.settled;
  return null;
end $$;
create trigger orders_sync_settlement after insert or update on orders
  for each row execute function sync_order_settlement();

create or replace function sync_order_item_settlement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into order_item_settlements (order_item_id, order_id, vendor_id, commission_bps, commission_paise)
    select new.id, new.order_id, o.vendor_id, new.commission_bps, new.commission_paise from orders o where o.id = new.order_id
  on conflict (order_item_id) do update set commission_bps = excluded.commission_bps, commission_paise = excluded.commission_paise;
  return null;
end $$;
create trigger order_items_sync_settlement after insert or update on order_items
  for each row execute function sync_order_item_settlement();
revoke execute on function sync_vendor_private(), sync_order_settlement(), sync_order_item_settlement() from public, anon, authenticated;

-- Backfill (no-op on an empty database).
insert into vendor_private (vendor_id, commission_bps, bank_last4, gstin, razorpay_account_id)
  select id, commission_bps, bank_last4, gstin, razorpay_account_id from vendors on conflict do nothing;
insert into order_settlements (order_id, vendor_id, commission_paise, payout_paise, settled)
  select id, vendor_id, commission_paise, payout_paise, settled from orders on conflict do nothing;
insert into order_item_settlements (order_item_id, order_id, vendor_id, commission_bps, commission_paise)
  select i.id, i.order_id, o.vendor_id, i.commission_bps, i.commission_paise from order_items i join orders o on o.id = i.order_id on conflict do nothing;

-- Column-level privileges on the base tables: API roles can read only the non-sensitive columns.
revoke select on vendors from anon, authenticated;
grant select (id, name, slug, tagline, city, status, created_at) on vendors to anon, authenticated;
revoke select on orders from anon, authenticated;
grant select (id, group_id, vendor_id, status, gross_paise, refunded_paise, created_at) on orders to anon, authenticated;
revoke select on order_items from anon, authenticated;
grant select (id, order_id, product_id, title, qty, unit_price_paise, line_total_paise) on order_items to anon, authenticated;
