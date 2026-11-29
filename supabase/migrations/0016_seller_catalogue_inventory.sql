-- 0016: seller product management, variants and inventory (LOCAL/DEV ONLY until the hosted environment is confirmed).
--
-- Stock model.  A simple product keeps its stock on products.stock (unchanged, so every existing path keeps working).
-- A product WITH variants keeps stock per variant (product_variants.stock); products.stock is then the derived total.
-- "Available" is the stock column.  "Reserved" = held by unpaid checkouts (returns on expiry).  "Committed" = in paid orders
-- not yet shipped.  Every change to either stock column is written to the append-only stock_movements log by a trigger, so no
-- code path can change stock without leaving a record.  Lock order everywhere: the product row first, then its variants.
--
-- Writes: sellers use the functions below.  The direct-write policies from 0002 still exist (and still pass their tests); a
-- guard trigger makes them honour the marketplace approval setting and the moderation states.

-- ---------------------------------------------------------------- settings
create table marketplace_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table marketplace_settings enable row level security;
revoke all on marketplace_settings from anon, authenticated;
insert into marketplace_settings (key, value) values ('product_review_required', 'false'::jsonb);

create or replace function product_review_required() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from marketplace_settings where key = 'product_review_required'), false)
$$;
grant execute on function product_review_required() to anon, authenticated;

create or replace function setting_bool(p_key text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from marketplace_settings where key = p_key), false)
$$;
revoke execute on function setting_bool(text) from public, anon, authenticated;

create or replace function admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_role() <> 'admin' then raise exception 'admin_only'; end if;
  if p_key not in ('product_review_required') then raise exception 'unknown_setting'; end if;
  insert into marketplace_settings (key, value, updated_by) values (p_key, p_value, auth.uid())
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  insert into audit_log (actor, action, target) values (auth.uid(), 'setting:' || p_key, p_value::text);
end $$;
revoke execute on function admin_set_setting(text, jsonb) from public, anon;
grant execute on function admin_set_setting(text, jsonb) to authenticated;

-- ---------------------------------------------------------------- categories and brands
create table categories (
  slug text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  name text not null, name_hi text,
  parent_slug text references categories (slug),
  position int not null default 0,
  status text not null default 'active' check (status in ('active', 'hidden'))
);
create index categories_parent_idx on categories (parent_slug);
insert into categories (slug, name, name_hi, position) values
  ('apparel', 'Apparel', 'परिधान', 1), ('home', 'Home & Decor', 'घर और सजावट', 2), ('jewellery', 'Jewellery', 'आभूषण', 3),
  ('food', 'Food & Tea', 'खान-पान', 4), ('electronics', 'Electronics', 'इलेक्ट्रॉनिक्स', 5);
insert into categories (slug, name, parent_slug, position) values
  ('kurtas', 'Kurtas & tops', 'apparel', 1), ('sarees', 'Sarees', 'apparel', 2), ('shawls', 'Shawls & stoles', 'apparel', 3),
  ('decor', 'Decor & festive', 'home', 1), ('kitchen', 'Kitchen & dining', 'home', 2), ('lighting', 'Lighting', 'home', 3),
  ('earrings', 'Earrings', 'jewellery', 1), ('necklaces', 'Necklaces', 'jewellery', 2), ('bangles', 'Bangles & bracelets', 'jewellery', 3),
  ('tea', 'Tea', 'food', 1), ('spices', 'Spices & masalas', 'food', 2),
  ('audio', 'Audio', 'electronics', 1), ('accessories', 'Accessories & chargers', 'electronics', 2);
alter table categories enable row level security;
create policy categories_read on categories for select using (status = 'active' or app_role() = 'admin');
revoke all on categories from anon, authenticated;
grant select on categories to anon, authenticated;
-- Existing products keep working; a product's category must exist (checked by trigger so legacy rows are not rejected retroactively).

create table brands (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  status text not null default 'active' check (status in ('active', 'hidden')),
  created_by_vendor uuid references vendors on delete set null,
  created_at timestamptz not null default now()
);
create unique index brands_name_uq on brands (lower(name));
alter table brands enable row level security;
create policy brands_read on brands for select using (status = 'active' or app_role() = 'admin');
revoke all on brands from anon, authenticated;
grant select on brands to anon, authenticated;

-- ---------------------------------------------------------------- products: new columns
alter table products
  add column brand_id uuid references brands on delete set null,
  add column slug text,
  add column sku text,
  add column seo_title text check (char_length(seo_title) <= 70),
  add column seo_description text check (char_length(seo_description) <= 200),
  add column has_variants boolean not null default false,
  add column reorder_lead_days int not null default 7 check (reorder_lead_days between 0 and 180),
  add column submitted_at timestamptz;
create unique index products_vendor_slug_uq on products (vendor_id, slug) where slug is not null;
create unique index products_vendor_sku_uq on products (vendor_id, lower(sku)) where sku is not null;
grant select (brand_id, slug, sku, seo_title, seo_description, has_variants, reorder_lead_days, submitted_at) on products to anon, authenticated;

-- ---------------------------------------------------------------- variants
create table product_options (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  position int not null default 0
);
create unique index product_options_name_uq on product_options (product_id, lower(name));
create table product_option_values (
  id uuid primary key default gen_random_uuid(),
  option_id uuid not null references product_options on delete cascade,
  value text not null check (char_length(value) between 1 and 40),
  position int not null default 0
);
create unique index product_option_values_uq on product_option_values (option_id, lower(value));

create table product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  vendor_id uuid not null references vendors on delete cascade,
  sku text not null check (sku ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$'),
  options jsonb not null default '{}' check (jsonb_typeof(options) = 'object'),
  label text not null default '',
  price_paise bigint not null check (price_paise > 0),
  mrp_paise bigint not null check (mrp_paise >= price_paise),
  stock int not null default 0 check (stock >= 0),
  low_stock_threshold int check (low_stock_threshold is null or low_stock_threshold >= 0),
  status text not null default 'active' check (status in ('active', 'disabled')),
  barcode text check (char_length(barcode) <= 40),
  image text,                                         -- public URL of this variant's own photo (kept in step with product_media by trigger)
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, options)
);
create unique index product_variants_sku_uq on product_variants (vendor_id, lower(sku));
create index product_variants_product_idx on product_variants (product_id, position);

-- SKUs identify what a seller stocks, so one SKU can never name both a product and a variant (or two things) in a shop.
create or replace function check_sku_free() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'product_variants' then
    new.vendor_id := (select vendor_id from products where id = new.product_id);
    if exists (select 1 from products where vendor_id = new.vendor_id and lower(sku) = lower(new.sku)) then raise exception 'sku_in_use:%', new.sku; end if;
  elsif new.sku is not null then
    if exists (select 1 from product_variants where vendor_id = new.vendor_id and lower(sku) = lower(new.sku)) then raise exception 'sku_in_use:%', new.sku; end if;
  end if;
  return new;
end $$;
create trigger variants_sku_free before insert or update of sku on product_variants for each row execute function check_sku_free();
create trigger products_sku_free before insert or update of sku on products for each row execute function check_sku_free();
revoke execute on function check_sku_free() from public, anon, authenticated;

alter table product_options enable row level security;
alter table product_option_values enable row level security;
alter table product_variants enable row level security;
create policy product_options_read on product_options for select using (product_id in (select id from products));
create policy product_option_values_read on product_option_values for select using (option_id in (select id from product_options));
create policy product_variants_read on product_variants for select using (product_id in (select id from products));
revoke all on product_options, product_option_values, product_variants from anon, authenticated;
grant select on product_options, product_option_values, product_variants to anon, authenticated;

alter table order_items
  add column variant_id uuid references product_variants on delete set null,
  add column sku text, add column variant_label text;

-- ---------------------------------------------------------------- media (stored in PostgreSQL; a storage adapter can replace this)
create table product_media (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  product_id uuid not null references products on delete cascade,
  variant_id uuid references product_variants on delete set null,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  bytes bytea not null,
  size_bytes int not null check (size_bytes between 1 and 5242880),
  sha256 text not null,
  alt text check (char_length(alt) <= 200),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (product_id, sha256)
);
create index product_media_product_idx on product_media (product_id, position);
alter table product_media enable row level security;
create policy product_media_members on product_media for select using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
revoke all on product_media from anon, authenticated;
grant select (id, vendor_id, product_id, variant_id, content_type, size_bytes, sha256, alt, position, created_at) on product_media to authenticated;

create or replace function sync_product_images() returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid := coalesce(new.product_id, old.product_id);
begin
  update products set images = coalesce(array(select '/api/product-media/' || id from product_media where product_id = pid order by position, created_at, id), '{}'),
    updated_at = now() where id = pid;
  return null;
end $$;
create trigger product_media_sync after insert or delete or update of position on product_media for each row execute function sync_product_images();

-- A variant's own photo is public information (it is shown on the product page), so it is mirrored onto the variant row.
create or replace function sync_variant_images() returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid := coalesce(new.product_id, old.product_id);
begin
  update product_variants v set image = (select '/api/product-media/' || m.id from product_media m where m.variant_id = v.id order by m.position, m.created_at, m.id limit 1)
    where v.product_id = pid;
  return null;
end $$;
create trigger product_media_variant_sync after insert or delete or update of position, variant_id on product_media for each row execute function sync_variant_images();
revoke execute on function sync_variant_images() from public, anon, authenticated;
revoke execute on function sync_product_images() from public, anon, authenticated;

-- ---------------------------------------------------------------- the stock audit log
create table stock_movements (
  id bigint generated always as identity primary key,
  vendor_id uuid not null references vendors on delete cascade,
  product_id uuid not null,
  variant_id uuid,
  sku text,
  title text,
  delta int not null check (delta <> 0),
  balance int not null check (balance >= 0),
  reason text not null check (reason in ('initial', 'sale_reserved', 'reservation_released', 'order_cancelled', 'order_refunded', 'restock',
    'damage', 'shrinkage', 'correction', 'return_restock', 'adjustment', 'import', 'stock_added', 'converted_to_variants', 'variant_removed')),
  note text,
  order_id uuid,
  actor uuid,
  created_at timestamptz not null default now()
);
create index stock_movements_vendor_idx on stock_movements (vendor_id, id desc);
create index stock_movements_target_idx on stock_movements (product_id, variant_id, id desc);
alter table stock_movements enable row level security;
create policy stock_movements_members on stock_movements for select using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
revoke all on stock_movements from anon, authenticated;
grant select on stock_movements to authenticated;
create or replace function stock_movements_immutable() returns trigger language plpgsql as $$
begin raise exception 'stock_movements is append-only'; end $$;
create trigger stock_movements_no_change before update or delete on stock_movements for each row execute function stock_movements_immutable();

-- One trigger per stock column.  Reason and order come from transaction-local settings the stock functions set; direct client writes
-- are recorded as 'adjustment' with the signed-in user as actor.
create or replace function log_stock_change() returns trigger language plpgsql security definer set search_path = public as $$
declare
  d int; note text := nullif(current_setting('app.stock_note', true), ''); reason text := nullif(current_setting('app.stock_reason', true), ''); ord uuid := nullif(current_setting('app.stock_order', true), '')::uuid;
  pid uuid; vid uuid; vendor uuid; thr int; ttl text; code text;
begin
  if tg_table_name = 'products' then
    if new.has_variants then return null; end if;                   -- derived total, the variants carry the history
    pid := new.id; vid := null; vendor := new.vendor_id; thr := new.low_stock_threshold; ttl := new.title; code := new.sku;
  else
    pid := new.product_id; vid := new.id; vendor := new.vendor_id; code := new.sku;
    select title, low_stock_threshold into ttl, thr from products where id = new.product_id;
    thr := coalesce(new.low_stock_threshold, thr);
  end if;
  if tg_op = 'INSERT' then d := new.stock; else d := new.stock - old.stock; end if;
  if d = 0 then return null; end if;
  if reason is null then
    reason := case when tg_op = 'INSERT' then 'initial' when current_setting('role', true) = 'authenticated' then 'adjustment' when d < 0 then 'sale_reserved' else 'stock_added' end;
  end if;
  insert into stock_movements (vendor_id, product_id, variant_id, sku, title, delta, balance, reason, note, order_id, actor)
    values (vendor, pid, vid, code, ttl, d, new.stock, reason, note, ord, auth.uid());
  if tg_op = 'UPDATE' and d < 0 then
    if new.stock = 0 then
      insert into notifications (user_id, kind, title, body)
        select m.user_id, 'out_of_stock', 'Out of stock: ' || ttl || coalesce(' (' || code || ')', ''), 'No units are left to sell.' from shop_members m where m.vendor_id = vendor;
    elsif old.stock > thr and new.stock <= thr then
      insert into notifications (user_id, kind, title, body)
        select m.user_id, 'low_stock', 'Low stock: ' || ttl || coalesce(' (' || code || ')', ''), new.stock || ' left (alert level ' || thr || ').' from shop_members m where m.vendor_id = vendor;
    end if;
  end if;
  return null;
end $$;
create trigger products_log_stock after insert or update of stock on products for each row execute function log_stock_change();
create trigger variants_log_stock after insert or update of stock on product_variants for each row execute function log_stock_change();
revoke execute on function log_stock_change() from public, anon, authenticated;

-- A product with variants shows the total stock and the lowest variant price, so the storefront and search need no changes.
create or replace function recalc_variant_product(p_product uuid) returns void language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select coalesce(sum(stock) filter (where status = 'active'), 0)::int as stock,
         min(price_paise) filter (where status = 'active') as minp, max(mrp_paise) filter (where status = 'active') as maxm, count(*) as n
    into s from product_variants where product_id = p_product;
  if s.n = 0 then return; end if;
  update products set stock = s.stock, price_paise = coalesce(s.minp, price_paise), mrp_paise = greatest(coalesce(s.minp, price_paise), coalesce(s.maxm, 0)), updated_at = now()
    where id = p_product and has_variants;
end $$;
create or replace function variants_recalc_trigger() returns trigger language plpgsql security definer set search_path = public as $$
begin perform recalc_variant_product(coalesce(new.product_id, old.product_id)); return null; end $$;
create trigger variants_recalc after insert or update or delete on product_variants for each row execute function variants_recalc_trigger();
revoke execute on function recalc_variant_product(uuid), variants_recalc_trigger() from public, anon, authenticated;

-- ---------------------------------------------------------------- guard for direct client writes to products
-- Functions below run as the table owner and are not affected.  A client talking to the table directly (the 0002 policies) may not
-- bypass moderation or the marketplace approval setting, and may not lift a rejection or a flag.
create or replace function products_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'live' and product_review_required() and app_role() <> 'admin' then new.status := 'pending_review'; new.submitted_at := now(); end if;
    if new.status not in ('draft', 'live', 'pending_review') and app_role() <> 'admin' then raise exception 'status_not_allowed'; end if;
    return new;
  end if;
  if new.status is distinct from old.status and app_role() <> 'admin' then
    if old.status in ('flagged', 'rejected', 'pending_review') and new.status not in ('archived', 'draft') then raise exception 'moderation_locked'; end if;
    if old.status in ('flagged', 'rejected') and new.status = 'draft' then raise exception 'moderation_locked'; end if;
    if new.status = 'live' and product_review_required() then new.status := 'pending_review'; new.submitted_at := now(); end if;
    if new.status in ('flagged', 'rejected') then raise exception 'status_not_allowed'; end if;
  end if;
  return new;
end $$;
create trigger products_guard_trg before insert or update on products for each row execute function products_guard();

-- ---------------------------------------------------------------- helpers
create or replace function shop_role(p_vendor uuid) returns text language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from vendors where id = p_vendor and owner_id = auth.uid()) then 'owner'
              else (select role from shop_members where vendor_id = p_vendor and user_id = auth.uid()) end
$$;
revoke execute on function shop_role(uuid) from public, anon, authenticated;

-- Locks the product (always before its variants) if the caller belongs to its shop; editing needs owner or manager.
create or replace function seller_product_for_update(p_product uuid, p_edit boolean default true) returns products
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into p from products where id = p_product and vendor_id in (select my_vendor_ids()) for update;
  if p.id is null then raise exception 'product_not_found'; end if;
  if p_edit and shop_role(p.vendor_id) not in ('owner', 'manager') then raise exception 'insufficient_role'; end if;
  return p;
end $$;
revoke execute on function seller_product_for_update(uuid, boolean) from public, anon, authenticated;

create or replace function seller_require_shop(p_vendor uuid, p_edit boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  r := shop_role(p_vendor);
  if r is null then raise exception 'shop_not_found'; end if;
  if p_edit and r not in ('owner', 'manager') then raise exception 'insufficient_role'; end if;
end $$;
revoke execute on function seller_require_shop(uuid, boolean) from public, anon, authenticated;

create or replace function raise_validation(p_errors jsonb) returns void language plpgsql as $$
begin if p_errors <> '{}'::jsonb then raise exception 'validation:%', p_errors::text; end if; end $$;
revoke execute on function raise_validation(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- product save (create or edit a draft)
-- p_data keys: title, title_hi, description, description_hi, category, brand_name, tags[], attributes{}, price_paise, mrp_paise,
-- stock (creation of a simple product only), low_stock_threshold, sku, seo_title, seo_description, reorder_lead_days.
-- Validation errors are returned together as  validation:{"field":"message",...}  so a form can mark every field at once.
create or replace function seller_product_save(p_vendor uuid, p_product uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p products; errs jsonb := '{}'; pid uuid; slug_base text; b uuid; bn text := trim(coalesce(p_data->>'brand_name', ''));
  v_title text; v_desc text; v_cat text; v_price bigint; v_mrp bigint; v_tags text[]; v_attrs jsonb; v_sku text; v_stock int; v_low int;
  k text; changed_content boolean := false;
begin
  if p_product is null then
    perform seller_require_shop(p_vendor, true);
    if not exists (select 1 from vendors where id = p_vendor) then raise exception 'shop_not_found'; end if;
  else
    p := seller_product_for_update(p_product, true); p_vendor := p.vendor_id;
  end if;

  v_title := trim(coalesce(p_data->>'title', p.title, ''));
  v_desc := trim(coalesce(p_data->>'description', p.description, ''));
  v_cat := coalesce(nullif(trim(p_data->>'category'), ''), p.category);
  v_price := coalesce(nullif(p_data->>'price_paise', '')::bigint, p.price_paise);
  v_mrp := coalesce(nullif(p_data->>'mrp_paise', '')::bigint, p.mrp_paise, v_price);
  v_sku := case when p_data ? 'sku' then nullif(trim(p_data->>'sku'), '') else p.sku end;
  v_low := coalesce(nullif(p_data->>'low_stock_threshold', '')::int, p.low_stock_threshold, 5);

  if char_length(v_title) < 3 then errs := errs || jsonb_build_object('title', 'Give the product a name of at least 3 characters.');
  elsif char_length(v_title) > 140 then errs := errs || jsonb_build_object('title', 'Keep the name under 140 characters.'); end if;
  if char_length(v_desc) > 5000 then errs := errs || jsonb_build_object('description', 'The description is limited to 5,000 characters.'); end if;
  if v_cat is null or not exists (select 1 from categories where slug = v_cat and status = 'active') then errs := errs || jsonb_build_object('category', 'Choose a category.'); end if;
  if v_price is null or v_price <= 0 then errs := errs || jsonb_build_object('price_paise', 'Enter a price above zero.');
  elsif v_price > 100000000 then errs := errs || jsonb_build_object('price_paise', 'That price is too high.'); end if;
  if v_mrp is not null and v_price is not null and v_mrp < v_price then errs := errs || jsonb_build_object('mrp_paise', 'The MRP cannot be below the selling price.'); end if;
  if v_sku is not null and v_sku !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$' then errs := errs || jsonb_build_object('sku', 'Use 2 to 40 letters, digits, dots, dashes or underscores.'); end if;
  if v_sku is not null and (exists (select 1 from products x where x.vendor_id = p_vendor and lower(x.sku) = lower(v_sku) and x.id is distinct from p_product)
      or exists (select 1 from product_variants x where x.vendor_id = p_vendor and lower(x.sku) = lower(v_sku))) then errs := errs || jsonb_build_object('sku', 'Another item in your shop already uses this SKU.'); end if;
  if v_low < 0 or v_low > 100000 then errs := errs || jsonb_build_object('low_stock_threshold', 'Enter a number from 0 upwards.'); end if;
  if p_data ? 'seo_title' and char_length(coalesce(p_data->>'seo_title', '')) > 70 then errs := errs || jsonb_build_object('seo_title', 'Keep it under 70 characters.'); end if;
  if p_data ? 'seo_description' and char_length(coalesce(p_data->>'seo_description', '')) > 200 then errs := errs || jsonb_build_object('seo_description', 'Keep it under 200 characters.'); end if;
  if p_data ? 'tags' then
    if jsonb_typeof(p_data->'tags') <> 'array' then errs := errs || jsonb_build_object('tags', 'Tags must be a list.');
    else
      select array_agg(distinct lower(trim(x))) filter (where trim(x) <> '') into v_tags from jsonb_array_elements_text(p_data->'tags') x;
      if coalesce(array_length(v_tags, 1), 0) > 20 or exists (select 1 from unnest(coalesce(v_tags, '{}')) t where char_length(t) > 30) then errs := errs || jsonb_build_object('tags', 'Use up to 20 tags of 30 characters.'); end if;
    end if;
  end if;
  if p_data ? 'attributes' then
    if jsonb_typeof(p_data->'attributes') <> 'object' then errs := errs || jsonb_build_object('attributes', 'Specifications must be name and value pairs.');
    else
      v_attrs := p_data->'attributes';
      if (select count(*) from jsonb_object_keys(v_attrs)) > 30 then errs := errs || jsonb_build_object('attributes', 'Up to 30 specifications.'); end if;
      for k in select jsonb_object_keys(v_attrs) loop
        if char_length(k) > 40 or char_length(coalesce(v_attrs->>k, '')) > 200 then errs := errs || jsonb_build_object('attributes', 'Specification names are limited to 40 and values to 200 characters.'); exit; end if;
      end loop;
    end if;
  end if;
  if p_product is null then
    v_stock := coalesce(nullif(p_data->>'stock', '')::int, 0);
    if v_stock < 0 or v_stock > 10000000 then errs := errs || jsonb_build_object('stock', 'Enter a quantity from 0 upwards.'); end if;
  end if;
  perform raise_validation(errs);

  if bn <> '' then
    if char_length(bn) not between 2 and 60 then raise exception 'validation:%', jsonb_build_object('brand_name', 'Brand names are 2 to 60 characters.')::text; end if;
    insert into brands (name, created_by_vendor) values (bn, p_vendor) on conflict (lower(name)) do nothing;
    select id into b from brands where lower(name) = lower(bn) and status = 'active';
  elsif p_data ? 'brand_name' then b := null;
  else b := p.brand_id; end if;

  if p_product is null then
    pid := gen_random_uuid();
    slug_base := trim(both '-' from regexp_replace(lower(v_title), '[^a-z0-9]+', '-', 'g'));
    insert into products (id, vendor_id, title, title_hi, description, description_hi, category, tags, attributes, price_paise, mrp_paise, stock,
                          low_stock_threshold, status, brand_id, slug, sku, seo_title, seo_description, reorder_lead_days)
      values (pid, p_vendor, v_title, nullif(trim(p_data->>'title_hi'), ''), nullif(v_desc, ''), nullif(trim(p_data->>'description_hi'), ''), v_cat,
              coalesce(v_tags, '{}'), coalesce(v_attrs, '{}'), v_price, v_mrp, v_stock, v_low, 'draft', b,
              left(coalesce(nullif(slug_base, ''), 'product'), 60) || '-' || substr(pid::text, 1, 6), v_sku,
              nullif(trim(p_data->>'seo_title'), ''), nullif(trim(p_data->>'seo_description'), ''), coalesce(nullif(p_data->>'reorder_lead_days', '')::int, 7));
    insert into audit_log (actor, action, target) values (auth.uid(), 'product_created', pid::text);
    return pid;
  end if;

  changed_content := v_title is distinct from p.title or v_desc is distinct from coalesce(p.description, '') or v_cat is distinct from p.category;
  update products set title = v_title, title_hi = case when p_data ? 'title_hi' then nullif(trim(p_data->>'title_hi'), '') else title_hi end,
      description = nullif(v_desc, ''), description_hi = case when p_data ? 'description_hi' then nullif(trim(p_data->>'description_hi'), '') else description_hi end,
      category = v_cat, tags = coalesce(v_tags, tags), attributes = coalesce(v_attrs, attributes),
      price_paise = case when has_variants then price_paise else v_price end, mrp_paise = case when has_variants then mrp_paise else v_mrp end,
      low_stock_threshold = v_low, brand_id = b, sku = v_sku,
      seo_title = case when p_data ? 'seo_title' then nullif(trim(p_data->>'seo_title'), '') else seo_title end,
      seo_description = case when p_data ? 'seo_description' then nullif(trim(p_data->>'seo_description'), '') else seo_description end,
      reorder_lead_days = coalesce(nullif(p_data->>'reorder_lead_days', '')::int, reorder_lead_days),
      status = case when status = 'live' and changed_content and setting_bool('product_review_required') then 'pending_review'::product_status else status end,
      submitted_at = case when status = 'live' and changed_content and setting_bool('product_review_required') then now() else submitted_at end,
      updated_at = now()
    where id = p.id;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_updated', p.id::text);
  return p.id;
end $$;

-- ---------------------------------------------------------------- readiness, publish, archive, duplicate, delete
create or replace function product_readiness(p_product uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p products; issues jsonb := '[]'; imgs int; nv int; nvs int;
begin
  p := seller_product_for_update(p_product, false);
  select count(*) into imgs from product_media where product_id = p.id;
  select count(*) filter (where status = 'active'), count(*) filter (where status = 'active' and stock > 0) into nv, nvs from product_variants where product_id = p.id;
  if char_length(coalesce(p.title, '')) < 3 then issues := issues || jsonb_build_object('level', 'error', 'field', 'title', 'message', 'Add a product name.'); end if;
  if char_length(coalesce(p.description, '')) < 20 then issues := issues || jsonb_build_object('level', 'error', 'field', 'description', 'message', 'Describe the product in at least 20 characters so shoppers know what they are buying.'); end if;
  if imgs = 0 and cardinality(p.images) = 0 then issues := issues || jsonb_build_object('level', 'error', 'field', 'images', 'message', 'Add at least one photo.'); end if;
  if p.has_variants and nv = 0 then issues := issues || jsonb_build_object('level', 'error', 'field', 'variants', 'message', 'Enable at least one variant, or remove the variants.'); end if;
  if p.stock = 0 then issues := issues || jsonb_build_object('level', 'warning', 'field', 'stock', 'message', 'There is no stock yet, so shoppers will see it as sold out.'); end if;
  if p.has_variants and nv > 0 and nvs < nv then issues := issues || jsonb_build_object('level', 'warning', 'field', 'variants', 'message', (nv - nvs) || ' variant(s) have no stock.'); end if;
  if p.brand_id is null then issues := issues || jsonb_build_object('level', 'warning', 'field', 'brand', 'message', 'A brand helps shoppers filter and trust the listing.'); end if;
  if coalesce(p.seo_description, '') = '' then issues := issues || jsonb_build_object('level', 'warning', 'field', 'seo_description', 'message', 'A search description improves how the listing appears on search pages.'); end if;
  return issues;
end $$;

create or replace function seller_product_publish(p_product uuid) returns text
language plpgsql security definer set search_path = public as $$
declare p products; issues jsonb; errors_json text; vstatus seller_status; target product_status;
begin
  p := seller_product_for_update(p_product, true);
  if p.status in ('flagged', 'rejected') then raise exception 'moderation_locked'; end if;
  if p.status in ('live', 'pending_review') then return p.status::text; end if;
  issues := product_readiness(p_product);
  if exists (select 1 from jsonb_array_elements(issues) i where i->>'level' = 'error') then
    select jsonb_agg(i)::text into errors_json from jsonb_array_elements(issues) i where i->>'level' = 'error';
    raise exception 'not_ready:%', errors_json;
  end if;
  select status into vstatus from vendors where id = p.vendor_id;
  if vstatus <> 'active' then raise exception 'shop_not_approved'; end if;
  target := case when setting_bool('product_review_required') then 'pending_review' else 'live' end;
  update products set status = target, submitted_at = now(), updated_at = now() where id = p.id;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_submitted:' || target, p.id::text);
  return target::text;
end $$;

create or replace function seller_product_unpublish(p_product uuid) returns text
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  p := seller_product_for_update(p_product, true);
  if p.status not in ('live', 'pending_review') then raise exception 'invalid_state:%', p.status; end if;
  update products set status = 'draft', updated_at = now() where id = p.id;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_unpublished', p.id::text);
  return 'draft';
end $$;

create or replace function seller_product_archive(p_product uuid, p_archive boolean default true) returns text
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  p := seller_product_for_update(p_product, true);
  if p_archive then
    if p.status in ('flagged', 'rejected') then raise exception 'moderation_locked'; end if;
    update products set status = 'archived', updated_at = now() where id = p.id;
  else
    if p.status <> 'archived' then raise exception 'invalid_state:%', p.status; end if;
    update products set status = 'draft', updated_at = now() where id = p.id;
  end if;
  insert into audit_log (actor, action, target) values (auth.uid(), case when p_archive then 'product_archived' else 'product_restored' end, p.id::text);
  return case when p_archive then 'archived' else 'draft' end;
end $$;

create or replace function seller_product_duplicate(p_product uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare p products; n uuid := gen_random_uuid(); v record; m record; suffix text := '-c' || substr(gen_random_uuid()::text, 1, 4);
begin
  p := seller_product_for_update(p_product, true);
  insert into products (id, vendor_id, title, title_hi, description, description_hi, category, tags, attributes, price_paise, mrp_paise, stock, low_stock_threshold,
                        status, brand_id, slug, sku, seo_title, seo_description, reorder_lead_days)
    values (n, p.vendor_id, left('Copy of ' || p.title, 140), p.title_hi, p.description, p.description_hi, p.category, p.tags, p.attributes, p.price_paise, p.mrp_paise,
            0, p.low_stock_threshold, 'draft', p.brand_id, left(coalesce(p.slug, 'product'), 50) || '-copy-' || substr(n::text, 1, 6),
            case when p.sku is null then null else left(p.sku, 34) || suffix end, p.seo_title, p.seo_description, p.reorder_lead_days);
  insert into product_options (id, product_id, name, position) select gen_random_uuid(), n, name, position from product_options where product_id = p.id;
  insert into product_option_values (option_id, value, position)
    select o2.id, ov.value, ov.position from product_options o1 join product_option_values ov on ov.option_id = o1.id
      join product_options o2 on o2.product_id = n and lower(o2.name) = lower(o1.name) where o1.product_id = p.id;
  if p.has_variants then update products set has_variants = true where id = n; end if;
  for v in select * from product_variants where product_id = p.id order by position loop
    insert into product_variants (product_id, sku, options, label, price_paise, mrp_paise, stock, low_stock_threshold, status, barcode, position)
      values (n, left(v.sku, 34) || suffix, v.options, v.label, v.price_paise, v.mrp_paise, 0, v.low_stock_threshold, v.status, null, v.position);
  end loop;
  for m in select * from product_media where product_id = p.id order by position, created_at loop
    insert into product_media (vendor_id, product_id, content_type, bytes, size_bytes, sha256, alt, position)
      values (m.vendor_id, n, m.content_type, m.bytes, m.size_bytes, m.sha256, m.alt, m.position);
  end loop;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_duplicated', p.id::text || '>' || n::text);
  return n;
end $$;

-- A product that has never been ordered can be deleted if it is not live; otherwise archive it (order history keeps its rows).
create or replace function seller_product_delete(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  p := seller_product_for_update(p_product, true);
  if p.status in ('live', 'pending_review') then raise exception 'unpublish_first'; end if;
  if exists (select 1 from order_items where product_id = p.id) then raise exception 'has_orders'; end if;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_deleted', p.id::text || ':' || p.title);
  delete from products where id = p.id;
end $$;

-- ---------------------------------------------------------------- options and variants
create or replace function seller_variants_save(p_product uuid, p_options jsonb, p_variants jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  p products; errs jsonb := '{}'; o jsonb; x jsonb; opt_names text[] := '{}'; vals jsonb := '{}'; nm text; i int; opt_id uuid; lbl text;
  seen_sku text[] := '{}'; seen_opts jsonb[] := '{}'; keep uuid[] := '{}'; ex product_variants; v_s text; pr bigint; mr bigint; st int; low int; vstatus text; vid uuid;
  n int := 0;
begin
  p := seller_product_for_update(p_product, true);
  if p_options is null or jsonb_typeof(p_options) <> 'array' then p_options := '[]'; end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array' then p_variants := '[]'; end if;
  if jsonb_array_length(p_options) > 3 then errs := errs || jsonb_build_object('options', 'Use up to 3 options, for example Size, Colour and Material.'); end if;
  if jsonb_array_length(p_variants) > 100 then errs := errs || jsonb_build_object('variants', 'A product can have up to 100 variants.'); end if;
  if jsonb_array_length(p_variants) > 0 and jsonb_array_length(p_options) = 0 then errs := errs || jsonb_build_object('options', 'Add at least one option such as Size.'); end if;

  for o in select * from jsonb_array_elements(p_options) loop
    nm := trim(coalesce(o->>'name', ''));
    if nm = '' or char_length(nm) > 30 then errs := errs || jsonb_build_object('options', 'Option names are 1 to 30 characters.'); exit; end if;
    if lower(nm) = any (select lower(z) from unnest(opt_names) z) then errs := errs || jsonb_build_object('options', 'Option names must be different: "' || nm || '" is repeated.'); exit; end if;
    opt_names := opt_names || nm;
    if jsonb_typeof(o->'values') <> 'array' or jsonb_array_length(o->'values') = 0 or jsonb_array_length(o->'values') > 30 then
      errs := errs || jsonb_build_object('options', '"' || nm || '" needs 1 to 30 values.'); exit; end if;
    if exists (select 1 from jsonb_array_elements_text(o->'values') z group by lower(trim(z)) having count(*) > 1) or exists (select 1 from jsonb_array_elements_text(o->'values') z where trim(z) = '' or char_length(z) > 40) then
      errs := errs || jsonb_build_object('options', 'Values for "' || nm || '" must be different and under 40 characters.'); exit; end if;
    vals := vals || jsonb_build_object(nm, (select jsonb_agg(trim(z)) from jsonb_array_elements_text(o->'values') z));
  end loop;

  i := 0;
  for x in select * from jsonb_array_elements(p_variants) loop
    i := i + 1;
    v_s := trim(coalesce(x->>'sku', ''));
    if v_s !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$' then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': the SKU needs 2 to 40 letters, digits, dots, dashes or underscores.'); continue; end if;
    if lower(v_s) = any (select lower(z) from unnest(seen_sku) z) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': the SKU "' || v_s || '" is used twice.'); continue; end if;
    seen_sku := seen_sku || v_s;
    if jsonb_typeof(x->'options') <> 'object' or (select array_agg(k order by k) from jsonb_object_keys(x->'options') k) is distinct from (select array_agg(z order by z) from unnest(opt_names) z) then
      errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': choose a value for every option.'); continue; end if;
    for nm in select unnest(opt_names) loop
      if not (vals->nm) @> to_jsonb(x->'options'->>nm) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': "' || (x->'options'->>nm) || '" is not a value of ' || nm || '.'); exit; end if;
    end loop;
    if x->'options' = any (seen_opts) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ' repeats an earlier combination.'); continue; end if;
    seen_opts := seen_opts || (x->'options');
    pr := coalesce(nullif(x->>'price_paise', '')::bigint, p.price_paise); mr := coalesce(nullif(x->>'mrp_paise', '')::bigint, greatest(p.mrp_paise, pr));
    if pr <= 0 or pr > 100000000 then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': enter a price above zero.'); continue; end if;
    if mr < pr then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': the MRP cannot be below the price.'); continue; end if;
    st := nullif(x->>'stock', '')::int;
    if st is not null and (st < 0 or st > 10000000) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': stock must be zero or more.'); continue; end if;
    if coalesce(x->>'status', 'active') not in ('active', 'disabled') then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': status must be active or disabled.'); continue; end if;
    if exists (select 1 from products pp where pp.vendor_id = p.vendor_id and lower(pp.sku) = lower(trim(x->>'sku'))) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': the SKU "' || v_s || '" already names a product.'); continue; end if;
    if exists (select 1 from product_variants pv where pv.vendor_id = p.vendor_id and lower(pv.sku) = lower(v_s) and pv.product_id <> p.id) then errs := errs || jsonb_build_object('variant_' || i, 'Variant ' || i || ': the SKU "' || v_s || '" is used by another product.'); continue; end if;
  end loop;
  perform raise_validation(errs);

  -- Simple product -> variants: its single stock figure is zeroed with a logged movement; the variants carry stock from here on.
  if not p.has_variants and jsonb_array_length(p_variants) > 0 then
    perform set_config('app.stock_reason', 'converted_to_variants', true);
    update products set stock = 0 where id = p.id;
    perform set_config('app.stock_reason', '', true);
    update products set has_variants = true where id = p.id;
  end if;

  delete from product_options where product_id = p.id;
  i := 0;
  for o in select * from jsonb_array_elements(p_options) loop
    i := i + 1; opt_id := gen_random_uuid();
    insert into product_options (id, product_id, name, position) values (opt_id, p.id, trim(o->>'name'), i);
    insert into product_option_values (option_id, value, position) select opt_id, trim(z.v), z.n from jsonb_array_elements_text(o->'values') with ordinality as z(v, n);
  end loop;

  i := 0;
  for x in select * from jsonb_array_elements(p_variants) loop
    i := i + 1;
    select string_agg(x->'options'->>nm2, ' / ' order by ord) into lbl from unnest(opt_names) with ordinality as t(nm2, ord);
    select * into ex from product_variants where product_id = p.id and options = x->'options' for update;
    pr := coalesce(nullif(x->>'price_paise', '')::bigint, case when ex.id is not null then ex.price_paise else p.price_paise end);
    mr := coalesce(nullif(x->>'mrp_paise', '')::bigint, case when ex.id is not null then greatest(ex.mrp_paise, pr) else greatest(p.mrp_paise, pr) end);
    st := nullif(x->>'stock', '')::int; low := nullif(x->>'low_stock_threshold', '')::int; vstatus := coalesce(x->>'status', 'active');
    if ex.id is null then
      insert into product_variants (product_id, sku, options, label, price_paise, mrp_paise, stock, low_stock_threshold, status, barcode, position)
        values (p.id, trim(x->>'sku'), x->'options', lbl, pr, mr, coalesce(st, 0), low, vstatus, nullif(trim(x->>'barcode'), ''), i) returning id into vid;
    else
      vid := ex.id;
      update product_variants set sku = trim(x->>'sku'), label = lbl, price_paise = pr, mrp_paise = mr, low_stock_threshold = low, status = vstatus,
        barcode = nullif(trim(x->>'barcode'), ''), position = i, updated_at = now() where id = ex.id;
      if st is not null and st <> ex.stock then
        perform set_config('app.stock_reason', 'correction', true);
        update product_variants set stock = st where id = ex.id;
        perform set_config('app.stock_reason', '', true);
      end if;
    end if;
    keep := keep || vid; n := n + 1;
  end loop;

  -- Variants that are no longer listed: kept (disabled) if they have order history, otherwise zeroed with a logged movement and removed.
  for ex in select * from product_variants where product_id = p.id and not (id = any (keep)) order by id for update loop
    if exists (select 1 from order_items where variant_id = ex.id) then
      update product_variants set status = 'disabled', updated_at = now() where id = ex.id;
      n := n + 1;
    else
      if ex.stock > 0 then
        perform set_config('app.stock_reason', 'variant_removed', true);
        update product_variants set stock = 0 where id = ex.id;
        perform set_config('app.stock_reason', '', true);
      end if;
      delete from product_variants where id = ex.id;
    end if;
  end loop;

  if not exists (select 1 from product_variants where product_id = p.id) then
    update products set has_variants = false where id = p.id;
  end if;
  perform recalc_variant_product(p.id);
  insert into audit_log (actor, action, target) values (auth.uid(), 'variants_saved', p.id::text);
  return n;
end $$;

-- ---------------------------------------------------------------- media
create or replace function seller_media_add(p_product uuid, p_bytes bytea, p_alt text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p products; ct text; h text := encode(sha256(p_bytes), 'hex'); mid uuid; pos int;
begin
  p := seller_product_for_update(p_product, true);
  if p_bytes is null or length(p_bytes) = 0 then raise exception 'image_empty'; end if;
  if length(p_bytes) > 5242880 then raise exception 'image_too_large'; end if;
  ct := case when substring(p_bytes from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg'
             when substring(p_bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png'
             when substring(p_bytes from 1 for 4) = '\x47494638'::bytea then 'image/gif'
             when substring(p_bytes from 1 for 4) = '\x52494646'::bytea and substring(p_bytes from 9 for 4) = '\x57454250'::bytea then 'image/webp'
        end;
  if ct is null then raise exception 'image_type_not_allowed'; end if;
  select m.id into mid from product_media m where m.product_id = p.id and m.sha256 = h;
  if mid is not null then return mid; end if;
  if (select count(*) from product_media where product_id = p.id) >= 12 then raise exception 'too_many_images'; end if;
  select coalesce(max(position), 0) + 1 into pos from product_media where product_id = p.id;
  insert into product_media (vendor_id, product_id, content_type, bytes, size_bytes, sha256, alt, position)
    values (p.vendor_id, p.id, ct, p_bytes, length(p_bytes), h, left(nullif(trim(p_alt), ''), 200), pos) returning id into mid;
  return mid;
end $$;

create or replace function seller_media_remove(p_media uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m product_media;
begin
  select * into m from product_media where id = p_media;
  if m.id is null then raise exception 'image_not_found'; end if;
  perform seller_product_for_update(m.product_id, true);
  delete from product_media where id = p_media;
end $$;

create or replace function seller_media_order(p_product uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare p products; i int := 0; mid uuid;
begin
  p := seller_product_for_update(p_product, true);
  foreach mid in array coalesce(p_ids, '{}') loop
    i := i + 1;
    update product_media set position = i where id = mid and product_id = p.id;
  end loop;
end $$;

create or replace function seller_media_assign_variant(p_media uuid, p_variant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m product_media;
begin
  select * into m from product_media where id = p_media;
  if m.id is null then raise exception 'image_not_found'; end if;
  perform seller_product_for_update(m.product_id, true);
  if p_variant is not null and not exists (select 1 from product_variants where id = p_variant and product_id = m.product_id) then raise exception 'variant_not_found'; end if;
  update product_media set variant_id = p_variant where id = p_media;
end $$;

-- Serving: public only for photos of a live product in an active shop; shop members and admins can also see drafts.
create or replace function media_fetch(p_id uuid) returns table (content_type text, bytes bytea, is_public boolean)
language sql stable security definer set search_path = public as $$
  select m.content_type, m.bytes, pub.ok
  from product_media m
  join products p on p.id = m.product_id
  cross join lateral (select p.status = 'live' and exists (select 1 from vendors v where v.id = p.vendor_id and v.status = 'active') as ok) pub
  where m.id = p_id and (pub.ok or m.vendor_id in (select my_vendor_ids()) or app_role() = 'admin')
$$;

-- ---------------------------------------------------------------- inventory
create or replace function seller_adjust_stock(p_product uuid, p_variant uuid, p_mode text, p_qty int, p_reason text, p_note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare p products; cur int; nxt int; reason text := coalesce(nullif(trim(p_reason), ''), 'adjustment');
begin
  if reason not in ('restock', 'damage', 'shrinkage', 'correction', 'return_restock', 'adjustment') then raise exception 'invalid_reason'; end if;
  if p_mode not in ('add', 'remove', 'set') then raise exception 'invalid_mode'; end if;
  if p_qty is null or p_qty < 0 or p_qty > 10000000 then raise exception 'invalid_quantity'; end if;
  if reason in ('damage', 'shrinkage') and p_mode = 'add' then raise exception 'invalid_reason'; end if;
  if reason in ('restock', 'return_restock') and p_mode = 'remove' then raise exception 'invalid_reason'; end if;
  p := seller_product_for_update(p_product, false);                     -- stock work is open to every team role
  if p.has_variants and p_variant is null then raise exception 'variant_required'; end if;
  if not p.has_variants and p_variant is not null then raise exception 'variant_not_found'; end if;
  perform set_config('app.stock_reason', reason, true); perform set_config('app.stock_note', left(coalesce(trim(p_note), ''), 200), true);
  if p_variant is null then
    cur := p.stock; nxt := case p_mode when 'add' then cur + p_qty when 'remove' then cur - p_qty else p_qty end;
    if nxt < 0 then raise exception 'insufficient_stock:%', cur; end if;
    update products set stock = nxt, updated_at = now() where id = p.id;
  else
    select stock into cur from product_variants where id = p_variant and product_id = p.id for update;
    if cur is null then raise exception 'variant_not_found'; end if;
    nxt := case p_mode when 'add' then cur + p_qty when 'remove' then cur - p_qty else p_qty end;
    if nxt < 0 then raise exception 'insufficient_stock:%', cur; end if;
    update product_variants set stock = nxt, updated_at = now() where id = p_variant;
  end if;
  perform set_config('app.stock_reason', '', true); perform set_config('app.stock_note', '', true);
  return nxt;
end $$;

create or replace function seller_set_thresholds(p_product uuid, p_variant uuid, p_threshold int) returns void
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  if p_threshold is null or p_threshold < 0 or p_threshold > 100000 then raise exception 'invalid_quantity'; end if;
  p := seller_product_for_update(p_product, true);
  if p_variant is null then update products set low_stock_threshold = p_threshold where id = p.id;
  else update product_variants set low_stock_threshold = p_threshold, updated_at = now() where id = p_variant and product_id = p.id; end if;
end $$;

-- One row per sellable unit (a simple product or a variant) with available, reserved and committed quantities.
create or replace function seller_inventory_overview(p_vendor uuid, p_q text default null, p_filter text default 'all', p_limit int default 50, p_offset int default 0)
returns table (product_id uuid, variant_id uuid, title text, variant_label text, sku text, product_status text, available int, reserved int, committed int, on_hand int,
               threshold int, level text, total_rows bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, false);
  return query
  with unit as (
    select p.id as pid, null::uuid as vid, p.title as ttl, null::text as lbl, p.sku as code, p.status::text as pst, p.stock as av, p.low_stock_threshold as thr
      from products p where p.vendor_id = p_vendor and not p.has_variants and p.status <> 'archived'
    union all
    select p.id, v.id, p.title, v.label, v.sku, p.status::text, v.stock, coalesce(v.low_stock_threshold, p.low_stock_threshold)
      from products p join product_variants v on v.product_id = p.id where p.vendor_id = p_vendor and p.has_variants and p.status <> 'archived' and v.status = 'active'),
  held as (
    select i.product_id as pid, i.variant_id as vid,
           sum(i.qty) filter (where g.status = 'pending_payment' and o.status = 'pending_payment')::int as rsv,
           sum(i.qty) filter (where o.status in ('placed', 'accepted', 'packed'))::int as cmt
      from order_items i join orders o on o.id = i.order_id join order_groups g on g.id = o.group_id where o.vendor_id = p_vendor group by 1, 2),
  rws as (
    select u.pid, u.vid, u.ttl, u.lbl, u.code, u.pst, u.av, coalesce(h.rsv, 0) as rsv, coalesce(h.cmt, 0) as cmt, u.thr,
           case when u.av = 0 then 'out' when u.av <= u.thr then 'low' else 'ok' end as lvl
      from unit u left join held h on h.pid = u.pid and h.vid is not distinct from u.vid
     where (p_q is null or p_q = '' or u.ttl ilike '%' || p_q || '%' or u.code ilike '%' || p_q || '%' or u.lbl ilike '%' || p_q || '%'))
  select r.pid, r.vid, r.ttl, r.lbl, r.code, r.pst, r.av, r.rsv, r.cmt, r.av + r.rsv + r.cmt, r.thr, r.lvl, count(*) over ()
    from rws r where p_filter = 'all' or (p_filter = 'low' and r.lvl = 'low') or (p_filter = 'out' and r.lvl = 'out') or (p_filter = 'attention' and r.lvl <> 'ok')
    order by case r.lvl when 'out' then 0 when 'low' then 1 else 2 end, r.ttl, r.lbl
    limit least(greatest(coalesce(p_limit, 50), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Inventory CSV import: rows are [{sku, mode: set|add|remove, qty, note}].  Everything or nothing; p_apply=false only previews.
create or replace function seller_inventory_apply(p_vendor uuid, p_rows jsonb, p_apply boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; i int := 0; errs jsonb := '[]'; prev jsonb := '[]'; seen text[] := '{}'; r record; cur int; nxt int; s_sku text; s_mode text; s_qty int;
  targets jsonb := '[]'; t jsonb; pr products; applied int := 0;
begin
  perform seller_require_shop(p_vendor, false);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'no_rows'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'too_many_rows'; end if;
  -- Resolve every SKU first (no locks), so we can lock products in a stable order before validating quantities.
  for x in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; s_sku := trim(coalesce(x->>'sku', '')); s_mode := coalesce(x->>'mode', 'set');
    if s_sku = '' then errs := errs || jsonb_build_object('row', i, 'sku', s_sku, 'error', 'The SKU is missing.'); continue; end if;
    if lower(s_sku) = any (select lower(z) from unnest(seen) z) then errs := errs || jsonb_build_object('row', i, 'sku', s_sku, 'error', 'This SKU appears more than once in the file.'); continue; end if;
    seen := seen || s_sku;
    if s_mode not in ('set', 'add', 'remove') then errs := errs || jsonb_build_object('row', i, 'sku', s_sku, 'error', 'The mode must be set, add or remove.'); continue; end if;
    begin s_qty := (x->>'qty')::int; exception when others then s_qty := null; end;
    if s_qty is null or s_qty < 0 or s_qty > 10000000 then errs := errs || jsonb_build_object('row', i, 'sku', s_sku, 'error', 'The quantity must be a whole number from 0 upwards.'); continue; end if;
    select v.product_id as pid, v.id as vid into r from product_variants v where v.vendor_id = p_vendor and lower(v.sku) = lower(s_sku);
    if r.pid is null then select pp.id as pid, null::uuid as vid into r from products pp where pp.vendor_id = p_vendor and lower(pp.sku) = lower(s_sku) and not pp.has_variants; end if;
    if r.pid is null then errs := errs || jsonb_build_object('row', i, 'sku', s_sku, 'error', 'No product or variant in your shop has this SKU.'); continue; end if;
    targets := targets || jsonb_build_object('row', i, 'sku', s_sku, 'pid', r.pid, 'vid', r.vid, 'mode', s_mode, 'qty', s_qty, 'note', left(coalesce(x->>'note', ''), 200));
  end loop;
  if jsonb_array_length(errs) > 0 then return jsonb_build_object('ok', false, 'errors', errs); end if;

  if p_apply then
    for pr in select * from products where id in (select (t2->>'pid')::uuid from jsonb_array_elements(targets) t2) order by id for update loop null; end loop;
    perform 1 from product_variants where id in (select (t2->>'vid')::uuid from jsonb_array_elements(targets) t2 where t2->>'vid' is not null) order by id for update;
  end if;
  for t in select * from jsonb_array_elements(targets) order by (value->>'pid'), (value->>'vid') nulls first loop
    if t->>'vid' is null then select stock into cur from products where id = (t->>'pid')::uuid;
    else select stock into cur from product_variants where id = (t->>'vid')::uuid; end if;
    s_qty := (t->>'qty')::int;
    nxt := case t->>'mode' when 'add' then cur + s_qty when 'remove' then cur - s_qty else s_qty end;
    if nxt < 0 then errs := errs || jsonb_build_object('row', (t->>'row')::int, 'sku', t->>'sku', 'error', 'This would take stock below zero (' || cur || ' available).'); continue; end if;
    prev := prev || jsonb_build_object('row', (t->>'row')::int, 'sku', t->>'sku', 'before', cur, 'after', nxt);
  end loop;
  if jsonb_array_length(errs) > 0 then return jsonb_build_object('ok', false, 'errors', errs); end if;
  if not p_apply then return jsonb_build_object('ok', true, 'applied', false, 'preview', prev); end if;
  perform set_config('app.stock_reason', 'import', true);
  for t in select * from jsonb_array_elements(prev) loop
    select e.value into x from jsonb_array_elements(targets) e where (e.value->>'row') = (t->>'row') limit 1;
    if (t->>'before')::int <> (t->>'after')::int then
      perform set_config('app.stock_note', coalesce(x->>'note', ''), true);   -- the file's note travels with the movement
      if (x->>'vid') is null then update products set stock = (t->>'after')::int, updated_at = now() where id = (x->>'pid')::uuid;
      else update product_variants set stock = (t->>'after')::int, updated_at = now() where id = (x->>'vid')::uuid; end if;
      applied := applied + 1;
    end if;
  end loop;
  perform set_config('app.stock_reason', '', true); perform set_config('app.stock_note', '', true);
  insert into audit_log (actor, action, target) values (auth.uid(), 'inventory_import', p_vendor::text || ':' || applied);
  return jsonb_build_object('ok', true, 'applied', true, 'changed', applied, 'preview', prev);
end $$;

-- Forecasting architecture: a trailing-average model behind a stable interface.  Replace this function to change the model;
-- the inventory page only reads these columns.
create or replace function seller_inventory_forecast(p_vendor uuid, p_days int default 30)
returns table (product_id uuid, variant_id uuid, title text, variant_label text, sku text, available int, units_sold int, per_day numeric, days_of_cover numeric, reorder_point int, suggested_reorder int)
language plpgsql stable security definer set search_path = public as $$
declare d int := least(greatest(coalesce(p_days, 30), 7), 180);
begin
  perform seller_require_shop(p_vendor, false);
  return query
  with sold as (
    select i.product_id as pid, i.variant_id as vid, sum(i.qty)::int as u
      from order_items i join orders o on o.id = i.order_id join order_groups g on g.id = o.group_id
     where o.vendor_id = p_vendor and g.status = 'paid' and o.status not in ('cancelled', 'refunded') and o.created_at >= now() - make_interval(days => d) group by 1, 2),
  unit as (
    select p.id as pid, null::uuid as vid, p.title as ttl, null::text as lbl, p.sku as code, p.stock as av, p.reorder_lead_days as lead
      from products p where p.vendor_id = p_vendor and not p.has_variants and p.status in ('live', 'pending_review', 'draft')
    union all
    select p.id, v.id, p.title, v.label, v.sku, v.stock, p.reorder_lead_days
      from products p join product_variants v on v.product_id = p.id where p.vendor_id = p_vendor and p.has_variants and v.status = 'active' and p.status in ('live', 'pending_review', 'draft'))
  select u.pid, u.vid, u.ttl, u.lbl, u.code, u.av, coalesce(s.u, 0), round(coalesce(s.u, 0)::numeric / d, 2),
         case when coalesce(s.u, 0) = 0 then null else round(u.av / (s.u::numeric / d), 1) end,
         ceil(coalesce(s.u, 0)::numeric / d * u.lead * 1.5)::int,
         greatest(0, ceil(coalesce(s.u, 0)::numeric / d * (u.lead + 14))::int - u.av)
    from unit u left join sold s on s.pid = u.pid and s.vid is not distinct from u.vid
   order by case when coalesce(s.u, 0) = 0 then 1 else 0 end, (case when coalesce(s.u, 0) = 0 then null else u.av / (s.u::numeric / d) end) nulls last, u.ttl;
end $$;

-- ---------------------------------------------------------------- bulk edit
create or replace function seller_products_bulk(p_vendor uuid, p_ids uuid[], p_action text, p_value jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid uuid; p products; ok int := 0; errs jsonb := '[]'; pct numeric; newp bigint; res text; cat text;
begin
  perform seller_require_shop(p_vendor, true);
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'nothing_selected'; end if;
  if cardinality(p_ids) > 200 then raise exception 'too_many_selected'; end if;
  if p_action not in ('price_percent', 'archive', 'restore', 'publish', 'unpublish', 'category', 'add_tag') then raise exception 'unknown_action'; end if;
  if p_action = 'price_percent' then
    pct := (p_value->>'percent')::numeric;
    if pct is null or pct < -90 or pct > 300 then raise exception 'invalid_percent'; end if;
  end if;
  if p_action = 'category' then
    cat := p_value->>'category';
    if not exists (select 1 from categories where slug = cat and status = 'active') then raise exception 'invalid_category'; end if;
  end if;
  for pid in select unnest(p_ids) order by 1 loop
    begin
      select * into p from products where id = pid and vendor_id = p_vendor;
      if p.id is null then raise exception 'product_not_found'; end if;
      if p_action = 'price_percent' then
        perform seller_product_for_update(pid, true);
        update product_variants set price_paise = greatest(1, round(price_paise * (1 + pct / 100))::bigint), mrp_paise = greatest(mrp_paise, greatest(1, round(price_paise * (1 + pct / 100))::bigint)) where product_id = pid;
        newp := greatest(1, round(p.price_paise * (1 + pct / 100))::bigint);
        update products set price_paise = case when has_variants then price_paise else newp end, mrp_paise = case when has_variants then mrp_paise else greatest(mrp_paise, newp) end, updated_at = now() where id = pid;
        if p.has_variants then perform recalc_variant_product(pid); end if;
      elsif p_action = 'archive' then res := seller_product_archive(pid, true);
      elsif p_action = 'restore' then res := seller_product_archive(pid, false);
      elsif p_action = 'publish' then res := seller_product_publish(pid);
      elsif p_action = 'unpublish' then res := seller_product_unpublish(pid);
      elsif p_action = 'category' then
        perform seller_product_for_update(pid, true);
        update products set category = cat, updated_at = now() where id = pid;
      elsif p_action = 'add_tag' then
        perform seller_product_for_update(pid, true);
        update products set tags = (select array_agg(distinct t) from unnest(tags || lower(trim(p_value->>'tag'))) t), updated_at = now() where id = pid;
      end if;
      ok := ok + 1;
    exception when others then
      errs := errs || jsonb_build_object('id', pid, 'error', sqlerrm);
    end;
  end loop;
  insert into audit_log (actor, action, target) values (auth.uid(), 'products_bulk:' || p_action, p_vendor::text || ':' || ok);
  return jsonb_build_object('ok', ok, 'errors', errs);
end $$;

-- ---------------------------------------------------------------- admin review
create or replace function admin_review_product(p_product uuid, p_decision text, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p products; t text; note text := left(trim(coalesce(p_note, '')), 500);
begin
  if app_role() <> 'admin' then raise exception 'admin_only'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'invalid_decision'; end if;
  select * into p from products where id = p_product for update;
  if p.id is null then raise exception 'product_not_found'; end if;
  if p.status <> 'pending_review' then raise exception 'invalid_state:%', p.status; end if;
  if p_decision = 'reject' and char_length(note) < 3 then raise exception 'reason_required'; end if;
  update products set status = case when p_decision = 'approve' then 'live'::product_status else 'rejected'::product_status end,
    moderation_note = nullif(note, ''), updated_at = now() where id = p.id;
  insert into audit_log (actor, action, target) values (auth.uid(), 'product_review:' || p_decision, p.id::text);
  t := case when p_decision = 'approve' then 'approved' else 'rejected' end;
  insert into notifications (user_id, kind, title, body)
    select m.user_id, 'product_' || t, 'Product ' || t || ': ' || p.title, case when p_decision = 'reject' then note else 'It is now live in the marketplace.' end
      from shop_members m where m.vendor_id = p.vendor_id;
  return t;
end $$;

-- A rejected product can be reworked and resubmitted by the seller.
create or replace function seller_product_resubmit(p_product uuid) returns text
language plpgsql security definer set search_path = public as $$
declare p products;
begin
  p := seller_product_for_update(p_product, true);
  if p.status <> 'rejected' then raise exception 'invalid_state:%', p.status; end if;
  update products set status = 'draft', updated_at = now() where id = p.id;
  return 'draft';
end $$;

-- ---------------------------------------------------------------- stock-aware order functions (variant support)
-- Restock helper: locks the products first (always before variants) so it cannot deadlock with a checkout.
create or replace function restock_orders(p_orders uuid[], p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  perform 1 from products where id in (select product_id from order_items where order_id = any (p_orders)) order by id for update;
  perform 1 from product_variants where id in (select variant_id from order_items where order_id = any (p_orders) and variant_id is not null) order by id for update;
  perform set_config('app.stock_reason', p_reason, true);
  foreach o in array p_orders loop
    perform set_config('app.stock_order', o::text, true);
    update products p set stock = p.stock + i.qty from order_items i where i.order_id = o and i.product_id = p.id and i.variant_id is null;
    update product_variants v set stock = v.stock + i.qty from order_items i where i.order_id = o and i.variant_id = v.id;
  end loop;
  perform set_config('app.stock_reason', '', true); perform set_config('app.stock_order', '', true);
end $$;
revoke execute on function restock_orders(uuid[], text) from public, anon, authenticated;

create or replace function release_group(p_group uuid, p_status group_status) returns void
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if (select status from order_groups where id = p_group for update) <> 'pending_payment' then return; end if;
  select array_agg(id order by id) into ids from orders where group_id = p_group;
  perform restock_orders(ids, 'reservation_released');
  update orders set status = 'cancelled' where group_id = p_group;
  update order_groups set status = p_status where id = p_group;
end $$;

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
    perform restock_orders(array[o.id], case when p_final = 'cancelled' then 'order_cancelled' else 'order_refunded' end);
  end if;
  update orders set status = p_final, refunded_paise = gross_paise where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, p_final, p_note);
end $$;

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
           case when pv.id is null then p.stock else pv.stock end as stock, v.commission_bps, (r->>'qty')::int as want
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

-- ---------------------------------------------------------------- grants for the new functions
revoke execute on function
  seller_product_save(uuid, uuid, jsonb), product_readiness(uuid), seller_product_publish(uuid), seller_product_unpublish(uuid),
  seller_product_archive(uuid, boolean), seller_product_duplicate(uuid), seller_product_delete(uuid), seller_variants_save(uuid, jsonb, jsonb),
  seller_media_add(uuid, bytea, text), seller_media_remove(uuid), seller_media_order(uuid, uuid[]), seller_media_assign_variant(uuid, uuid),
  seller_adjust_stock(uuid, uuid, text, int, text, text), seller_set_thresholds(uuid, uuid, int),
  seller_inventory_overview(uuid, text, text, int, int), seller_inventory_apply(uuid, jsonb, boolean), seller_inventory_forecast(uuid, int),
  seller_products_bulk(uuid, uuid[], text, jsonb), admin_review_product(uuid, text, text), seller_product_resubmit(uuid)
  from public, anon;
grant execute on function
  seller_product_save(uuid, uuid, jsonb), product_readiness(uuid), seller_product_publish(uuid), seller_product_unpublish(uuid),
  seller_product_archive(uuid, boolean), seller_product_duplicate(uuid), seller_product_delete(uuid), seller_variants_save(uuid, jsonb, jsonb),
  seller_media_add(uuid, bytea, text), seller_media_remove(uuid), seller_media_order(uuid, uuid[]), seller_media_assign_variant(uuid, uuid),
  seller_adjust_stock(uuid, uuid, text, int, text, text), seller_set_thresholds(uuid, uuid, int),
  seller_inventory_overview(uuid, text, text, int, int), seller_inventory_apply(uuid, jsonb, boolean), seller_inventory_forecast(uuid, int),
  seller_products_bulk(uuid, uuid[], text, jsonb), admin_review_product(uuid, text, text), seller_product_resubmit(uuid)
  to authenticated;
revoke execute on function media_fetch(uuid) from public;
grant execute on function media_fetch(uuid) to anon, authenticated;
