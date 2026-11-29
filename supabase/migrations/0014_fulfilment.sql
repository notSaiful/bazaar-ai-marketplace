-- 0014: post-purchase seller lifecycle (LOCAL/DEV ONLY until the hosted environment is confirmed).
-- Shipments + tracking events, server-validated seller transitions, derived master-order status, notifications,
-- automatic cancellation of orders a seller never accepts. No new enum values: failed delivery lives on the shipment.
--
-- Order states (per seller sub-order):  placed -> accepted -> packed -> shipped -> delivered
--   seller reject/cancel (placed|accepted|packed)  -> cancelled (refund + restock, ledger reversed)
--   return to origin (shipped, delivery failed)     -> refunded  (refund, no restock: goods come back for inspection)
-- Every transition is a SECURITY DEFINER function that locks the order row, checks shop membership through
-- my_vendor_ids() (someone else's order is indistinguishable from a missing one) and validates the state.

-- ---------------------------------------------------------------- shipments
create table shipments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references orders on delete cascade,
  carrier text not null check (char_length(carrier) between 2 and 40),
  tracking_number text not null check (tracking_number ~ '^[A-Za-z0-9][A-Za-z0-9-]{3,39}$'),
  status text not null default 'in_transit'
    check (status in ('in_transit','out_for_delivery','failed_attempt','returning','delivered','returned')),
  attempts int not null default 0,
  shipped_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (carrier, tracking_number)
);
create table shipment_events (
  id bigint generated always as identity primary key,
  shipment_id uuid not null references shipments on delete cascade,
  status text not null,
  note text,
  location text,
  at timestamptz not null default now()
);
create index shipment_events_shipment_idx on shipment_events (shipment_id, id);

alter table shipments enable row level security;
alter table shipment_events enable row level security;
-- Visible to whoever can see the order (the shop's members, the buyer, admin): inherits the orders policy.
create policy shipments_read on shipments for select using (order_id in (select id from orders));
create policy shipment_events_read on shipment_events for select using (shipment_id in (select id from shipments));
revoke all on shipments, shipment_events from anon;
revoke insert, update, delete on shipments, shipment_events from authenticated;
grant select on shipments, shipment_events to authenticated;

-- ---------------------------------------------------------------- notifications
create table notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null,
  title text not null,
  body text,
  order_id uuid references orders on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, created_at desc);
alter table notifications enable row level security;
create policy notifications_own on notifications for select using (user_id = (select auth.uid()));
revoke all on notifications from anon;
revoke insert, update, delete on notifications from authenticated;
grant select on notifications to authenticated;

create or replace function mark_notifications_read(p_ids bigint[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  update notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function mark_notifications_read(bigint[]) from public, anon;
grant execute on function mark_notifications_read(bigint[]) to authenticated;

-- One trigger on order_events covers every path (seller, buyer, payment, refund, expiry) because they all write an event.
create or replace function notify_order_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare buyer uuid; v uuid; sid text := left(new.order_id::text, 8); t text; b text;
begin
  select g.buyer_id, o.vendor_id into buyer, v from orders o join order_groups g on g.id = o.group_id where o.id = new.order_id;
  if new.status = 'placed' then
    insert into notifications (user_id, kind, title, body, order_id)
      select m.user_id, 'order_placed', 'New order to accept', 'Order ' || sid || ' is paid and waiting for you.', new.order_id
      from shop_members m where m.vendor_id = v;
    return null;
  end if;
  if new.status = 'cancelled' and coalesce(new.note, '') like 'Cancelled by the customer%' then
    insert into notifications (user_id, kind, title, body, order_id)
      select m.user_id, 'seller_order_cancelled', 'Customer cancelled an order', 'Order ' || sid || ' was cancelled by the customer.', new.order_id
      from shop_members m where m.vendor_id = v;
  elsif new.status = 'cancelled' and coalesce(new.note, '') like 'Cancelled automatically%' then
    insert into notifications (user_id, kind, title, body, order_id)
      select m.user_id, 'seller_order_expired', 'An order was cancelled: not accepted in time', 'Order ' || sid || ' was refunded because it was not accepted within the time limit.', new.order_id
      from shop_members m where m.vendor_id = v;
  end if;
  if buyer is null then return null; end if;
  t := case new.status
    when 'accepted' then 'The seller accepted your order'
    when 'packed' then 'Your order is packed'
    when 'shipped' then 'Your order has shipped'
    when 'delivered' then 'Your order was delivered'
    when 'cancelled' then 'Your order was cancelled'
    when 'refunded' then 'Your order was refunded'
  end;
  if t is null then return null; end if;
  b := 'Order ' || sid || coalesce(': ' || new.note, '');
  insert into notifications (user_id, kind, title, body, order_id) values (buyer, 'order_' || new.status, t, b, new.order_id);
  return null;
end $$;
create trigger order_events_notify after insert on order_events for each row execute function notify_order_event();

create or replace function notify_shipment_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare buyer uuid; oid uuid; t text;
begin
  t := case new.status
    when 'out_for_delivery' then 'Your order is out for delivery'
    when 'failed_attempt' then 'Delivery attempt failed'
    when 'returning' then 'Your order is being returned to the seller'
  end;
  if t is null then return null; end if;
  select g.buyer_id, s.order_id into buyer, oid
    from shipments s join orders o on o.id = s.order_id join order_groups g on g.id = o.group_id where s.id = new.shipment_id;
  if buyer is null then return null; end if;
  insert into notifications (user_id, kind, title, body, order_id)
    values (buyer, 'shipment_' || new.status, t, nullif(trim(coalesce(new.note, '') || ' ' || coalesce(new.location, '')), ''), oid);
  return null;
end $$;
create trigger shipment_events_notify after insert on shipment_events for each row execute function notify_shipment_event();
revoke execute on function notify_order_event(), notify_shipment_event() from public, anon, authenticated;

-- ---------------------------------------------------------------- seller transitions
-- Locks and returns the order only if the caller is a member of its shop. Anything else looks like "not found".
create or replace function seller_lock_order(p_order uuid) returns orders
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into o from orders where id = p_order and vendor_id in (select my_vendor_ids()) for update;
  if o.id is null then raise exception 'order_not_found'; end if;
  return o;
end $$;
revoke execute on function seller_lock_order(uuid) from public, anon, authenticated;

create or replace function seller_accept_order(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  o := seller_lock_order(p_order);
  if o.status <> 'placed' then raise exception 'invalid_transition:% -> accepted', o.status; end if;
  update orders set status = 'accepted' where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, 'accepted', 'Accepted by the seller');
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_accept_order', o.id::text);
  return 'accepted';
end $$;

create or replace function seller_pack_order(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  o := seller_lock_order(p_order);
  if o.status <> 'accepted' then raise exception 'invalid_transition:% -> packed', o.status; end if;
  update orders set status = 'packed' where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, 'packed', 'Packed and ready for the courier');
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_pack_order', o.id::text);
  return 'packed';
end $$;

-- Reject (placed) or cancel (accepted/packed, e.g. stock turned out damaged): refund, restock, reversal in the ledger.
create or replace function seller_reject_order(p_order uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare o orders; reason text := trim(coalesce(p_reason, ''));
begin
  if char_length(reason) < 3 then raise exception 'reason_required'; end if;
  o := seller_lock_order(p_order);
  if o.status not in ('placed', 'accepted', 'packed') then raise exception 'invalid_transition:% -> cancelled', o.status; end if;
  perform refund_order_core(o.id, 'cancelled', 'Cancelled by the seller: ' || left(reason, 200) || '. Refund issued.');
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_reject_order', o.id::text);
  return 'cancelled';
end $$;

create or replace function seller_ship_order(p_order uuid, p_carrier text, p_tracking text) returns uuid
language plpgsql security definer set search_path = public as $$
declare o orders; sid uuid; car text := trim(coalesce(p_carrier, '')); trk text := trim(coalesce(p_tracking, ''));
begin
  if char_length(car) < 2 then raise exception 'carrier_required'; end if;
  if trk !~ '^[A-Za-z0-9][A-Za-z0-9-]{3,39}$' then raise exception 'tracking_invalid'; end if;
  o := seller_lock_order(p_order);
  if o.status <> 'packed' then raise exception 'invalid_transition:% -> shipped', o.status; end if;
  insert into shipments (order_id, carrier, tracking_number) values (o.id, car, trk) returning id into sid;
  insert into shipment_events (shipment_id, status, note) values (sid, 'in_transit', 'Handed to ' || car);
  update orders set status = 'shipped' where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, 'shipped', car || ' tracking ' || trk);
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_ship_order', o.id::text);
  return sid;
exception when unique_violation then raise exception 'tracking_already_used';
end $$;

-- Tracking updates while the parcel is moving. 'delivered' and the end of a return have their own functions.
create or replace function seller_shipment_event(p_order uuid, p_status text, p_note text default null, p_location text default null)
returns text language plpgsql security definer set search_path = public as $$
declare o orders; s shipments;
begin
  if p_status not in ('in_transit', 'out_for_delivery', 'failed_attempt', 'returning') then raise exception 'invalid_shipment_status'; end if;
  o := seller_lock_order(p_order);
  select * into s from shipments where order_id = o.id for update;
  if s.id is null or o.status <> 'shipped' then raise exception 'shipment_not_active'; end if;
  if s.status = 'returning' and p_status <> 'returning' then raise exception 'invalid_shipment_transition:% -> %', s.status, p_status; end if;
  if p_status = 'failed_attempt' and coalesce(trim(p_note), '') = '' then raise exception 'reason_required'; end if;
  update shipments set status = p_status, attempts = attempts + (p_status = 'failed_attempt')::int where id = s.id;
  insert into shipment_events (shipment_id, status, note, location) values (s.id, p_status, left(p_note, 300), left(p_location, 120));
  return p_status;
end $$;

create or replace function seller_mark_delivered(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare o orders; s shipments;
begin
  o := seller_lock_order(p_order);
  if o.status <> 'shipped' then raise exception 'invalid_transition:% -> delivered', o.status; end if;
  select * into s from shipments where order_id = o.id for update;
  if s.id is null then raise exception 'shipment_not_found'; end if;
  if s.status in ('returning', 'returned') then raise exception 'shipment_is_returning'; end if;
  update shipments set status = 'delivered', delivered_at = now() where id = s.id;
  insert into shipment_events (shipment_id, status, note) values (s.id, 'delivered', 'Delivered to the customer');
  update orders set status = 'delivered' where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, 'delivered', 'Delivered');
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_mark_delivered', o.id::text);
  return 'delivered';
end $$;

-- The parcel is back with the seller after failed delivery attempts: refund the customer, no restock (goods are inspected first).
create or replace function seller_mark_returned(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare o orders; s shipments;
begin
  o := seller_lock_order(p_order);
  if o.status <> 'shipped' then raise exception 'invalid_transition:% -> refunded', o.status; end if;
  select * into s from shipments where order_id = o.id for update;
  if s.id is null then raise exception 'shipment_not_found'; end if;
  if s.status not in ('failed_attempt', 'returning') then raise exception 'return_requires_failed_delivery'; end if;
  update shipments set status = 'returned' where id = s.id;
  insert into shipment_events (shipment_id, status, note) values (s.id, 'returned', 'Returned to origin');
  perform refund_order_core(o.id, 'refunded', 'Returned to origin after failed delivery; refund issued.');
  insert into audit_log (actor, action, target) values (auth.uid(), 'seller_mark_returned', o.id::text);
  return 'refunded';
end $$;

revoke execute on function seller_accept_order(uuid), seller_pack_order(uuid), seller_reject_order(uuid, text),
  seller_ship_order(uuid, text, text), seller_shipment_event(uuid, text, text, text), seller_mark_delivered(uuid),
  seller_mark_returned(uuid) from public, anon;
grant execute on function seller_accept_order(uuid), seller_pack_order(uuid), seller_reject_order(uuid, text),
  seller_ship_order(uuid, text, text), seller_shipment_event(uuid, text, text, text), seller_mark_delivered(uuid),
  seller_mark_returned(uuid) to authenticated;

-- The old client-callable transition (0003) could jump to shipped/delivered without a shipment record. Those two steps now
-- exist only through seller_ship_order / seller_mark_delivered; accepting and packing keep working through it.
create or replace function advance_order(p_order uuid, p_to order_status) returns void language plpgsql security definer set search_path = public as $$
declare cur order_status;
begin
  select status into cur from orders where id = p_order and vendor_id in (select my_vendor_ids()) for update;
  if cur is null then raise exception 'not_your_order'; end if;
  if not ((cur, p_to) in (('placed','accepted'),('accepted','packed'))) then
    raise exception 'invalid_transition:% -> %', cur, p_to; end if;
  update orders set status = p_to where id = p_order;
  insert into order_events (order_id, status) values (p_order, p_to);
end $$;

-- ---------------------------------------------------------------- seller view of the delivery address
-- Minimal disclosure: before accepting a seller sees name and city only; the full address and phone are available while the
-- order is being fulfilled; after delivery or cancellation the street address and phone are gone again.
create or replace function seller_order_shipping(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders; g order_groups;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into o from orders where id = p_order and vendor_id in (select my_vendor_ids());
  if o.id is null then raise exception 'order_not_found'; end if;
  select * into g from order_groups where id = o.group_id;
  if o.status in ('accepted', 'packed', 'shipped') then
    return jsonb_build_object('name', g.customer_name, 'phone', g.phone, 'address', g.address, 'city', g.city, 'pincode', g.pincode);
  end if;
  return jsonb_build_object('name', g.customer_name, 'city', g.city, 'pincode', g.pincode);
end $$;
revoke execute on function seller_order_shipping(uuid) from public, anon;
grant execute on function seller_order_shipping(uuid) to authenticated;

-- ---------------------------------------------------------------- seller order list
-- One query for the dashboard. Sellers cannot read order_groups (it holds the buyer's address and phone), so the list gets the
-- customer's first name and city through this function only. Only orders of PAID groups are listed: abandoned, failed and expired
-- checkouts leave 'cancelled' orders behind (release_group), and a seller must never see an order that was never paid.
create or replace function seller_orders_overview(p_statuses text[] default null, p_limit int default 100, p_order uuid default null)
returns table (order_id uuid, vendor_id uuid, shop text, status order_status, created_at timestamptz, gross_paise bigint,
               customer text, city text, items text, carrier text, tracking_number text, attempts int, shipment_status text)
language sql stable security definer set search_path = public as $$
  select o.id, o.vendor_id, v.name, o.status, o.created_at, o.gross_paise,
         split_part(coalesce(g.customer_name, ''), ' ', 1), g.city,
         (select string_agg(i.qty || ' × ' || i.title, ', ' order by i.title) from order_items i where i.order_id = o.id),
         s.carrier, s.tracking_number, s.attempts, s.status
  from orders o
  join vendors v on v.id = o.vendor_id
  join order_groups g on g.id = o.group_id
  left join shipments s on s.order_id = o.id
  where o.vendor_id in (select my_vendor_ids()) and g.status = 'paid'
    and (p_statuses is null or o.status::text = any(p_statuses))
    and (p_order is null or o.id = p_order)
  order by o.created_at desc, o.id
  limit least(greatest(coalesce(p_limit, 100), 1), 200)
$$;
create or replace function seller_order_counts() returns table (status order_status, n bigint)
language sql stable security definer set search_path = public as $$
  select o.status, count(*) from orders o join order_groups g on g.id = o.group_id
  where o.vendor_id in (select my_vendor_ids()) and g.status = 'paid' group by o.status
$$;
revoke execute on function seller_orders_overview(text[], int, uuid), seller_order_counts() from public, anon;
grant execute on function seller_orders_overview(text[], int, uuid), seller_order_counts() to authenticated;

-- ---------------------------------------------------------------- master order status
-- The customer's order is the sum of the seller sub-orders, so its status is derived, never stored (it cannot drift).
create or replace function group_fulfilment_core(p_group uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare total int; active int; distinct_active int; only_status order_status; any_refunded boolean;
        shipped_or_more int; delivered int; gst group_status;
begin
  select status into gst from order_groups where id = p_group;
  if gst is null then return null; end if;
  if gst = 'pending_payment' then return 'awaiting_payment'; end if;
  if gst in ('failed', 'expired') then return 'payment_failed'; end if;
  select count(*), count(*) filter (where status not in ('cancelled', 'refunded')),
         bool_or(status = 'refunded'),
         count(*) filter (where status in ('shipped', 'delivered')), count(*) filter (where status = 'delivered')
    into total, active, any_refunded, shipped_or_more, delivered from orders where group_id = p_group;
  if total = 0 then return 'placed'; end if;
  if active = 0 then return case when any_refunded then 'refunded' else 'cancelled' end; end if;
  select count(distinct status), min(status::text)::order_status into distinct_active, only_status
    from orders where group_id = p_group and status not in ('cancelled', 'refunded');
  if distinct_active = 1 then return only_status::text; end if;
  if shipped_or_more = active then return 'partially_delivered'; end if;
  if shipped_or_more > 0 then return 'partially_shipped'; end if;
  return 'processing';
end $$;
revoke execute on function group_fulfilment_core(uuid) from public, anon, authenticated;

create or replace function group_fulfilment(p_group uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare b uuid; known boolean;
begin
  select true, buyer_id into known, b from order_groups where id = p_group;
  if known is not true then return null; end if;
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' and b is distinct from auth.uid() then
    return null;   -- someone else's order looks like a missing one
  end if;
  return group_fulfilment_core(p_group);
end $$;
revoke execute on function group_fulfilment(uuid) from public, anon;
grant execute on function group_fulfilment(uuid) to authenticated;

-- ---------------------------------------------------------------- orders that are never accepted
-- A paid order must not sit in "placed" forever: after p_hours without the seller accepting, cancel and refund it.
-- Server/scheduler only (no client may call it).
create or replace function expire_unaccepted_orders(p_hours int default 48) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if p_hours < 1 then raise exception 'p_hours_must_be_positive'; end if;
  for r in
    select o.id from orders o
    where o.status = 'placed'
      and (select max(e.at) from order_events e where e.order_id = o.id and e.status = 'placed') < now() - make_interval(hours => p_hours)
    order by o.id for update of o skip locked
  loop
    perform refund_order_core(r.id, 'cancelled', 'Cancelled automatically: the seller did not accept within ' || p_hours || ' hours. Refund issued.');
    insert into audit_log (actor, action, target) values (null, 'order_expired_unaccepted', r.id::text);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function expire_unaccepted_orders(int) from public, anon, authenticated;
