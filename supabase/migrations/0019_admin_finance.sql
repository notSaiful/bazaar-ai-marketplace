-- 0019: Admin Control Centre on PostgreSQL: commission rules with effective dates, settlements and payouts with approval, admin read models,
-- reconciliation. Local only until the hosted project is confirmed.
--
-- Principles: history is never rewritten. A commission rule change only affects orders placed after its effective date, because every order item
-- snapshots its rate at purchase (order_items.commission_bps). A settlement is a request until an administrator confirms that a transfer was made;
-- only that confirmation posts ledger entries. Creating a settlement record never claims money moved.

-- ---------------------------------------------------------------- commission rules (append-only)
create table commission_rules (
  id bigint generated always as identity primary key,
  scope text not null check (scope in ('platform', 'category', 'vendor', 'vendor_category')),
  vendor_id uuid references vendors on delete cascade,
  category text,
  bps int not null check (bps between 0 and 3000),
  effective_from timestamptz not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  check ((scope in ('vendor', 'vendor_category')) = (vendor_id is not null)),
  check ((scope in ('category', 'vendor_category')) = (category is not null))
);
create index commission_rules_lookup on commission_rules (scope, vendor_id, category, effective_from desc);
create or replace function commission_rules_append_only() returns trigger language plpgsql as $$
begin raise exception 'commission_rules is append-only: add a new rule with a later effective date'; end $$;
create trigger commission_rules_immutable before update or delete on commission_rules for each row execute function commission_rules_append_only();

-- Most specific rule that is in force at p_at wins; ties go to the latest effective date.
create or replace function commission_bps_for(p_vendor uuid, p_category text, p_at timestamptz default now()) returns int
language sql stable security definer set search_path = public as $$
  select bps from commission_rules r
   where r.effective_from <= p_at
     and ((r.scope = 'vendor_category' and r.vendor_id = p_vendor and r.category = p_category)
       or (r.scope = 'vendor' and r.vendor_id = p_vendor)
       or (r.scope = 'category' and r.category = p_category)
       or r.scope = 'platform')
   order by case r.scope when 'vendor_category' then 4 when 'vendor' then 3 when 'category' then 2 else 1 end desc, r.effective_from desc, r.id desc
   limit 1
$$;
revoke execute on function commission_bps_for(uuid, text, timestamptz) from public, anon;
grant execute on function commission_bps_for(uuid, text, timestamptz) to authenticated;

insert into commission_rules (scope, bps, effective_from, note) values ('platform', 1000, '2000-01-01', 'Platform default');
-- Vendors that already carry their own rate keep it, as a vendor rule.
insert into commission_rules (scope, vendor_id, bps, effective_from, note)
  select 'vendor', id, commission_bps, '2000-01-01', 'Carried over from the shop record' from vendors where commission_bps <> 1000;
-- The legacy vendors.commission_bps column stays in step: a new or changed value becomes a vendor rule from now on.
create or replace function vendors_commission_to_rule() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.commission_bps = (select bps from commission_rules where scope = 'platform' order by effective_from desc, id desc limit 1) then return null; end if;
  if tg_op = 'UPDATE' and new.commission_bps is not distinct from old.commission_bps then return null; end if;
  insert into commission_rules (scope, vendor_id, bps, effective_from, note) values ('vendor', new.id, new.commission_bps, now(), 'Shop commission set');
  return null;
end $$;
create trigger vendors_commission_rule after insert or update of commission_bps on vendors for each row execute function vendors_commission_to_rule();

alter table commission_rules enable row level security;
create policy commission_rules_admin on commission_rules for select using (app_role() = 'admin');
revoke all on commission_rules from anon, authenticated;
grant select on commission_rules to authenticated;

create or replace function admin_set_commission_rule(p_scope text, p_vendor uuid, p_category text, p_bps int, p_effective_from timestamptz default now(), p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint; v_from timestamptz := coalesce(p_effective_from, now());
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if p_scope not in ('platform', 'category', 'vendor', 'vendor_category') then raise exception 'bad_scope'; end if;
  if p_bps is null or p_bps < 0 or p_bps > 3000 then raise exception 'bad_rate'; end if;
  if v_from < now() - interval '1 minute' then raise exception 'effective_date_in_past'; end if;
  if p_scope in ('vendor', 'vendor_category') and not exists (select 1 from vendors where id = p_vendor) then raise exception 'shop_not_found'; end if;
  if p_scope in ('category', 'vendor_category') and not exists (select 1 from categories where slug = p_category) then raise exception 'bad_category'; end if;
  insert into commission_rules (scope, vendor_id, category, bps, effective_from, note, created_by)
    values (p_scope, case when p_scope in ('vendor', 'vendor_category') then p_vendor end, case when p_scope in ('category', 'vendor_category') then p_category end, p_bps, v_from, nullif(trim(coalesce(p_note, '')), ''), auth.uid())
    returning id into rid;
  insert into audit_log (actor, action, target) values (auth.uid(), 'commission_rule:' || p_scope || ':' || p_bps || 'bps', rid::text);
  return rid;
end $$;
revoke execute on function admin_set_commission_rule(text, uuid, text, int, timestamptz, text) from public, anon;
grant execute on function admin_set_commission_rule(text, uuid, text, int, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------- settlements
create table finance_settings (
  singleton boolean primary key default true check (singleton),
  hold_days int not null default 7 check (hold_days between 0 and 60),       -- days after delivery before an order is eligible (return window)
  payout_four_eyes boolean not null default true                              -- the approver must be a different administrator than the requester
);
insert into finance_settings default values;
alter table finance_settings enable row level security;
create policy finance_settings_admin on finance_settings for select using (app_role() = 'admin');
revoke all on finance_settings from anon, authenticated;
grant select on finance_settings to authenticated;

create type settlement_status as enum ('pending_approval', 'approved', 'paid', 'failed');
create table settlements (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  amount_paise bigint not null check (amount_paise > 0),
  order_count int not null check (order_count > 0),
  status settlement_status not null default 'pending_approval',
  requested_by uuid not null, approved_by uuid, confirmed_by uuid,
  mode text,                       -- how the money moved, recorded at confirmation: manual_bank_transfer | simulated_test
  provider_ref text,               -- the bank or provider reference supplied by the administrator who confirmed the transfer
  failure_reason text,
  created_at timestamptz not null default now(), approved_at timestamptz, paid_at timestamptz, failed_at timestamptz
);
create index settlements_vendor_idx on settlements (vendor_id, created_at desc);
create table settlement_orders (
  settlement_id uuid not null references settlements on delete cascade,
  order_id uuid not null references orders,
  payout_paise bigint not null,
  primary key (settlement_id, order_id)
);
create index settlement_orders_order_idx on settlement_orders (order_id);
alter table settlements enable row level security;
alter table settlement_orders enable row level security;
create policy settlements_read on settlements for select using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
create policy settlement_orders_read on settlement_orders for select using (exists (select 1 from settlements s where s.id = settlement_id and (s.vendor_id in (select my_vendor_ids()) or app_role() = 'admin')));
revoke all on settlements, settlement_orders from anon, authenticated;
grant select on settlements, settlement_orders to authenticated;

create or replace function order_delivered_at(p_order uuid) returns timestamptz language sql stable as $$
  select max(at) from order_events where order_id = p_order and status = 'delivered'
$$;

-- Orders a shop could be paid for now: delivered, past the hold, not settled, not in an open settlement.
create or replace function settlement_eligible(p_vendor uuid) returns table (order_id uuid, payout_paise bigint, delivered_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, s.payout_paise, order_delivered_at(o.id)
    from orders o join order_settlements s on s.order_id = o.id
   where o.vendor_id = p_vendor and o.status = 'delivered' and not o.settled
     and order_delivered_at(o.id) + make_interval(days => (select hold_days from finance_settings)) <= now()
     and not exists (select 1 from settlement_orders so join settlements st on st.id = so.settlement_id where so.order_id = o.id and st.status in ('pending_approval', 'approved'))
$$;
revoke execute on function settlement_eligible(uuid) from public, anon, authenticated;

create or replace function admin_create_settlement(p_vendor uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid := gen_random_uuid(); amt bigint; n int;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  perform pg_advisory_xact_lock(hashtext('settlement:' || p_vendor::text));
  if not exists (select 1 from vendors where id = p_vendor) then raise exception 'shop_not_found'; end if;
  select coalesce(sum(payout_paise), 0), count(*) into amt, n from settlement_eligible(p_vendor);
  if n = 0 then raise exception 'nothing_eligible'; end if;
  insert into settlements (id, vendor_id, amount_paise, order_count, requested_by) values (sid, p_vendor, amt, n, auth.uid());
  insert into settlement_orders (settlement_id, order_id, payout_paise) select sid, order_id, payout_paise from settlement_eligible(p_vendor);
  insert into audit_log (actor, action, target) values (auth.uid(), 'settlement_requested:' || amt, sid::text);
  return sid;
end $$;

create or replace function admin_approve_settlement(p_settlement uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st settlements; four boolean;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into st from settlements where id = p_settlement for update;
  if not found then raise exception 'settlement_not_found'; end if;
  if st.status <> 'pending_approval' then raise exception 'wrong_state'; end if;
  select payout_four_eyes into four from finance_settings;
  if four and st.requested_by = auth.uid() then raise exception 'second_approver_required'; end if;
  update settlements set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_settlement;
  insert into audit_log (actor, action, target) values (auth.uid(), 'settlement_approved:' || st.amount_paise, p_settlement::text);
end $$;

-- The administrator confirms that the money was sent (a bank reference is required). Only now do ledger entries exist and orders become settled.
create or replace function admin_confirm_settlement_paid(p_settlement uuid, p_mode text, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare st settlements; so record; ref text := nullif(trim(coalesce(p_ref, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if p_mode not in ('manual_bank_transfer', 'simulated_test') then raise exception 'bad_mode'; end if;
  if ref is null then raise exception 'reference_required'; end if;
  select * into st from settlements where id = p_settlement for update;
  if not found then raise exception 'settlement_not_found'; end if;
  if st.status <> 'approved' then raise exception 'wrong_state'; end if;
  for so in select s.order_id, s.payout_paise from settlement_orders s where s.settlement_id = p_settlement order by s.order_id loop
    if exists (select 1 from orders where id = so.order_id and (settled or status <> 'delivered')) then raise exception 'order_no_longer_eligible:%', so.order_id; end if;
    insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
      ('evt_settle_' || so.order_id, 'payout', 'seller_payable:' || st.vendor_id, so.payout_paise, 0, so.order_id, st.vendor_id, 'settlement ' || p_settlement || ' ' || ref),
      ('evt_settle_' || so.order_id, 'payout', 'bank_settlement', 0, so.payout_paise, so.order_id, st.vendor_id, 'settlement ' || p_settlement || ' ' || ref);
    update orders set settled = true where id = so.order_id;
  end loop;
  insert into payouts (vendor_id, amount_paise, mode) values (st.vendor_id, st.amount_paise, p_mode);
  update settlements set status = 'paid', confirmed_by = auth.uid(), mode = p_mode, provider_ref = ref, paid_at = now() where id = p_settlement;
  insert into audit_log (actor, action, target) values (auth.uid(), 'settlement_paid:' || p_mode || ':' || st.amount_paise, p_settlement::text);
end $$;

create or replace function admin_fail_settlement(p_settlement uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare st settlements; why text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if why is null then raise exception 'reason_required'; end if;
  select * into st from settlements where id = p_settlement for update;
  if not found then raise exception 'settlement_not_found'; end if;
  if st.status not in ('pending_approval', 'approved') then raise exception 'wrong_state'; end if;
  update settlements set status = 'failed', failure_reason = why, failed_at = now() where id = p_settlement;   -- orders become eligible again; no ledger entries were ever made
  insert into audit_log (actor, action, target) values (auth.uid(), 'settlement_failed:' || why, p_settlement::text);
end $$;

create or replace function admin_set_finance_settings(p_hold_days int, p_four_eyes boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if p_hold_days < 0 or p_hold_days > 60 then raise exception 'bad_hold_days'; end if;
  update finance_settings set hold_days = p_hold_days, payout_four_eyes = p_four_eyes;
  insert into audit_log (actor, action, target) values (auth.uid(), 'finance_settings:hold=' || p_hold_days || ',four_eyes=' || p_four_eyes, 'finance_settings');
end $$;

revoke execute on function admin_create_settlement(uuid), admin_approve_settlement(uuid), admin_confirm_settlement_paid(uuid, text, text), admin_fail_settlement(uuid, text), admin_set_finance_settings(int, boolean) from public, anon;
grant execute on function admin_create_settlement(uuid), admin_approve_settlement(uuid), admin_confirm_settlement_paid(uuid, text, text), admin_fail_settlement(uuid, text), admin_set_finance_settings(int, boolean) to authenticated;

-- ---------------------------------------------------------------- checkout resolves the commission rule in force at purchase time and snapshots it on each order item
create or replace function create_checkout(p_buyer jsonb, p_lines jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g uuid := gen_random_uuid();
  prior jsonb; lines jsonb; reqs jsonb; total bigint; vid uuid; o_id uuid; res jsonb;
begin
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtext('checkout:' || p_idempotency_key));
    select response into prior from idempotency_keys where scope = 'checkout' and key = p_idempotency_key;
    if prior is not null then return prior || jsonb_build_object('replayed', true); end if;
  end if;
  if coalesce(trim(p_buyer->>'name'), '') = '' or coalesce(trim(p_buyer->>'address'), '') = '' then
    raise exception 'name_and_address_required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'variant_id', variant_id, 'qty', qty)), '[]'::jsonb) into reqs from (
    select (e->>'product_id')::uuid as product_id, nullif(e->>'variant_id', '')::uuid as variant_id, sum(greatest(1, coalesce((e->>'qty')::int, 1)))::int as qty
      from jsonb_array_elements(p_lines) e group by 1, 2) r;
  -- Lock order: products by id, then variants by id (same as every stock function), so concurrent buyers cannot deadlock.
  perform 1 from products where id in (select (r->>'product_id')::uuid from jsonb_array_elements(reqs) r) order by id for update;
  perform 1 from product_variants where id in (select (r->>'variant_id')::uuid from jsonb_array_elements(reqs) r where r->>'variant_id' is not null) order by id for update;

  select coalesce(jsonb_agg(jsonb_build_object('product_id', id, 'variant_id', variant_id, 'sku', sku, 'label', label, 'vendor_id', vendor_id,
           'title', title || coalesce(' (' || nullif(label, '') || ')', ''), 'unit', price, 'qty', least(want, stock), 'bps', commission_bps) order by vendor_id, id, variant_id nulls first), '[]'::jsonb)
    into lines from (
    select p.id, pv.id as variant_id, coalesce(pv.sku, p.sku) as sku, pv.label, p.vendor_id, p.title,
           case when pv.id is null then p.price_paise else pv.price_paise end as price,
           case when pv.id is null then p.stock else pv.stock end as stock, commission_bps_for(v.id, p.category, now()) as commission_bps, (r->>'qty')::int as want
      from jsonb_array_elements(reqs) r
      join products p on p.id = (r->>'product_id')::uuid
      join vendors v on v.id = p.vendor_id
      left join product_variants pv on pv.id = nullif(r->>'variant_id', '')::uuid and pv.product_id = p.id and pv.status = 'active'
     where p.status = 'live' and v.status = 'active'
       and ((p.has_variants and pv.id is not null) or (not p.has_variants and r->>'variant_id' is null))
       and (case when pv.id is null then p.stock else pv.stock end) > 0) q;
  if jsonb_array_length(lines) = 0 then raise exception 'cart_empty'; end if;

  select sum((x->>'unit')::bigint * (x->>'qty')::int) into total from jsonb_array_elements(lines) x;
  insert into order_groups (id, buyer_id, customer_name, phone, address, city, pincode, total_paise, source, expires_at)
    values (g, nullif(p_buyer->>'buyer_id', '')::uuid, trim(p_buyer->>'name'), p_buyer->>'phone', trim(p_buyer->>'address'),
            p_buyer->>'city', p_buyer->>'pincode', total, coalesce(p_buyer->>'source', 'web'), now() + interval '10 minutes');

  for vid in select distinct (x->>'vendor_id')::uuid from jsonb_array_elements(lines) x order by 1 loop
    o_id := gen_random_uuid();
    insert into orders (id, group_id, vendor_id, gross_paise, commission_paise, payout_paise)
      select o_id, g, vid, sum(lt), sum(cm), sum(lt) - sum(cm)
      from (select (x->>'unit')::bigint * (x->>'qty')::int as lt,
                   ((x->>'unit')::bigint * (x->>'qty')::int * (x->>'bps')::int + 5000) / 10000 as cm
            from jsonb_array_elements(lines) x where (x->>'vendor_id')::uuid = vid) q;
    insert into order_items (order_id, product_id, variant_id, sku, variant_label, title, qty, unit_price_paise, line_total_paise, commission_bps, commission_paise)
      select o_id, (x->>'product_id')::uuid, nullif(x->>'variant_id', '')::uuid, x->>'sku', x->>'label', x->>'title', (x->>'qty')::int, (x->>'unit')::bigint,
             (x->>'unit')::bigint * (x->>'qty')::int, (x->>'bps')::int,
             ((x->>'unit')::bigint * (x->>'qty')::int * (x->>'bps')::int + 5000) / 10000
      from jsonb_array_elements(lines) x where (x->>'vendor_id')::uuid = vid;
    insert into order_events (order_id, status, note) values (o_id, 'pending_payment', 'Awaiting payment');
    perform set_config('app.stock_reason', 'sale_reserved', true); perform set_config('app.stock_order', o_id::text, true);
    update products p set stock = p.stock - (x->>'qty')::int from jsonb_array_elements(lines) x
      where p.id = (x->>'product_id')::uuid and x->>'variant_id' is null and (x->>'vendor_id')::uuid = vid;
    update product_variants pv set stock = pv.stock - (x->>'qty')::int from jsonb_array_elements(lines) x
      where pv.id = nullif(x->>'variant_id', '')::uuid and (x->>'vendor_id')::uuid = vid;
    perform set_config('app.stock_reason', '', true); perform set_config('app.stock_order', '', true);
  end loop;

  select jsonb_build_object('group_id', g, 'total', total, 'orders', (
    select jsonb_agg(jsonb_build_object('id', o.id, 'vendor_id', o.vendor_id, 'gross', o.gross_paise,
             'commission', o.commission_paise, 'payout', o.payout_paise) order by o.vendor_id)
    from orders o where o.group_id = g)) into res;
  if p_idempotency_key is not null then
    insert into idempotency_keys (scope, key, response) values ('checkout', p_idempotency_key, res);
  end if;
  return res;
end $$;

-- ---------------------------------------------------------------- admin read models (administrators only; money comes from the settlement and ledger tables)
create or replace function order_flags(o orders) returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when o.status = 'placed' and o.created_at < now() - interval '24 hours' then 'unaccepted_24h' end,
    case when o.status in ('accepted', 'packed') and coalesce((select max(at) from order_events e where e.order_id = o.id), o.created_at) < now() - interval '72 hours' then 'stalled_72h' end,
    case when o.status not in ('delivered', 'cancelled', 'refunded') and exists (select 1 from shipments s where s.order_id = o.id and s.status in ('failed_attempt', 'returning')) then 'shipping_issue' end,
    case when o.status = 'shipped' and coalesce((select max(at) from order_events e where e.order_id = o.id and e.status = 'shipped'), o.created_at) < now() - interval '10 days' then 'late_delivery' end
  ], null)
$$;
revoke execute on function order_flags(orders) from public, anon, authenticated;

create or replace function admin_orders_page(p_q text default null, p_status text default null, p_vendor uuid default null, p_exception text default null, p_sort text default 'new', p_page int default 1, p_size int default 25) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(trim(coalesce(p_q, '')), ''); lim int := least(greatest(coalesce(p_size, 25), 1), 100); off int := (greatest(coalesce(p_page, 1), 1) - 1) * lim; res jsonb;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  with b as (
    select o.id, o.group_id, o.created_at, o.status::text as status, o.settled, v.id as vendor_id, v.name as vendor, g.customer_name, g.city, g.status::text as pay_status,
           o.gross_paise::float8 as gross, coalesce(os.commission_paise, 0)::float8 as commission, coalesce(os.payout_paise, 0)::float8 as payout, o.refunded_paise::float8 as refunded,
           (select string_agg(i.qty || ' × ' || i.title, ', ' order by i.title) from order_items i where i.order_id = o.id) as items,
           (select jsonb_build_object('carrier', s.carrier, 'tracking', s.tracking_number, 'status', s.status) from shipments s where s.order_id = o.id order by s.id desc limit 1) as shipment,
           order_flags(o) as flags
      from orders o join order_groups g on g.id = o.group_id join vendors v on v.id = o.vendor_id left join order_settlements os on os.order_id = o.id
     where (p_status is null and o.status <> 'pending_payment') or o.status::text = p_status
  ), f as (
    select * from b
     where (p_vendor is null or vendor_id = p_vendor)
       and (p_exception is null or p_exception = any(flags) or (p_exception = 'any' and cardinality(flags) > 0))
       and (q is null or id::text like lower(q) || '%' or group_id::text like lower(q) || '%' or customer_name ilike '%' || q || '%' or vendor ilike '%' || q || '%' or items ilike '%' || q || '%'
            or exists (select 1 from shipments s where s.order_id = b.id and s.tracking_number ilike q || '%'))
  )
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
      select * from f order by case when p_sort = 'old' then created_at end asc, case when p_sort = 'value' then gross end desc, case when p_sort not in ('old', 'value') or p_sort is null then created_at end desc limit lim offset off) x), '[]'::jsonb))
    into res;
  return res;
end $$;

create or replace function admin_order_detail(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orders; res jsonb;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into o from orders where id = p_order;
  if not found then raise exception 'order_not_found'; end if;
  select jsonb_build_object(
    'order', (select to_jsonb(x) from (select o.id, o.status::text as status, o.created_at, o.settled, o.gross_paise::float8 as gross, o.refunded_paise::float8 as refunded, os.commission_paise::float8 as commission, os.payout_paise::float8 as payout, order_flags(o) as flags
                from (select 1) z left join order_settlements os on os.order_id = o.id) x),
    'group', (select to_jsonb(g) from (select id, status::text as status, total_paise::float8 as total, customer_name, city, pincode, 'XXXXXX' || right(coalesce(phone, ''), 4) as phone_masked, source, created_at from order_groups where id = o.group_id) g),
    'siblings', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'vendor', v.name, 'status', s.status::text, 'gross', s.gross_paise::float8) order by v.name), '[]'::jsonb) from orders s join vendors v on v.id = s.vendor_id where s.group_id = o.group_id and s.id <> o.id),
    'vendor', (select jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city, 'status', v.status::text) from vendors v where v.id = o.vendor_id),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('title', i.title, 'sku', i.sku, 'variant', i.variant_label, 'qty', i.qty, 'unit', i.unit_price_paise::float8, 'line', i.line_total_paise::float8, 'commission_bps', i.commission_bps, 'commission', i.commission_paise::float8) order by i.title), '[]'::jsonb) from order_items i where i.order_id = o.id),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('status', e.status::text, 'note', e.note, 'at', e.at) order by e.id), '[]'::jsonb) from order_events e where e.order_id = o.id),
    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('carrier', s.carrier, 'tracking', s.tracking_number, 'status', s.status, 'attempts', s.attempts,
                   'events', (select coalesce(jsonb_agg(jsonb_build_object('status', se.status, 'note', se.note, 'location', se.location, 'at', se.at) order by se.id), '[]'::jsonb) from shipment_events se where se.shipment_id = s.id)) order by s.id), '[]'::jsonb) from shipments s where s.order_id = o.id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount_paise::float8, 'status', p.status, 'at', p.created_at) order by p.created_at), '[]'::jsonb) from payments p where p.group_id = o.group_id),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('event', l.event_id, 'type', l.event_type, 'account', l.account, 'debit', l.debit_paise::float8, 'credit', l.credit_paise::float8, 'memo', l.memo, 'at', l.at) order by l.id), '[]'::jsonb) from ledger_entries l where l.order_id = o.id),
    'settlements', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'status', st.status::text, 'amount', so.payout_paise::float8, 'ref', st.provider_ref) order by st.created_at), '[]'::jsonb) from settlement_orders so join settlements st on st.id = so.settlement_id where so.order_id = o.id),
    'admin_actions', (select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'at', a.at) order by a.id), '[]'::jsonb) from audit_log a where a.target = o.id::text)
  ) into res;
  return res;
end $$;

-- Phone and address are masked everywhere. Revealing them needs a reason and is written to the audit log.
create or replace function admin_reveal_contact(p_order uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g order_groups; why text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if why is null then raise exception 'reason_required'; end if;
  select og.* into g from order_groups og join orders o on o.group_id = og.id where o.id = p_order;
  if not found then raise exception 'order_not_found'; end if;
  insert into audit_log (actor, action, target) values (auth.uid(), 'contact_revealed:' || left(why, 120), p_order::text);
  return jsonb_build_object('name', g.customer_name, 'phone', g.phone, 'address', g.address, 'city', g.city, 'pincode', g.pincode);
end $$;

create or replace function admin_ledger_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select jsonb_build_object(
    'difference', (select difference::float8 from ledger_reconciliation),
    'entries', (select count(*) from ledger_entries),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('account', a, 'debit', d::float8, 'credit', c::float8) order by a), '[]'::jsonb)
                   from (select split_part(account, ':', 1) as a, sum(debit_paise) as d, sum(credit_paise) as c from ledger_entries group by 1) t),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('type', event_type, 'entries', n, 'amount', amt::float8) order by event_type), '[]'::jsonb)
                  from (select event_type, count(*) as n, sum(debit_paise) as amt from ledger_entries group by 1) t)
  ) into res;
  return res;
end $$;

create or replace function admin_ledger_entries(p_type text default null, p_vendor uuid default null, p_q text default null, p_page int default 1, p_size int default 50) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_size, 50), 1), 200); off int := (greatest(coalesce(p_page, 1), 1) - 1) * lim; q text := nullif(trim(coalesce(p_q, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return (select jsonb_build_object('total', count(*), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
    select l.id, l.event_id, l.event_type, l.account, l.debit_paise::float8 as debit, l.credit_paise::float8 as credit, l.order_id, l.vendor_id, v.name as vendor, l.memo, l.at
      from ledger_entries l left join vendors v on v.id = l.vendor_id
     where (p_type is null or l.event_type = p_type) and (p_vendor is null or l.vendor_id = p_vendor)
       and (q is null or l.event_id ilike '%' || q || '%' or l.memo ilike '%' || q || '%' or l.order_id::text like lower(q) || '%')
     order by l.id desc limit lim offset off) x), '[]'::jsonb))
    from ledger_entries l where (p_type is null or l.event_type = p_type) and (p_vendor is null or l.vendor_id = p_vendor)
       and (q is null or l.event_id ilike '%' || q || '%' or l.memo ilike '%' || q || '%' or l.order_id::text like lower(q) || '%'));
end $$;

create or replace function admin_sellers_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by (x.status = 'pending') desc, x.gmv desc, x.name), '[]'::jsonb) from (
    select v.id, v.name, v.city, v.status::text as status, v.created_at,
           (select pr.email from profiles pr join shop_members m on m.user_id = pr.id where m.vendor_id = v.id and m.role = 'owner' limit 1) as owner_email,
           (select count(*)::int from products p where p.vendor_id = v.id and p.status = 'live') as live_products,
           (select count(*)::int from orders o where o.vendor_id = v.id and o.status not in ('pending_payment', 'cancelled')) as orders,
           (select coalesce(sum(o.gross_paise), 0)::float8 from orders o where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered')) as gmv,
           (select coalesce(sum(os.commission_paise), 0)::float8 from orders o join order_settlements os on os.order_id = o.id where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered')) as commission,
           (select coalesce(sum(o.refunded_paise), 0)::float8 from orders o where o.vendor_id = v.id) as refunded,
           (select count(*)::int from orders o where o.vendor_id = v.id and o.status in ('cancelled', 'refunded')) as cancelled_or_refunded,
           (select count(*)::int from orders o where o.vendor_id = v.id and cardinality(order_flags(o)) > 0) as exceptions,
           (select coalesce(sum(os.payout_paise), 0)::float8 from orders o join order_settlements os on os.order_id = o.id where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not o.settled) as payable,
           (select count(*)::int from settlements s where s.vendor_id = v.id and s.status in ('pending_approval', 'approved')) as open_settlements,
           (select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'at', a.at) order by a.id desc), '[]'::jsonb) from (select * from audit_log where target = v.id::text and action like 'vendor_status:%' order by id desc limit 5) a) as approvals
      from vendors v) x);
end $$;

create or replace function admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare live_statuses text[] := array['placed', 'accepted', 'packed', 'shipped', 'delivered'];
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return jsonb_build_object(
    'as_of', now(),
    'gmv', (select coalesce(sum(gross_paise), 0)::float8 from orders where status::text = any(live_statuses)),
    'commission', (select coalesce(sum(os.commission_paise), 0)::float8 from orders o join order_settlements os on os.order_id = o.id where o.status::text = any(live_statuses)),
    'refunded', (select coalesce(sum(refunded_paise), 0)::float8 from orders),
    'orders', (select jsonb_object_agg(status, n) from (select status::text, count(*) as n from orders where status <> 'pending_payment' group by 1) t),
    'customers', (select count(distinct buyer_id)::int from order_groups where status = 'paid'),
    'sellers', (select jsonb_object_agg(status, n) from (select status::text, count(*) as n from vendors group by 1) t),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'gmv', coalesce(g, 0)::float8, 'orders', coalesce(n, 0)) order by d), '[]'::jsonb) from (
        select gs::date as d, (select sum(o.gross_paise) from orders o where o.created_at::date = gs::date and o.status::text = any(live_statuses)) as g,
               (select count(*) from orders o where o.created_at::date = gs::date and o.status::text = any(live_statuses)) as n
          from generate_series(current_date - 13, current_date, interval '1 day') gs) s),
    'top_sellers', (select coalesce(jsonb_agg(to_jsonb(t) order by t.gmv desc), '[]'::jsonb) from (
        select v.id, v.name, sum(o.gross_paise)::float8 as gmv, count(*)::int as orders from orders o join vendors v on v.id = o.vendor_id where o.status::text = any(live_statuses) group by v.id, v.name order by 3 desc limit 5) t),
    'stock_alerts', (select count(*)::int from products where status = 'live' and stock <= low_stock_threshold),
    'exceptions', (select count(*)::int from orders o where cardinality(order_flags(o)) > 0),
    'pending_shops', (select count(*)::int from vendors where status = 'pending'),
    'pending_products', (select count(*)::int from products where status = 'pending_review'),
    'pending_reels', (select count(*)::int from reels where status = 'pending_review' and deleted_at is null),
    'open_settlements', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount_paise), 0)::float8) from settlements where status in ('pending_approval', 'approved'))
  );
end $$;

create or replace function admin_commission_report(p_months int default 6) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return jsonb_build_object(
    'by_month', (select coalesce(jsonb_agg(to_jsonb(t) order by t.month), '[]'::jsonb) from (
        select to_char(date_trunc('month', o.created_at), 'YYYY-MM') as month, sum(o.gross_paise)::float8 as gmv, sum(os.commission_paise)::float8 as commission, count(*)::int as orders
          from orders o join order_settlements os on os.order_id = o.id
         where o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and o.created_at >= date_trunc('month', now()) - make_interval(months => greatest(p_months, 1) - 1) group by 1) t),
    'by_category', (select coalesce(jsonb_agg(to_jsonb(t) order by t.gmv desc), '[]'::jsonb) from (
        select coalesce(p.category, 'unknown') as category, sum(i.line_total_paise)::float8 as gmv, sum(i.commission_paise)::float8 as commission,
               case when sum(i.line_total_paise) > 0 then round(sum(i.commission_paise)::numeric * 10000 / sum(i.line_total_paise)) else 0 end::int as effective_bps
          from order_items i join orders o on o.id = i.order_id left join products p on p.id = i.product_id
         where o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') group by 1) t));
end $$;

-- Independent checks that the books agree with the orders and payments. Each check lists how many records disagree; zero everywhere is the goal.
create or replace function admin_reconciliation() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare checks jsonb := '[]'::jsonb; n bigint;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select count(*) into n from (select 1 from ledger_entries having sum(debit_paise) <> sum(credit_paise)) t;
  checks := checks || jsonb_build_object('check', 'Every ledger entry set balances (debits equal credits)', 'bad', n);
  select count(*) into n from order_groups g where g.status = 'paid' and (select coalesce(sum(amount_paise), 0) from payments p where p.group_id = g.id and p.status = 'captured') <> g.total_paise;
  checks := checks || jsonb_build_object('check', 'Captured payments equal the paid checkout total', 'bad', n);
  select count(*) into n from order_groups g where g.status = 'paid' and (select coalesce(sum(gross_paise), 0) from orders o where o.group_id = g.id) <> g.total_paise;
  checks := checks || jsonb_build_object('check', 'Seller orders add up to the checkout total', 'bad', n);
  select count(*) into n from orders o join order_settlements os on os.order_id = o.id
   where exists (select 1 from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured')
     and ((select coalesce(sum(debit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured' and l.account = 'gateway_clearing') <> o.gross_paise
       or (select coalesce(sum(credit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured' and l.account = 'platform_commission') <> os.commission_paise
       or (select coalesce(sum(credit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured' and l.account like 'seller_payable:%') <> os.payout_paise);
  checks := checks || jsonb_build_object('check', 'Each captured order is booked at its gross, commission and payout', 'bad', n);
  select count(*) into n from orders o where o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not exists (select 1 from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured');
  checks := checks || jsonb_build_object('check', 'Every paid order has its payment booked', 'bad', n);
  select count(*) into n from orders o where o.refunded_paise > 0 and (select coalesce(sum(credit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'refund' and l.account = 'gateway_clearing') <> o.refunded_paise;
  checks := checks || jsonb_build_object('check', 'Refunded amounts match the refund entries', 'bad', n);
  select count(*) into n from vendors v where
    (select coalesce(sum(credit_paise - debit_paise), 0) from ledger_entries l where l.account = 'seller_payable:' || v.id) <>
    (select coalesce(sum(os.payout_paise), 0) from orders o join order_settlements os on os.order_id = o.id where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not o.settled);
  checks := checks || jsonb_build_object('check', 'Each shop''s payable balance equals its unsettled paid orders', 'bad', n);
  select count(*) into n from settlements s where s.status = 'paid' and (select coalesce(sum(debit_paise), 0) from ledger_entries l join settlement_orders so on so.order_id = l.order_id where so.settlement_id = s.id and l.event_type = 'payout' and l.account like 'seller_payable:%') <> s.amount_paise;
  checks := checks || jsonb_build_object('check', 'Paid settlements are fully booked in the ledger', 'bad', n);
  select count(*) into n from settlements s where s.status in ('pending_approval', 'approved') and exists (select 1 from settlement_orders so join orders o on o.id = so.order_id where so.settlement_id = s.id and (o.settled or o.status <> 'delivered'));
  checks := checks || jsonb_build_object('check', 'Open settlements only contain orders that are still payable', 'bad', n);
  return jsonb_build_object('as_of', now(), 'checks', checks);
end $$;

revoke execute on function admin_orders_page(text, text, uuid, text, text, int, int), admin_order_detail(uuid), admin_reveal_contact(uuid, text), admin_ledger_overview(), admin_ledger_entries(text, uuid, text, int, int),
  admin_sellers_overview(), admin_overview(), admin_commission_report(int), admin_reconciliation() from public, anon;
grant execute on function admin_orders_page(text, text, uuid, text, text, int, int), admin_order_detail(uuid), admin_reveal_contact(uuid, text), admin_ledger_overview(), admin_ledger_entries(text, uuid, text, int, int),
  admin_sellers_overview(), admin_overview(), admin_commission_report(int), admin_reconciliation() to authenticated;

-- What each shop could be paid today (delivered, past the hold, unsettled, not already in a settlement) next to everything it is owed in total.
create or replace function admin_settlement_candidates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.eligible desc, x.name), '[]'::jsonb) from (
    select v.id, v.name, v.status::text as status,
           (select coalesce(sum(payout_paise), 0)::float8 from settlement_eligible(v.id)) as eligible,
           (select count(*)::int from settlement_eligible(v.id)) as eligible_orders,
           (select coalesce(sum(os.payout_paise), 0)::float8 from orders o join order_settlements os on os.order_id = o.id where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not o.settled) as owed,
           (select coalesce(sum(amount_paise), 0)::float8 from settlements s where s.vendor_id = v.id and s.status = 'paid') as paid
      from vendors v where v.status <> 'pending') x);
end $$;
revoke execute on function admin_settlement_candidates() from public, anon;
grant execute on function admin_settlement_candidates() to authenticated;
