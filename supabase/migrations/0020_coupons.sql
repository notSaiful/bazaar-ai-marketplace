-- 0020: Coupons and promotions, with one pricing function shared by the cart preview and the checkout. Local only until the hosted project is confirmed.
--
-- Rules (explicit, so cart, checkout, payment and refund cannot disagree):
--   * One coupon per checkout (no stacking). A platform coupon is funded by the platform; a seller coupon only discounts that seller's items and is funded by that seller.
--   * A discount is allocated to the eligible LINES in proportion to their value (largest remainder, to the paisa). orders.gross_paise is what the customer pays for that seller's order.
--   * Seller-funded: commission is charged on the discounted price, so the seller bears the discount.
--   * Platform-funded: commission is charged on the full price, the seller still receives payout = full price - commission, and the platform books the discount as
--     promotional expense (ledger account platform_promo_expense). gross + platform_discount - commission = payout.
--   * Redemptions are reserved when the checkout is created (under a row lock on the coupon, so limits cannot be exceeded), applied when payment is captured,
--     and released when the checkout fails or expires. Replaying an idempotent checkout never redeems twice.

alter table orders add column platform_discount_paise bigint not null default 0 check (platform_discount_paise >= 0);
alter table orders add column discount_paise bigint not null default 0 check (discount_paise >= 0);
alter table order_items add column discount_paise bigint not null default 0 check (discount_paise >= 0);
alter table order_groups add column coupon_code text;
alter table order_groups add column discount_paise bigint not null default 0;

do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'orders'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%payout_paise%' and conname not like '%platform%' loop
    execute format('alter table orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table orders add constraint orders_split_balances check (gross_paise + platform_discount_paise - commission_paise = payout_paise);

create table coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{4,20}$'),
  title text not null check (char_length(title) between 3 and 80),
  kind text not null check (kind in ('percent', 'fixed')),
  value int not null check (value > 0),                          -- percent: basis points (1000 = 10%); fixed: paise
  min_order_paise bigint not null default 0 check (min_order_paise >= 0),
  max_discount_paise bigint check (max_discount_paise > 0),      -- cap for percent coupons
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  total_limit int check (total_limit > 0),
  per_customer_limit int not null default 1 check (per_customer_limit > 0),
  scope text not null check (scope in ('platform', 'seller')),
  vendor_id uuid references vendors on delete cascade,
  categories text[] not null default '{}',
  product_ids uuid[] not null default '{}',
  active boolean not null default true,
  created_by uuid, created_at timestamptz not null default now(),
  check ((scope = 'seller') = (vendor_id is not null)),
  check (kind <> 'percent' or value between 100 and 9000),
  check (ends_at is null or ends_at > starts_at)
);
create table coupon_redemptions (
  id bigint generated always as identity primary key,
  coupon_id uuid not null references coupons,
  group_id uuid not null references order_groups,
  user_id uuid,
  discount_paise bigint not null check (discount_paise > 0),
  status text not null default 'reserved' check (status in ('reserved', 'applied', 'released')),
  created_at timestamptz not null default now(),
  unique (coupon_id, group_id)
);
create index coupon_redemptions_coupon_idx on coupon_redemptions (coupon_id, status);
create index coupon_redemptions_user_idx on coupon_redemptions (coupon_id, user_id, status);

alter table coupons enable row level security;
alter table coupon_redemptions enable row level security;
create policy coupons_read on coupons for select using (app_role() = 'admin' or (scope = 'seller' and vendor_id in (select my_vendor_ids())));
create policy coupon_redemptions_read on coupon_redemptions for select using (app_role() = 'admin' or exists (select 1 from coupons c where c.id = coupon_id and c.vendor_id in (select my_vendor_ids())));
revoke all on coupons, coupon_redemptions from anon, authenticated;
grant select on coupons, coupon_redemptions to authenticated;

-- ---------------------------------------------------------------- management (administrators: platform coupons; shop owners and managers: their own)
create or replace function coupon_save(p_vendor uuid, p_coupon uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c coupons; cid uuid; errs jsonb := '{}'; v_code text; v_title text; v_kind text; v_value int; v_min bigint; v_max bigint; v_start timestamptz; v_end timestamptz;
  v_total int; v_per int; v_cats text[]; v_prods uuid[]; v_vendor uuid; v_scope text;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if p_coupon is not null then
    select * into c from coupons where id = p_coupon for update;
    if not found then raise exception 'coupon_not_found'; end if;
    v_vendor := c.vendor_id; v_scope := c.scope;
  else
    v_vendor := p_vendor; v_scope := case when p_vendor is null then 'platform' else 'seller' end;
  end if;
  if v_scope = 'platform' then
    if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  else
    perform seller_require_shop(v_vendor, true);
  end if;
  v_code := upper(trim(coalesce(p_data->>'code', c.code, '')));
  v_title := trim(coalesce(p_data->>'title', c.title, ''));
  v_kind := coalesce(p_data->>'kind', c.kind, 'percent');
  v_value := coalesce(nullif(p_data->>'value', '')::int, c.value);
  v_min := coalesce(nullif(p_data->>'min_order_paise', '')::bigint, c.min_order_paise, 0);
  v_max := case when p_data ? 'max_discount_paise' then nullif(p_data->>'max_discount_paise', '')::bigint else c.max_discount_paise end;
  v_start := coalesce(nullif(p_data->>'starts_at', '')::timestamptz, c.starts_at, now());
  v_end := case when p_data ? 'ends_at' then nullif(p_data->>'ends_at', '')::timestamptz else c.ends_at end;
  v_total := case when p_data ? 'total_limit' then nullif(p_data->>'total_limit', '')::int else c.total_limit end;
  v_per := coalesce(nullif(p_data->>'per_customer_limit', '')::int, c.per_customer_limit, 1);
  v_cats := case when p_data ? 'categories' then coalesce((select array_agg(x) from jsonb_array_elements_text(p_data->'categories') x), '{}') else coalesce(c.categories, '{}') end;
  v_prods := case when p_data ? 'product_ids' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_data->'product_ids') x), '{}') else coalesce(c.product_ids, '{}') end;
  if v_code !~ '^[A-Z0-9]{4,20}$' then errs := errs || jsonb_build_object('code', 'Use 4 to 20 letters and digits, no spaces.'); end if;
  if exists (select 1 from coupons where code = v_code and id is distinct from p_coupon) then errs := errs || jsonb_build_object('code', 'That code is already in use.'); end if;
  if char_length(v_title) < 3 or char_length(v_title) > 80 then errs := errs || jsonb_build_object('title', 'Give the offer a name of 3 to 80 characters.'); end if;
  if v_kind not in ('percent', 'fixed') then errs := errs || jsonb_build_object('kind', 'Choose percentage or fixed amount.'); end if;
  if v_kind = 'percent' and (v_value is null or v_value < 100 or v_value > 9000) then errs := errs || jsonb_build_object('value', 'A percentage discount is between 1% and 90%.'); end if;
  if v_kind = 'fixed' and (v_value is null or v_value <= 0) then errs := errs || jsonb_build_object('value', 'Enter an amount above zero.'); end if;
  if v_max is not null and v_max <= 0 then errs := errs || jsonb_build_object('max_discount_paise', 'The maximum discount must be above zero.'); end if;
  if v_end is not null and v_end <= v_start then errs := errs || jsonb_build_object('ends_at', 'The end must be after the start.'); end if;
  if v_total is not null and v_total <= 0 then errs := errs || jsonb_build_object('total_limit', 'The total limit must be at least 1.'); end if;
  if v_per < 1 then errs := errs || jsonb_build_object('per_customer_limit', 'Each customer can use it at least once.'); end if;
  if exists (select 1 from unnest(v_cats) x where not exists (select 1 from categories where slug = x)) then errs := errs || jsonb_build_object('categories', 'Choose categories from the list.'); end if;
  if v_scope = 'seller' and exists (select 1 from unnest(v_prods) x where not exists (select 1 from products where id = x and vendor_id = v_vendor)) then errs := errs || jsonb_build_object('product_ids', 'You can only include your own products.'); end if;
  if v_scope = 'platform' and exists (select 1 from unnest(v_prods) x where not exists (select 1 from products where id = x)) then errs := errs || jsonb_build_object('product_ids', 'Unknown product.'); end if;
  perform raise_validation(errs);
  if p_coupon is null then
    insert into coupons (code, title, kind, value, min_order_paise, max_discount_paise, starts_at, ends_at, total_limit, per_customer_limit, scope, vendor_id, categories, product_ids, created_by)
      values (v_code, v_title, v_kind, v_value, v_min, v_max, v_start, v_end, v_total, v_per, v_scope, v_vendor, v_cats, v_prods, auth.uid()) returning id into cid;
  else
    cid := c.id;
    update coupons set code = v_code, title = v_title, kind = v_kind, value = v_value, min_order_paise = v_min, max_discount_paise = v_max, starts_at = v_start, ends_at = v_end,
      total_limit = v_total, per_customer_limit = v_per, categories = v_cats, product_ids = v_prods where id = cid;
  end if;
  insert into audit_log (actor, action, target) values (auth.uid(), 'coupon_saved:' || v_code, cid::text);
  return cid;
end $$;

create or replace function coupon_set_active(p_coupon uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c coupons;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into c from coupons where id = p_coupon for update;
  if not found then raise exception 'coupon_not_found'; end if;
  if c.scope = 'platform' then if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  else perform seller_require_shop(c.vendor_id, true); end if;
  update coupons set active = p_active where id = p_coupon;
  insert into audit_log (actor, action, target) values (auth.uid(), 'coupon_' || case when p_active then 'activated:' else 'deactivated:' end || c.code, p_coupon::text);
end $$;
revoke execute on function coupon_save(uuid, uuid, jsonb), coupon_set_active(uuid, boolean) from public, anon;
grant execute on function coupon_save(uuid, uuid, jsonb), coupon_set_active(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- pricing shared by the cart preview and checkout
-- Prices the requested lines from the live catalogue (the browser never supplies prices) and includes what the discount allocation needs.
create or replace function price_cart_lines(p_reqs jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('product_id', id, 'variant_id', variant_id, 'sku', sku, 'label', label, 'vendor_id', vendor_id, 'category', category,
           'title', title || coalesce(' (' || nullif(label, '') || ')', ''), 'unit', price, 'qty', least(want, stock), 'bps', commission_bps) order by vendor_id, id, variant_id nulls first), '[]'::jsonb)
    from (
    select p.id, pv.id as variant_id, coalesce(pv.sku, p.sku) as sku, pv.label, p.vendor_id, p.title, p.category,
           case when pv.id is null then p.price_paise else pv.price_paise end as price,
           case when pv.id is null then p.stock else pv.stock end as stock, commission_bps_for(v.id, p.category, now()) as commission_bps, (r->>'qty')::int as want
      from jsonb_array_elements(p_reqs) r
      join products p on p.id = (r->>'product_id')::uuid
      join vendors v on v.id = p.vendor_id
      left join product_variants pv on pv.id = nullif(r->>'variant_id', '')::uuid and pv.product_id = p.id and pv.status = 'active'
     where p.status = 'live' and v.status = 'active'
       and ((p.has_variants and pv.id is not null) or (not p.has_variants and r->>'variant_id' is null))
       and (case when pv.id is null then p.stock else pv.stock end) > 0) q
$$;
revoke execute on function price_cart_lines(jsonb) from public, anon, authenticated;

-- Validates the coupon for this buyer and returns the discount per line (same order as p_lines). Raises a stable error code when it cannot apply.
-- p_lock takes a row lock on the coupon so that limits are enforced even under concurrent checkouts.
create or replace function coupon_discounts(p_lines jsonb, p_code text, p_buyer uuid, p_lock boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c coupons; elig bigint := 0; cart_total bigint := 0; total bigint; used int; used_by int; ds bigint[]; n int; i int; rest bigint; shares bigint[]; rem numeric[]; line_total bigint[]; ok boolean[]; best int;
begin
  if p_lock then select * into c from coupons where code = upper(trim(coalesce(p_code, ''))) for update;
  else select * into c from coupons where code = upper(trim(coalesce(p_code, ''))); end if;
  if not found then raise exception 'coupon_not_found'; end if;
  if not c.active then raise exception 'coupon_inactive'; end if;
  if c.starts_at > now() then raise exception 'coupon_not_started'; end if;
  if c.ends_at is not null and c.ends_at <= now() then raise exception 'coupon_expired'; end if;
  if c.total_limit is not null then
    select count(*) into used from coupon_redemptions where coupon_id = c.id and status in ('reserved', 'applied');
    if used >= c.total_limit then raise exception 'coupon_exhausted'; end if;
  end if;
  if p_buyer is not null then
    select count(*) into used_by from coupon_redemptions where coupon_id = c.id and user_id = p_buyer and status in ('reserved', 'applied');
    if used_by >= c.per_customer_limit then raise exception 'coupon_user_limit'; end if;
  end if;
  n := jsonb_array_length(p_lines);
  line_total := array_fill(0::bigint, array[greatest(n, 1)]); ok := array_fill(false, array[greatest(n, 1)]);
  for i in 0 .. n - 1 loop
    line_total[i + 1] := (p_lines->i->>'unit')::bigint * (p_lines->i->>'qty')::int;
    cart_total := cart_total + line_total[i + 1];
    ok[i + 1] := (c.scope = 'platform' or (p_lines->i->>'vendor_id')::uuid = c.vendor_id)
             and (cardinality(c.categories) = 0 or (p_lines->i->>'category') = any (c.categories))
             and (cardinality(c.product_ids) = 0 or (p_lines->i->>'product_id')::uuid = any (c.product_ids));
    if ok[i + 1] then elig := elig + line_total[i + 1]; end if;
  end loop;
  if elig = 0 then raise exception 'coupon_not_applicable'; end if;
  if elig < c.min_order_paise then raise exception 'coupon_min_order:%', c.min_order_paise; end if;
  total := case when c.kind = 'percent' then (elig * c.value) / 10000 else least(c.value::bigint, elig) end;
  if c.max_discount_paise is not null then total := least(total, c.max_discount_paise); end if;
  total := least(total, elig, cart_total - 100);                   -- a checkout is never free: the customer pays at least one rupee, so the payment provider always has an amount
  if total <= 0 then raise exception 'coupon_not_applicable'; end if;
  -- Proportional shares with the largest-remainder rule so the lines add up to exactly the discount.
  shares := array_fill(0::bigint, array[greatest(n, 1)]); rem := array_fill(0::numeric, array[greatest(n, 1)]); rest := total;
  for i in 1 .. n loop
    if ok[i] then shares[i] := (total * line_total[i]) / elig; rem[i] := (total::numeric * line_total[i]) / elig - shares[i]; rest := rest - shares[i]; end if;
  end loop;
  while rest > 0 loop
    best := 0;
    for i in 1 .. n loop if ok[i] and (best = 0 or rem[i] > rem[best]) then best := i; end if; end loop;
    shares[best] := shares[best] + 1; rem[best] := -1; rest := rest - 1;
  end loop;
  ds := shares;
  return jsonb_build_object('coupon_id', c.id, 'code', c.code, 'title', c.title, 'funded_by', case when c.scope = 'platform' then 'platform' else 'seller' end, 'total', total,
    'discounts', (select coalesce(jsonb_agg(ds[g]), '[]'::jsonb) from generate_series(1, n) g));
end $$;
revoke execute on function coupon_discounts(jsonb, text, uuid, boolean) from public, anon, authenticated;

-- The cart's view of a coupon: the same functions the checkout uses, without reserving anything.
create or replace function coupon_preview(p_lines jsonb, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare reqs jsonb; priced jsonb; res jsonb;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'variant_id', variant_id, 'qty', qty)), '[]'::jsonb) into reqs from (
    select (e->>'product_id')::uuid as product_id, nullif(e->>'variant_id', '')::uuid as variant_id, sum(greatest(1, coalesce((e->>'qty')::int, 1)))::int as qty
      from jsonb_array_elements(p_lines) e group by 1, 2) r;
  priced := price_cart_lines(reqs);
  if jsonb_array_length(priced) = 0 then raise exception 'cart_empty'; end if;
  res := coupon_discounts(priced, p_code, auth.uid(), false);
  return res || jsonb_build_object('subtotal', (select sum((x->>'unit')::bigint * (x->>'qty')::int) from jsonb_array_elements(priced) x),
    'per_vendor', (select coalesce(jsonb_object_agg(vid, d), '{}'::jsonb) from (
        select (priced->i->>'vendor_id') as vid, sum((res->'discounts'->>i)::bigint) as d from generate_series(0, jsonb_array_length(priced) - 1) i group by 1) t));
end $$;
revoke execute on function coupon_preview(jsonb, text) from public, anon;
grant execute on function coupon_preview(jsonb, text) to authenticated;

-- ---------------------------------------------------------------- checkout with a coupon
drop function if exists create_checkout(jsonb, jsonb, text);
create or replace function create_checkout(p_buyer jsonb, p_lines jsonb, p_idempotency_key text default null, p_coupon text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g uuid := gen_random_uuid(); buyer uuid := nullif(p_buyer->>'buyer_id', '')::uuid;
  prior jsonb; lines jsonb; reqs jsonb; total bigint; vid uuid; o_id uuid; res jsonb; cp jsonb; funded text; ds jsonb; d bigint; i int; line jsonb; net bigint; cm bigint;
  o_gross bigint; o_comm bigint; o_disc bigint; coupon_total bigint := 0;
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

  lines := price_cart_lines(reqs);
  if jsonb_array_length(lines) = 0 then raise exception 'cart_empty'; end if;

  if nullif(trim(coalesce(p_coupon, '')), '') is not null then
    if buyer is null then raise exception 'sign_in_required'; end if;
    cp := coupon_discounts(lines, p_coupon, buyer, true);        -- locks the coupon row until this transaction ends
    ds := cp->'discounts'; funded := cp->>'funded_by'; coupon_total := (cp->>'total')::bigint;
  else
    ds := null; funded := null;
  end if;

  select sum((x->>'unit')::bigint * (x->>'qty')::int) into total from jsonb_array_elements(lines) x;
  total := total - coupon_total;
  insert into order_groups (id, buyer_id, customer_name, phone, address, city, pincode, total_paise, source, expires_at, coupon_code, discount_paise)
    values (g, buyer, trim(p_buyer->>'name'), p_buyer->>'phone', trim(p_buyer->>'address'),
            p_buyer->>'city', p_buyer->>'pincode', total, coalesce(p_buyer->>'source', 'web'), now() + interval '10 minutes', case when ds is not null then cp->>'code' end, coupon_total);

  for vid in select distinct (x->>'vendor_id')::uuid from jsonb_array_elements(lines) x order by 1 loop
    o_id := gen_random_uuid(); o_gross := 0; o_comm := 0; o_disc := 0;
    -- first pass: totals for this seller's order
    for i in 0 .. jsonb_array_length(lines) - 1 loop
      line := lines->i;
      if (line->>'vendor_id')::uuid <> vid then continue; end if;
      d := case when ds is null then 0 else (ds->>i)::bigint end;
      net := (line->>'unit')::bigint * (line->>'qty')::int - d;
      cm := ((case when funded = 'seller' then net else (line->>'unit')::bigint * (line->>'qty')::int end) * (line->>'bps')::int + 5000) / 10000;
      o_gross := o_gross + net; o_comm := o_comm + cm; o_disc := o_disc + d;
    end loop;
    insert into orders (id, group_id, vendor_id, gross_paise, commission_paise, payout_paise, discount_paise, platform_discount_paise)
      values (o_id, g, vid, o_gross, o_comm, o_gross + case when funded = 'platform' then o_disc else 0 end - o_comm, o_disc, case when funded = 'platform' then o_disc else 0 end);
    for i in 0 .. jsonb_array_length(lines) - 1 loop
      line := lines->i;
      if (line->>'vendor_id')::uuid <> vid then continue; end if;
      d := case when ds is null then 0 else (ds->>i)::bigint end;
      net := (line->>'unit')::bigint * (line->>'qty')::int - d;
      cm := ((case when funded = 'seller' then net else (line->>'unit')::bigint * (line->>'qty')::int end) * (line->>'bps')::int + 5000) / 10000;
      insert into order_items (order_id, product_id, variant_id, sku, variant_label, title, qty, unit_price_paise, line_total_paise, commission_bps, commission_paise, discount_paise)
        values (o_id, (line->>'product_id')::uuid, nullif(line->>'variant_id', '')::uuid, line->>'sku', line->>'label', line->>'title', (line->>'qty')::int, (line->>'unit')::bigint,
                (line->>'unit')::bigint * (line->>'qty')::int, (line->>'bps')::int, cm, d);
    end loop;
    insert into order_events (order_id, status, note) values (o_id, 'pending_payment', 'Awaiting payment');
    perform set_config('app.stock_reason', 'sale_reserved', true); perform set_config('app.stock_order', o_id::text, true);
    update products p set stock = p.stock - (x->>'qty')::int from jsonb_array_elements(lines) x
      where p.id = (x->>'product_id')::uuid and x->>'variant_id' is null and (x->>'vendor_id')::uuid = vid;
    update product_variants pv set stock = pv.stock - (x->>'qty')::int from jsonb_array_elements(lines) x
      where pv.id = nullif(x->>'variant_id', '')::uuid and (x->>'vendor_id')::uuid = vid;
    perform set_config('app.stock_reason', '', true); perform set_config('app.stock_order', '', true);
  end loop;

  if ds is not null then
    insert into coupon_redemptions (coupon_id, group_id, user_id, discount_paise) values ((cp->>'coupon_id')::uuid, g, buyer, coupon_total);
  end if;

  select jsonb_build_object('group_id', g, 'total', total, 'discount', coupon_total, 'coupon', cp->>'code', 'orders', (
    select jsonb_agg(jsonb_build_object('id', o.id, 'vendor_id', o.vendor_id, 'gross', o.gross_paise,
             'commission', o.commission_paise, 'payout', o.payout_paise, 'discount', o.discount_paise) order by o.vendor_id)
    from orders o where o.group_id = g)) into res;
  if p_idempotency_key is not null then
    insert into idempotency_keys (scope, key, response) values ('checkout', p_idempotency_key, res);
  end if;
  return res;
end $$;
revoke execute on function create_checkout(jsonb, jsonb, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- redemption lifecycle follows the checkout
create or replace function coupon_redemption_follows_group() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' then update coupon_redemptions set status = 'applied' where group_id = new.id and status = 'reserved';
  elsif new.status in ('failed', 'expired') then update coupon_redemptions set status = 'released' where group_id = new.id and status = 'reserved'; end if;
  return null;
end $$;
create trigger order_groups_coupon after update of status on order_groups for each row when (old.status is distinct from new.status) execute function coupon_redemption_follows_group();

-- ---------------------------------------------------------------- the platform's promotional expense is booked with the payment and reversed with a refund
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
    if o.platform_discount_paise > 0 then
      insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo)
        values (ev, 'payment_captured', 'platform_promo_expense', o.platform_discount_paise, 0, o.id, o.vendor_id, p_payment);
    end if;
  end loop;
  return true;
end $$;

create or replace function refund_order_core(p_order uuid, p_final order_status, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ev text;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status not in ('placed','accepted','packed','shipped','delivered') then raise exception 'not_refundable'; end if;
  if o.refunded_paise > 0 then raise exception 'partially_refunded_use_returns'; end if;
  ev := 'evt_refund_' || o.id;
  insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
    (ev, 'refund', 'seller_payable:' || o.vendor_id, o.payout_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'platform_commission', o.commission_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'gateway_clearing', 0, o.gross_paise, o.id, o.vendor_id, 'refund');
  if o.platform_discount_paise > 0 then
    insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo)
      values (ev, 'refund', 'platform_promo_expense', 0, o.platform_discount_paise, o.id, o.vendor_id, 'refund');
  end if;
  if o.status in ('placed','accepted','packed') then
    perform restock_orders(array[o.id], case when p_final = 'cancelled' then 'order_cancelled' else 'order_refunded' end);
  end if;
  update orders set status = p_final, refunded_paise = gross_paise where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, p_final, p_note);
end $$;

-- Redemption history for the people who may see it.
create or replace function coupon_overview(p_vendor uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if p_vendor is null then if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  else perform seller_require_shop(p_vendor, false); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
    select c.id, c.code, c.title, c.kind, c.value, c.min_order_paise::float8 as min_order, c.max_discount_paise::float8 as max_discount, c.starts_at, c.ends_at, c.total_limit, c.per_customer_limit,
           c.scope, c.vendor_id, c.categories, cardinality(c.product_ids) as product_count, c.active, c.created_at,
           (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and r.status in ('reserved', 'applied')) as redemptions,
           (select coalesce(sum(r.discount_paise), 0)::float8 from coupon_redemptions r where r.coupon_id = c.id and r.status = 'applied') as discount_given,
           (select coalesce(jsonb_agg(jsonb_build_object('group', left(r.group_id::text, 8), 'discount', r.discount_paise::float8, 'status', r.status, 'at', r.created_at) order by r.id desc), '[]'::jsonb)
              from (select * from coupon_redemptions where coupon_id = c.id order by id desc limit 8) r) as recent
      from coupons c where (p_vendor is null and c.scope = 'platform') or (p_vendor is not null and c.vendor_id = p_vendor)) x);
end $$;
revoke execute on function coupon_overview(uuid) from public, anon;
grant execute on function coupon_overview(uuid) to authenticated;

-- ---------------------------------------------------------------- reconciliation learns about discounts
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
  select count(*) into n from orders o where o.platform_discount_paise > 0 and exists (select 1 from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured')
    and (select coalesce(sum(debit_paise), 0) from ledger_entries l where l.order_id = o.id and l.event_type = 'payment_captured' and l.account = 'platform_promo_expense') <> o.platform_discount_paise;
  checks := checks || jsonb_build_object('check', 'Platform-funded discounts are booked as promotional expense', 'bad', n);
  select count(*) into n from coupon_redemptions r join order_groups g on g.id = r.group_id where (r.discount_paise <> g.discount_paise)
     or (g.status = 'paid' and r.status <> 'applied') or (g.status in ('failed', 'expired') and r.status <> 'released');
  checks := checks || jsonb_build_object('check', 'Coupon redemptions agree with their checkouts', 'bad', n);
  select count(*) into n from vendors v where
    (select coalesce(sum(credit_paise - debit_paise), 0) from ledger_entries l where l.account = 'seller_payable:' || v.id) <>
    (select coalesce(sum(os.payout_paise), 0) from orders o join order_settlements os on os.order_id = o.id where o.vendor_id = v.id and o.status in ('placed', 'accepted', 'packed', 'shipped', 'delivered') and not o.settled and o.refunded_paise = 0);
  checks := checks || jsonb_build_object('check', 'Each shop''s payable balance equals its unsettled paid orders', 'bad', n);
  select count(*) into n from settlements s where s.status = 'paid' and (select coalesce(sum(debit_paise), 0) from ledger_entries l join settlement_orders so on so.order_id = l.order_id where so.settlement_id = s.id and l.event_type = 'payout' and l.account like 'seller_payable:%') <> s.amount_paise;
  checks := checks || jsonb_build_object('check', 'Paid settlements are fully booked in the ledger', 'bad', n);
  select count(*) into n from settlements s where s.status in ('pending_approval', 'approved') and exists (select 1 from settlement_orders so join orders o on o.id = so.order_id where so.settlement_id = s.id and (o.settled or o.status <> 'delivered'));
  checks := checks || jsonb_build_object('check', 'Open settlements only contain orders that are still payable', 'bad', n);
  return jsonb_build_object('as_of', now(), 'checks', checks);
end $$;
