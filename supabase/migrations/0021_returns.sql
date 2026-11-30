-- 0021: Customer returns and partial refunds. Local only until the hosted project is confirmed.
--
-- A return is item-level: a customer returns some items of ONE seller's order; unrelated seller orders in the same checkout are never touched.
-- Window: delivered orders can be returned for finance_settings.hold_days days after delivery (the same hold that delays seller payment), and only while the
-- order has not been settled. Flow: request (with optional photos) -> seller or administrator approves or rejects with a reason -> customer ships it back ->
-- seller or administrator receives it and records the inspection -> refund (full for "ok", chosen amount for damage/not as described, up to the paid value).
-- A refund books the exact reversal in the ledger (customer refund, commission share, seller payable share, promotional share), optionally restocks, and
-- records a refund row whose provider status says honestly whether the payment provider has been told (Bazaar has no provider refund API connected).

create type return_status as enum ('requested', 'approved', 'rejected', 'shipped_back', 'refunded', 'cancelled');

create table return_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders,
  vendor_id uuid not null references vendors,
  buyer_id uuid not null references auth.users,
  status return_status not null default 'requested',
  reason text not null check (reason in ('damaged', 'wrong_item', 'not_as_described', 'size_fit', 'changed_mind', 'other')),
  details text check (char_length(details) <= 1000),
  decision_note text, decided_by uuid, decided_at timestamptz,
  carrier text, tracking text, shipped_back_at timestamptz,
  received_at timestamptz, inspection text check (inspection in ('ok', 'damaged', 'not_as_described')), restock boolean,
  max_refund_paise bigint not null check (max_refund_paise >= 0), refund_paise bigint, refund_note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index return_requests_order_idx on return_requests (order_id);
create index return_requests_vendor_idx on return_requests (vendor_id, status);
create index return_requests_buyer_idx on return_requests (buyer_id, created_at desc);
create table return_items (
  return_id uuid not null references return_requests on delete cascade,
  order_item_id uuid not null references order_items,
  qty int not null check (qty > 0),
  primary key (return_id, order_item_id)
);
create table return_media (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references return_requests on delete cascade,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes int not null check (size_bytes between 1 and 2097152),
  data bytea not null,
  created_at timestamptz not null default now(),
  check (octet_length(data) = size_bytes)
);
create table return_events (
  id bigint generated always as identity primary key,
  return_id uuid not null references return_requests on delete cascade,
  status return_status not null, note text, actor uuid, at timestamptz not null default now()
);
create table order_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders,
  return_id uuid references return_requests,
  amount_paise bigint not null check (amount_paise > 0),
  payable_share_paise bigint not null, commission_share_paise bigint not null, promo_share_paise bigint not null,
  provider_status text not null default 'pending_provider' check (provider_status in ('pending_provider', 'confirmed', 'simulated')),
  provider_ref text, confirmed_by uuid, confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index order_refunds_order_idx on order_refunds (order_id);

alter table return_requests enable row level security;
alter table return_items enable row level security;
alter table return_media enable row level security;
alter table return_events enable row level security;
alter table order_refunds enable row level security;
create or replace function return_visible(p_return uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from return_requests r where r.id = p_return and (r.buyer_id = auth.uid() or r.vendor_id in (select my_vendor_ids()) or app_role() = 'admin'))
$$;
revoke execute on function return_visible(uuid) from public, anon;
grant execute on function return_visible(uuid) to authenticated;
create policy return_requests_read on return_requests for select using (buyer_id = auth.uid() or vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
create policy return_items_read on return_items for select using (return_visible(return_id));
create policy return_media_read on return_media for select using (return_visible(return_id));
create policy return_events_read on return_events for select using (return_visible(return_id));
create policy order_refunds_read on order_refunds for select using (app_role() = 'admin' or exists (select 1 from orders o where o.id = order_id and (o.vendor_id in (select my_vendor_ids()) or exists (select 1 from order_groups g where g.id = o.group_id and g.buyer_id = auth.uid()))));
revoke all on return_requests, return_items, return_media, return_events, order_refunds from anon, authenticated;
grant select on return_requests, return_items, return_media, return_events, order_refunds to authenticated;

-- A shop's own payable is reduced by what it already gave back, so settlement and reconciliation read the same number.
create or replace function order_payable(p_order uuid) returns bigint language sql stable as $$
  select os.payout_paise - coalesce((select sum(payable_share_paise) from order_refunds r where r.order_id = p_order), 0) from order_settlements os where os.order_id = p_order
$$;

create or replace function settlement_eligible(p_vendor uuid) returns table (order_id uuid, payout_paise bigint, delivered_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, order_payable(o.id), order_delivered_at(o.id)
    from orders o
   where o.vendor_id = p_vendor and o.status = 'delivered' and not o.settled
     and order_payable(o.id) > 0
     and order_delivered_at(o.id) + make_interval(days => (select hold_days from finance_settings)) <= now()
     and not exists (select 1 from return_requests r where r.order_id = o.id and r.status in ('requested', 'approved', 'shipped_back'))
     and not exists (select 1 from settlement_orders so join settlements st on st.id = so.settlement_id where so.order_id = o.id and st.status in ('pending_approval', 'approved'))
$$;
revoke execute on function settlement_eligible(uuid) from public, anon, authenticated;

create or replace function return_note(p_user uuid, p_order uuid, p_title text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, kind, title, body, order_id) values (p_user, 'return', p_title, p_body, p_order)
$$;
revoke execute on function return_note(uuid, uuid, text, text) from public, anon, authenticated;
create or replace function return_notify_shop(p_vendor uuid, p_order uuid, p_title text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, kind, title, body, order_id)
  select u, 'return', p_title, p_body, p_order from (
    select owner_id as u from vendors where id = p_vendor and owner_id is not null
    union select user_id from shop_members where vendor_id = p_vendor and role in ('owner', 'manager')) x
$$;
revoke execute on function return_notify_shop(uuid, uuid, text, text) from public, anon, authenticated;

-- How many of each item can still be returned.
create or replace function returnable_items(p_order uuid) returns table (order_item_id uuid, title text, qty int, returnable int, paid_each_paise bigint)
language sql stable security definer set search_path = public as $$
  select i.id, i.title, i.qty,
         i.qty - coalesce((select sum(ri.qty) from return_items ri join return_requests r on r.id = ri.return_id where ri.order_item_id = i.id and r.status in ('requested', 'approved', 'shipped_back', 'refunded')), 0)::int,
         (i.line_total_paise - i.discount_paise) / i.qty
    from order_items i where i.order_id = p_order
$$;
revoke execute on function returnable_items(uuid) from public, anon, authenticated;

-- What this customer could return from an order, and until when.
create or replace function customer_return_options(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orders; g order_groups; d timestamptz; hold int; open_until timestamptz;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into o from orders where id = p_order;
  select * into g from order_groups where id = o.group_id;
  if o.id is null or g.buyer_id is distinct from auth.uid() then raise exception 'order_not_found'; end if;
  select hold_days into hold from finance_settings;
  d := order_delivered_at(o.id); open_until := d + make_interval(days => hold);
  return jsonb_build_object('eligible', o.status = 'delivered' and not o.settled and open_until > now() and exists (select 1 from returnable_items(o.id) where returnable > 0),
    'status', o.status::text, 'settled', o.settled, 'window_days', hold, 'delivered_at', d, 'open_until', open_until,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', order_item_id, 'title', title, 'qty', qty, 'returnable', returnable, 'paid_each', paid_each_paise::float8) order by title), '[]'::jsonb) from returnable_items(o.id)));
end $$;

create or replace function customer_return_request(p_order uuid, p_items jsonb, p_reason text, p_details text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o orders; g order_groups; d timestamptz; hold int; rid uuid := gen_random_uuid(); it record; max_refund bigint := 0; any_item boolean := false; rem record;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into o from orders where id = p_order for update;
  select * into g from order_groups where id = o.group_id;
  if o.id is null or g.buyer_id is distinct from auth.uid() then raise exception 'order_not_found'; end if;
  if o.status <> 'delivered' then raise exception 'not_returnable:%', o.status; end if;
  if o.settled then raise exception 'order_settled'; end if;
  select hold_days into hold from finance_settings;
  d := order_delivered_at(o.id);
  if d + make_interval(days => hold) <= now() then raise exception 'return_window_closed'; end if;
  if p_reason not in ('damaged', 'wrong_item', 'not_as_described', 'size_fit', 'changed_mind', 'other') then raise exception 'bad_reason'; end if;
  if char_length(coalesce(p_details, '')) > 1000 then raise exception 'details_too_long'; end if;
  insert into return_requests (id, order_id, vendor_id, buyer_id, reason, details, max_refund_paise) values (rid, o.id, o.vendor_id, auth.uid(), p_reason, nullif(trim(coalesce(p_details, '')), ''), 0);
  for it in select (e->>'order_item_id')::uuid as item, (e->>'qty')::int as qty from jsonb_array_elements(p_items) e loop
    select * into rem from returnable_items(o.id) where order_item_id = it.item;
    if not found then raise exception 'item_not_in_order'; end if;
    if it.qty is null or it.qty < 1 or it.qty > rem.returnable then raise exception 'qty_not_returnable'; end if;
    insert into return_items (return_id, order_item_id, qty) values (rid, it.item, it.qty);
    max_refund := max_refund + rem.paid_each_paise * it.qty; any_item := true;
  end loop;
  if not any_item then raise exception 'nothing_selected'; end if;
  update return_requests set max_refund_paise = max_refund where id = rid;
  insert into return_events (return_id, status, note, actor) values (rid, 'requested', p_reason, auth.uid());
  perform return_notify_shop(o.vendor_id, o.id, 'A customer asked to return items', 'Order #' || left(o.id::text, 8) || ': review it in Returns.');
  return rid;
end $$;

create or replace function customer_return_media_add(p_return uuid, p_data bytea, p_mime text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r return_requests; mid uuid;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from return_requests where id = p_return for update;
  if not found or r.buyer_id <> auth.uid() then raise exception 'return_not_found'; end if;
  if r.status <> 'requested' then raise exception 'wrong_state'; end if;
  if p_data is null or octet_length(p_data) = 0 then raise exception 'empty_file'; end if;
  if octet_length(p_data) > 2097152 then raise exception 'file_too_big'; end if;
  if not (case p_mime when 'image/jpeg' then substring(p_data from 1 for 3) = '\xffd8ff'::bytea when 'image/png' then substring(p_data from 1 for 4) = '\x89504e47'::bytea
          when 'image/webp' then encode(substring(p_data from 1 for 4), 'escape') = 'RIFF' and encode(substring(p_data from 9 for 4), 'escape') = 'WEBP' else false end) then raise exception 'bad_file_type'; end if;
  if (select count(*) from return_media where return_id = p_return) >= 4 then raise exception 'too_many_photos'; end if;
  insert into return_media (return_id, mime, size_bytes, data) values (p_return, p_mime, octet_length(p_data), p_data) returning id into mid;
  return mid;
end $$;

-- Seller (owner or manager) or administrator decides on a request.
create or replace function return_decide(p_return uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r return_requests; note text := nullif(trim(coalesce(p_note, '')), ''); o orders;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from return_requests where id = p_return for update;
  if not found then raise exception 'return_not_found'; end if;
  if app_role() is distinct from 'admin' then perform seller_require_shop(r.vendor_id, true); end if;
  if r.status <> 'requested' then raise exception 'wrong_state'; end if;
  select * into o from orders where id = r.order_id;
  if p_decision = 'approve' then
    update return_requests set status = 'approved', decision_note = note, decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id;
    insert into return_events (return_id, status, note, actor) values (r.id, 'approved', note, auth.uid());
    perform return_note(r.buyer_id, r.order_id, 'Your return was approved', 'Send the items back and add the tracking number on the return page.' || coalesce(' Note: ' || note, ''));
  elsif p_decision = 'reject' then
    if note is null then raise exception 'reason_required'; end if;
    update return_requests set status = 'rejected', decision_note = note, decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id;
    insert into return_events (return_id, status, note, actor) values (r.id, 'rejected', note, auth.uid());
    perform return_note(r.buyer_id, r.order_id, 'Your return was not approved', note);
  else raise exception 'bad_decision'; end if;
  insert into audit_log (actor, action, target) values (auth.uid(), 'return_' || p_decision, r.id::text);
end $$;

create or replace function customer_return_cancel(p_return uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r return_requests;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from return_requests where id = p_return for update;
  if not found or r.buyer_id <> auth.uid() then raise exception 'return_not_found'; end if;
  if r.status not in ('requested', 'approved') then raise exception 'wrong_state'; end if;
  update return_requests set status = 'cancelled', updated_at = now() where id = r.id;
  insert into return_events (return_id, status, note, actor) values (r.id, 'cancelled', 'Cancelled by the customer', auth.uid());
end $$;

create or replace function customer_return_ship(p_return uuid, p_carrier text, p_tracking text) returns void
language plpgsql security definer set search_path = public as $$
declare r return_requests; car text := nullif(trim(coalesce(p_carrier, '')), ''); trk text := nullif(trim(coalesce(p_tracking, '')), '');
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from return_requests where id = p_return for update;
  if not found or r.buyer_id <> auth.uid() then raise exception 'return_not_found'; end if;
  if r.status <> 'approved' then raise exception 'wrong_state'; end if;
  if car is null or trk is null then raise exception 'tracking_required'; end if;
  update return_requests set status = 'shipped_back', carrier = left(car, 40), tracking = left(trk, 60), shipped_back_at = now(), updated_at = now() where id = r.id;
  insert into return_events (return_id, status, note, actor) values (r.id, 'shipped_back', car || ' ' || trk, auth.uid());
  perform return_notify_shop(r.vendor_id, r.order_id, 'A customer sent a return back', car || ' ' || trk || ' (order #' || left(r.order_id::text, 8) || ')');
end $$;

-- Receive the parcel, record the inspection, and refund. "ok" refunds everything that was asked; otherwise the person receiving chooses 0 (no refund, the request is closed)
-- to the full paid value, with a note. Commission, the seller's payable and any promotional share are reversed in proportion to the refund.
create or replace function return_receive(p_return uuid, p_inspection text, p_restock boolean, p_refund_paise bigint default null, p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  r return_requests; o orders; note text := nullif(trim(coalesce(p_note, '')), ''); refund bigint; ratio numeric; comm_full bigint := 0; promo_full bigint := 0;
  comm bigint; promo bigint; pay bigint; rid uuid := gen_random_uuid(); ev text; it record; prior_c bigint; prior_p bigint; prior_s bigint; completes boolean; total_qty int; returned_qty int; maxr bigint;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from return_requests where id = p_return for update;
  if not found then raise exception 'return_not_found'; end if;
  if app_role() is distinct from 'admin' then perform seller_require_shop(r.vendor_id, true); end if;
  if r.status not in ('approved', 'shipped_back') then raise exception 'wrong_state'; end if;
  if p_inspection not in ('ok', 'damaged', 'not_as_described') then raise exception 'bad_inspection'; end if;
  select * into o from orders where id = r.order_id for update;
  if o.settled then raise exception 'order_settled'; end if;
  if o.status <> 'delivered' then raise exception 'not_returnable:%', o.status; end if;
  maxr := r.max_refund_paise;
  select coalesce(sum(i.qty), 0) into total_qty from order_items i where i.order_id = o.id;
  select coalesce(sum(ri.qty), 0) into returned_qty from return_items ri join return_requests q on q.id = ri.return_id where q.order_id = o.id and q.status = 'refunded';
  returned_qty := returned_qty + (select sum(qty) from return_items where return_id = r.id);
  completes := returned_qty = total_qty;
  if completes and p_inspection = 'ok' then maxr := o.gross_paise - o.refunded_paise; end if;      -- the last return takes the exact remainder, so rounding never strands a paisa
  refund := case when p_inspection = 'ok' then maxr else coalesce(p_refund_paise, 0) end;
  if refund < 0 or refund > maxr then raise exception 'bad_refund_amount'; end if;
  if p_inspection <> 'ok' and note is null then raise exception 'reason_required'; end if;
  if refund = 0 then
    update return_requests set status = 'rejected', inspection = p_inspection, received_at = now(), refund_paise = 0, refund_note = note, restock = coalesce(p_restock, false), updated_at = now() where id = r.id;
    insert into return_events (return_id, status, note, actor) values (r.id, 'rejected', 'Received and inspected: ' || p_inspection || '; no refund. ' || coalesce(note, ''), auth.uid());
    perform return_note(r.buyer_id, r.order_id, 'Your return was received, but no refund was made', coalesce(note, ''));
    insert into audit_log (actor, action, target) values (auth.uid(), 'return_closed_no_refund', r.id::text);
    return 0;
  end if;
  for it in select i.commission_paise, i.discount_paise, i.qty as item_qty, ri.qty from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id loop
    comm_full := comm_full + (it.commission_paise * it.qty + it.item_qty / 2) / it.item_qty;
    promo_full := promo_full + case when o.platform_discount_paise > 0 then (it.discount_paise * it.qty + it.item_qty / 2) / it.item_qty else 0 end;
  end loop;
  select coalesce(sum(commission_share_paise), 0), coalesce(sum(promo_share_paise), 0), coalesce(sum(payable_share_paise), 0) into prior_c, prior_p, prior_s from order_refunds where order_id = o.id;
  if completes and refund = maxr then
    comm := (select commission_paise from order_settlements where order_id = o.id) - prior_c; promo := o.platform_discount_paise - prior_p; pay := o.payout_paise - prior_s;
  else
    ratio := refund::numeric / nullif(r.max_refund_paise, 0);
    comm := round(comm_full * ratio); promo := round(promo_full * ratio); pay := refund + promo - comm;
  end if;
  if pay < 0 or comm < 0 or promo < 0 then raise exception 'refund_split_invalid'; end if;
  ev := 'evt_return_' || r.id;
  insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
    (ev, 'refund', 'gateway_clearing', 0, refund, o.id, o.vendor_id, 'return ' || r.id),
    (ev, 'refund', 'seller_payable:' || o.vendor_id, pay, 0, o.id, o.vendor_id, 'return ' || r.id);
  if comm > 0 then insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values (ev, 'refund', 'platform_commission', comm, 0, o.id, o.vendor_id, 'return ' || r.id); end if;
  if promo > 0 then insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values (ev, 'refund', 'platform_promo_expense', 0, promo, o.id, o.vendor_id, 'return ' || r.id); end if;
  insert into order_refunds (id, order_id, return_id, amount_paise, payable_share_paise, commission_share_paise, promo_share_paise) values (rid, o.id, r.id, refund, pay, comm, promo);
  if coalesce(p_restock, false) then
    perform set_config('app.stock_reason', 'return_restock', true); perform set_config('app.stock_order', o.id::text, true);
    update products p set stock = p.stock + x.qty from (select i.product_id, i.variant_id, ri.qty from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) x where p.id = x.product_id and x.variant_id is null;
    update product_variants v set stock = v.stock + x.qty from (select i.variant_id, ri.qty from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) x where v.id = x.variant_id;
    perform set_config('app.stock_reason', '', true); perform set_config('app.stock_order', '', true);
  end if;
  update orders set refunded_paise = refunded_paise + refund, status = case when completes and refund = maxr then 'refunded'::order_status else status end where id = o.id;
  if completes and refund = maxr then insert into order_events (order_id, status, note) values (o.id, 'refunded', 'All items returned; refund issued'); end if;
  update return_requests set status = 'refunded', inspection = p_inspection, received_at = now(), refund_paise = refund, refund_note = note, restock = coalesce(p_restock, false), updated_at = now() where id = r.id;
  insert into return_events (return_id, status, note, actor) values (r.id, 'refunded', 'Received and inspected: ' || p_inspection || '. Refund recorded.' || coalesce(' ' || note, ''), auth.uid());
  perform return_note(r.buyer_id, r.order_id, 'Your refund was recorded', 'Your return was received. Refund: ₹' || to_char(refund / 100.0, 'FM999,999,990.00') || '. It goes back to your original payment method.');
  insert into audit_log (actor, action, target) values (auth.uid(), 'return_refunded:' || refund, r.id::text);
  return refund;
end $$;

-- The administrator tells Bazaar the payment provider has returned the money (or that this was a simulated test refund).
create or replace function admin_confirm_refund_provider(p_refund uuid, p_mode text, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare ref text := nullif(trim(coalesce(p_ref, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if p_mode not in ('confirmed', 'simulated') then raise exception 'bad_mode'; end if;
  if ref is null then raise exception 'reference_required'; end if;
  update order_refunds set provider_status = p_mode, provider_ref = ref, confirmed_by = auth.uid(), confirmed_at = now() where id = p_refund and provider_status = 'pending_provider';
  if not found then raise exception 'wrong_state'; end if;
  insert into audit_log (actor, action, target) values (auth.uid(), 'refund_provider_' || p_mode, p_refund::text);
end $$;

revoke execute on function customer_return_options(uuid), customer_return_request(uuid, jsonb, text, text), customer_return_media_add(uuid, bytea, text), return_decide(uuid, text, text),
  customer_return_cancel(uuid), customer_return_ship(uuid, text, text), return_receive(uuid, text, boolean, bigint, text), admin_confirm_refund_provider(uuid, text, text) from public, anon;
grant execute on function customer_return_options(uuid), customer_return_request(uuid, jsonb, text, text), customer_return_media_add(uuid, bytea, text), return_decide(uuid, text, text),
  customer_return_cancel(uuid), customer_return_ship(uuid, text, text), return_receive(uuid, text, boolean, bigint, text), admin_confirm_refund_provider(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- reconciliation: refunds, partial refunds and the shop's payable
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
  select count(*) into n from orders o where exists (select 1 from order_refunds r where r.order_id = o.id) and (select sum(amount_paise) from order_refunds r where r.order_id = o.id) <> o.refunded_paise;
  checks := checks || jsonb_build_object('check', 'Item-level refund records add up to what each order refunded', 'bad', n);
  select count(*) into n from orders o where o.platform_discount_paise > 0 and exists (select 1 from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured')
    and (select coalesce(sum(debit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured' and l.account = 'platform_promo_expense') <> o.platform_discount_paise;
  checks := checks || jsonb_build_object('check', 'Platform-funded discounts are booked as promotional expense', 'bad', n);
  select count(*) into n from coupon_redemptions r join order_groups g on g.id = r.group_id where (r.discount_paise <> g.discount_paise)
     or (g.status = 'paid' and r.status <> 'applied') or (g.status in ('failed', 'expired') and r.status <> 'released');
  checks := checks || jsonb_build_object('check', 'Coupon redemptions agree with their checkouts', 'bad', n);
  select count(*) into n from vendors v where
    (select coalesce(sum(credit_paise - debit_paise), 0) from ledger_entries l where l.account = 'seller_payable:' || v.id) <>
    (select coalesce(sum(order_payable(o.id)), 0) from orders o where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not o.settled and o.refunded_paise < o.gross_paise + 1);
  checks := checks || jsonb_build_object('check', 'Each shop''s payable balance equals its unsettled paid orders, after refunds', 'bad', n);
  select count(*) into n from settlements s where s.status = 'paid' and (select coalesce(sum(debit_paise), 0) from ledger_entries l join settlement_orders so on so.order_id = l.order_id where so.settlement_id = s.id and l.event_type = 'payout' and l.account like 'seller_payable:%') <> s.amount_paise;
  checks := checks || jsonb_build_object('check', 'Paid settlements are fully booked in the ledger', 'bad', n);
  select count(*) into n from settlements s where s.status in ('pending_approval', 'approved') and exists (select 1 from settlement_orders so join orders o on o.id = so.order_id where so.settlement_id = s.id and (o.settled or o.status <> 'delivered'));
  checks := checks || jsonb_build_object('check', 'Open settlements only contain orders that are still payable', 'bad', n);
  return jsonb_build_object('as_of', now(), 'checks', checks);
end $$;

-- Admin lists: returns and refunds.
create or replace function admin_returns_page(p_status text default null, p_page int default 1, p_size int default 25) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_size, 25), 1), 100); off int := (greatest(coalesce(p_page, 1), 1) - 1) * lim;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return jsonb_build_object('total', (select count(*) from return_requests where p_status is null or status::text = p_status),
    'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
      select r.id, r.order_id, r.status::text as status, r.reason, r.details, r.created_at, r.max_refund_paise::float8 as max_refund, r.refund_paise::float8 as refund, r.decision_note, r.carrier, r.tracking, r.inspection,
             v.name as shop, g.customer_name,
             (select string_agg(ri.qty || ' × ' || i.title, ', ') from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) as items,
             (select count(*)::int from return_media m where m.return_id = r.id) as photos
        from return_requests r join vendors v on v.id = r.vendor_id join orders o on o.id = r.order_id join order_groups g on g.id = o.group_id
       where p_status is null or r.status::text = p_status order by r.created_at desc limit lim offset off) x), '[]'::jsonb));
end $$;
create or replace function admin_refunds_page(p_page int default 1) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := 50; off int := (greatest(coalesce(p_page, 1), 1) - 1) * lim;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return jsonb_build_object('total', (select count(*) from order_refunds),
    'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
      select f.id, f.order_id, f.return_id, f.amount_paise::float8 as amount, f.commission_share_paise::float8 as commission_share, f.payable_share_paise::float8 as payable_share, f.promo_share_paise::float8 as promo_share,
             f.provider_status, f.provider_ref, f.created_at, v.name as shop
        from order_refunds f join orders o on o.id = f.order_id join vendors v on v.id = o.vendor_id order by f.created_at desc limit lim offset off) x), '[]'::jsonb));
end $$;
-- A shop's returns: the customer's first name and city only.
create or replace function seller_returns_overview(p_vendor uuid, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, false);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select r.id, r.order_id, r.status::text as status, r.reason, r.details, r.created_at, r.max_refund_paise::float8 as max_refund, r.refund_paise::float8 as refund, r.decision_note, r.carrier, r.tracking, r.inspection, r.refund_note,
             split_part(coalesce(g.customer_name, 'Customer'), ' ', 1) as customer, g.city,
             (select string_agg(ri.qty || ' × ' || i.title, ', ') from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) as items,
             (select coalesce(jsonb_agg(m.id order by m.created_at), '[]'::jsonb) from return_media m where m.return_id = r.id) as photos
        from return_requests r join orders o on o.id = r.order_id join order_groups g on g.id = o.group_id
       where r.vendor_id = p_vendor and (p_status is null or r.status::text = p_status) limit 200) x), '[]'::jsonb);
end $$;
revoke execute on function admin_returns_page(text, int, int), admin_refunds_page(int), seller_returns_overview(uuid, text) from public, anon;
grant execute on function admin_returns_page(text, int, int), admin_refunds_page(int), seller_returns_overview(uuid, text) to authenticated;
