-- 0006: ledger integrity (append-only, one posting per account per event), stock reservation only
-- from active vendors, FK indexes and cached auth.uid() in RLS policies (Supabase advisor findings).
-- Evidence: see docs/TESTING.md "RLS and ledger tests" (T9, T9b, advisor run 2026-11-29).

-- 1. Ledger: at most one posting per (event, account); rows can never be changed or removed.
alter table ledger_entries add constraint ledger_event_account_uniq unique (event_id, account);

create or replace function forbid_ledger_mutation() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'ledger_entries is append-only (% blocked); post a reversing event instead', tg_op
    using errcode = 'restrict_violation';
end $$;
create trigger ledger_no_update_delete before update or delete on ledger_entries
  for each row execute function forbid_ledger_mutation();
create trigger ledger_no_truncate before truncate on ledger_entries
  for each statement execute function forbid_ledger_mutation();

-- 2. Stock can only be reserved from live products of ACTIVE vendors (a suspended shop cannot sell).
create or replace function reserve_stock(p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare it jsonb;
begin
  for it in select * from jsonb_array_elements(p_items) order by (value->>'product_id') loop
    update products p set stock = p.stock - (it->>'qty')::int
      where p.id = (it->>'product_id')::uuid and p.stock >= (it->>'qty')::int and p.status = 'live'
        and exists (select 1 from vendors v where v.id = p.vendor_id and v.status = 'active');
    if not found then raise exception 'insufficient_stock:%', it->>'product_id'; end if;
  end loop;
end $$;

-- 3. Foreign-key indexes.
create index if not exists ledger_order_idx on ledger_entries (order_id);
create index if not exists ledger_vendor_idx on ledger_entries (vendor_id);
create index if not exists order_events_order_idx on order_events (order_id);
create index if not exists order_groups_buyer_idx on order_groups (buyer_id);
create index if not exists order_items_order_idx on order_items (order_id);
create index if not exists order_items_product_idx on order_items (product_id);
create index if not exists orders_group_idx on orders (group_id);
create index if not exists orders_vendor_idx on orders (vendor_id, status);
create index if not exists payments_group_idx on payments (group_id);
create index if not exists payouts_vendor_idx on payouts (vendor_id);
create index if not exists vendors_owner_idx on vendors (owner_id);

-- 4. RLS policies: evaluate auth.uid() once per statement, not once per row. Logic is unchanged.
drop policy profiles_self on profiles;
create policy profiles_self on profiles for select
  using (id = (select auth.uid()) or app_role() = 'admin');
drop policy profiles_self_update on profiles;
create policy profiles_self_update on profiles for update using (id = (select auth.uid()));

drop policy vendors_public on vendors;
create policy vendors_public on vendors for select
  using (status = 'active' or owner_id = (select auth.uid()) or app_role() = 'admin');
drop policy vendors_insert on vendors;
create policy vendors_insert on vendors for insert
  with check (owner_id = (select auth.uid()) and status = 'pending' and commission_bps = 1000);
-- The old owner-update policy sub-selected from vendors itself. After the rewrite above it raised
-- "infinite recursion detected in policy" in a dry-run, so protected columns are now guarded by a trigger
-- and the policy only checks ownership.
drop policy vendors_owner_update on vendors;
create policy vendors_owner_update on vendors for update using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create or replace function protect_vendor_columns() returns trigger
language plpgsql set search_path = public as $$
begin
  -- Only API roles are restricted; migrations and the service role (server code) pass through.
  if current_user in ('anon', 'authenticated') and app_role() <> 'admin' then
    if new.status is distinct from old.status or new.commission_bps is distinct from old.commission_bps
       or new.owner_id is distinct from old.owner_id or new.razorpay_account_id is distinct from old.razorpay_account_id then
      raise exception 'vendor status, commission, owner and payment account can only be changed by an admin'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;
create trigger vendors_protect_columns before update on vendors
  for each row execute function protect_vendor_columns();

drop policy groups_read on order_groups;
create policy groups_read on order_groups for select
  using (buyer_id = (select auth.uid()) or app_role() = 'admin');
drop policy orders_read on orders;
create policy orders_read on orders for select using (
  vendor_id in (select my_vendor_ids()) or app_role() = 'admin'
  or group_id in (select id from order_groups where buyer_id = (select auth.uid())));
