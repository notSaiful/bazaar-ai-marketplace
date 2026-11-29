-- 0009: server-side commerce functions for the Postgres commerce adapter (additive: one table, four functions).
-- All are SECURITY DEFINER and executable only by server roles (service_role / postgres), never by anon or authenticated.
-- Money rules mirror src/lib/store.ts exactly: server-owned prices, per-line commission = floor((line x bps + 5000) / 10000)
-- snapshotted at purchase, all-or-nothing stock reservation, quantities clamped to stock, hidden/suspended items skipped.

-- Idempotency: a retried checkout with the same key returns the first response instead of creating a second order.
create table idempotency_keys (
  key text not null,
  scope text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (scope, key)
);
alter table idempotency_keys enable row level security;   -- no policies: service role only
revoke all on idempotency_keys from anon, authenticated;

create or replace function create_checkout(p_buyer jsonb, p_lines jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g uuid := gen_random_uuid();
  prior jsonb; lines jsonb; total bigint; vid uuid; o_id uuid; res jsonb;
begin
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtext('checkout:' || p_idempotency_key));
    select response into prior from idempotency_keys where scope = 'checkout' and key = p_idempotency_key;
    if prior is not null then return prior || jsonb_build_object('replayed', true); end if;
  end if;
  if coalesce(trim(p_buyer->>'name'), '') = '' or coalesce(trim(p_buyer->>'address'), '') = '' then
    raise exception 'name_and_address_required';
  end if;

  -- Lock the requested products in a stable order, price them from the database, clamp to stock, skip hidden items.
  with req as (
    select (e->>'product_id')::uuid as product_id, sum(greatest(1, coalesce((e->>'qty')::int, 1)))::int as qty
    from jsonb_array_elements(p_lines) e group by 1),
  locked as (
    select p.id, p.vendor_id, p.title, p.price_paise, p.stock, v.commission_bps, req.qty as want
    from req join products p on p.id = req.product_id join vendors v on v.id = p.vendor_id
    where p.status = 'live' and v.status = 'active' and p.stock > 0
    order by p.id for update of p)
  select coalesce(jsonb_agg(jsonb_build_object('product_id', id, 'vendor_id', vendor_id, 'title', title,
           'unit', price_paise, 'qty', least(want, stock), 'bps', commission_bps) order by vendor_id, id), '[]'::jsonb)
    into lines from locked;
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
    insert into order_items (order_id, product_id, title, qty, unit_price_paise, line_total_paise, commission_bps, commission_paise)
      select o_id, (x->>'product_id')::uuid, x->>'title', (x->>'qty')::int, (x->>'unit')::bigint,
             (x->>'unit')::bigint * (x->>'qty')::int, (x->>'bps')::int,
             ((x->>'unit')::bigint * (x->>'qty')::int * (x->>'bps')::int + 5000) / 10000
      from jsonb_array_elements(lines) x where (x->>'vendor_id')::uuid = vid;
    insert into order_events (order_id, status, note) values (o_id, 'pending_payment', 'Awaiting payment');
  end loop;

  update products p set stock = p.stock - (x->>'qty')::int
    from jsonb_array_elements(lines) x where p.id = (x->>'product_id')::uuid;

  select jsonb_build_object('group_id', g, 'total', total, 'orders', (
    select jsonb_agg(jsonb_build_object('id', o.id, 'vendor_id', o.vendor_id, 'gross', o.gross_paise,
             'commission', o.commission_paise, 'payout', o.payout_paise) order by o.vendor_id)
    from orders o where o.group_id = g)) into res;
  if p_idempotency_key is not null then
    insert into idempotency_keys (scope, key, response) values ('checkout', p_idempotency_key, res);
  end if;
  return res;
end $$;

-- Seller fulfilment from server code (the app has already authenticated the seller; p_vendor scopes the order).
create or replace function advance_order_server(p_order uuid, p_to order_status, p_vendor uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare cur order_status; owner uuid;
begin
  select status, vendor_id into cur, owner from orders where id = p_order for update;
  if cur is null then raise exception 'order_not_found'; end if;
  if p_vendor is not null and owner <> p_vendor then raise exception 'not_your_order'; end if;
  if not ((cur, p_to) in (('placed','accepted'),('accepted','packed'),('packed','shipped'),('shipped','delivered'))) then
    raise exception 'invalid_transition:% -> %', cur, p_to; end if;
  update orders set status = p_to where id = p_order;
  insert into order_events (order_id, status) values (p_order, p_to);
end $$;

-- Releases stock of unpaid groups whose 10-minute window has passed. Returns how many groups were released.
create or replace function expire_stale_groups() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from order_groups where status = 'pending_payment' and expires_at < now() order by id for update skip locked loop
    perform release_group(r.id, 'expired'); n := n + 1;
  end loop;
  return n;
end $$;

-- capture_payment (0003) never checked the group state: a late payment on an expired or failed group flipped cancelled
-- orders to 'placed' and posted ledger entries although the stock had already been released. The memory store refuses
-- this; the SQL now does too. Duplicate events are still a silent no-op (checked first), as before.
create or replace function capture_payment(p_group uuid, p_payment text, p_raw jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare o record; ev text; gstatus group_status;
begin
  if exists (select 1 from payments where id = p_payment) then return false; end if;      -- duplicate event: no-op
  select status into gstatus from order_groups where id = p_group for update;
  if gstatus is null then raise exception 'group_not_found'; end if;
  if gstatus <> 'pending_payment' then raise exception 'group_not_payable:%', gstatus; end if;
  insert into payments (id, group_id, amount_paise, status, raw)
    select p_payment, p_group, total_paise, 'captured', p_raw from order_groups where id = p_group
    on conflict (id) do nothing;
  if not found then return false; end if;
  update order_groups set status = 'paid' where id = p_group;
  for o in select * from orders where group_id = p_group order by vendor_id loop
    ev := 'evt_pay_' || o.id;
    update orders set status = 'placed' where id = o.id;
    insert into order_events (order_id, status, note) values (o.id, 'placed', 'Payment captured');
    insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
      (ev, 'payment_captured', 'gateway_clearing', o.gross_paise, 0, o.id, o.vendor_id, p_payment),
      (ev, 'payment_captured', 'seller_payable:' || o.vendor_id, 0, o.payout_paise, o.id, o.vendor_id, p_payment),
      (ev, 'payment_captured', 'platform_commission', 0, o.commission_paise, o.id, o.vendor_id, p_payment);
  end loop;
  return true;
end $$;

-- Every refund leaves an audit row automatically; it cannot be skipped by calling the function a different way.
create or replace function audit_order_refund() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    insert into audit_log (actor, action, target) values (auth.uid(), 'order_refunded', new.id::text);
  end if;
  return null;
end $$;
create trigger orders_audit_refund after update on orders for each row execute function audit_order_refund();

revoke execute on function create_checkout(jsonb, jsonb, text), advance_order_server(uuid, order_status, uuid),
  expire_stale_groups(), capture_payment(uuid, text, jsonb), audit_order_refund() from public, anon, authenticated;
