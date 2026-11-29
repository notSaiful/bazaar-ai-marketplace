-- 0010: Seller Growth Studio (campaigns, creatives, funnels, events, leads, assisted publishing) and order attribution.
-- LOCAL/DEV ONLY until the owner confirms the hosted project's environment: this file is NOT applied to hosted Supabase.
-- Honesty rules encoded in the schema: nothing can be recorded as "published" or "live" without a real provider connection
-- (posts end at 'published_manually' = the seller says they posted it themselves); ad spend is seller-reported, never invented;
-- AI output is stored as hypotheses with its provider/model/prompt version and a mocked flag.

-- Attribution columns on checkout (additive).
alter table order_groups add column campaign_id uuid, add column attribution jsonb not null default '{}';
create index order_groups_campaign_idx on order_groups (campaign_id) where campaign_id is not null;

create type campaign_status as enum ('draft', 'active', 'paused', 'ended');

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  objective text not null check (objective in ('sales', 'awareness', 'clearance', 'launch')),
  audience text, channel text not null default 'instagram' check (channel in ('instagram', 'facebook', 'youtube', 'whatsapp', 'email', 'other')),
  budget_paise bigint not null default 0 check (budget_paise >= 0),
  reported_spend_paise bigint check (reported_spend_paise >= 0),         -- entered by the seller; never estimated
  status campaign_status not null default 'draft',
  starts_on date, ends_on date,
  strategy jsonb not null default '{}',                                  -- AI hypotheses, validated by Zod before storing
  ai_meta jsonb not null default '{}',                                   -- provider, model, prompt version, mocked flag
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index campaigns_vendor_idx on campaigns (vendor_id, status);

create table campaign_products (
  campaign_id uuid not null references campaigns on delete cascade,
  product_id uuid not null references products,
  primary key (campaign_id, product_id)
);
create index campaign_products_product_idx on campaign_products (product_id);

create table campaign_assets (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns on delete cascade,
  kind text not null check (kind in ('caption', 'script', 'hashtags', 'reel_storyboard', 'thumbnail_brief')),
  title text not null, body jsonb not null,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  ai_generated boolean not null default true,
  warnings text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index campaign_assets_campaign_idx on campaign_assets (campaign_id);

create table funnel_pages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns on delete cascade,
  vendor_id uuid not null references vendors on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,60}$'),
  title text not null, sections jsonb not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(), published_at timestamptz
);
create index funnel_pages_campaign_idx on funnel_pages (campaign_id);

create table funnel_events (
  id bigint generated always as identity primary key,
  funnel_id uuid not null references funnel_pages on delete cascade,
  campaign_id uuid not null references campaigns on delete cascade,
  visitor text not null check (length(visitor) between 8 and 64),
  event text not null check (event in ('visit', 'product_view', 'add_to_cart', 'checkout_start', 'purchase', 'lead')),
  product_id uuid references products, utm jsonb not null default '{}', order_group_id uuid,
  at timestamptz not null default now()
);
create index funnel_events_campaign_idx on funnel_events (campaign_id, event);
create unique index funnel_events_purchase_once on funnel_events (order_group_id) where event = 'purchase';

create table marketing_leads (
  id uuid primary key default gen_random_uuid(),
  funnel_id uuid not null references funnel_pages on delete cascade,
  campaign_id uuid not null references campaigns on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  consent boolean not null check (consent),                              -- no consent, no row
  created_at timestamptz not null default now(),
  unique (funnel_id, email)
);

-- Assisted publishing: there is no API connection, so the end state is "the seller says they posted it", never "published".
create table social_posts (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns on delete cascade,
  vendor_id uuid not null references vendors on delete cascade,
  asset_id uuid references campaign_assets on delete set null,
  platform text not null check (platform in ('instagram', 'facebook', 'youtube', 'whatsapp', 'other')),
  caption text not null, scheduled_for timestamptz,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'ready_to_post', 'published_manually', 'skipped')),
  posted_url text, created_at timestamptz not null default now()
);
create index social_posts_vendor_idx on social_posts (vendor_id, scheduled_for);

/* ---------- RLS: sellers manage their own; anyone can read PUBLISHED funnel pages; events/leads are private ---------- */
alter table campaigns enable row level security;
alter table campaign_products enable row level security;
alter table campaign_assets enable row level security;
alter table funnel_pages enable row level security;
alter table funnel_events enable row level security;
alter table marketing_leads enable row level security;
alter table social_posts enable row level security;

create policy campaigns_owner on campaigns for all
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin')
  with check (vendor_id in (select my_vendor_ids()));
create policy campaign_products_owner on campaign_products for all
  using (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids())) or app_role() = 'admin')
  with check (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids()))
              and product_id in (select id from products where vendor_id in (select my_vendor_ids())));
create policy campaign_assets_owner on campaign_assets for all
  using (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids())) or app_role() = 'admin')
  with check (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids())));
create policy funnel_pages_public on funnel_pages for select using (status = 'published');
create policy funnel_pages_owner on funnel_pages for all
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin')
  with check (vendor_id in (select my_vendor_ids()));
create policy funnel_events_owner_read on funnel_events for select
  using (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids())) or app_role() = 'admin');
create policy leads_owner_read on marketing_leads for select
  using (campaign_id in (select id from campaigns where vendor_id in (select my_vendor_ids())) or app_role() = 'admin');
create policy social_posts_owner on social_posts for all
  using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin')
  with check (vendor_id in (select my_vendor_ids()));

-- Events and leads are written by server code only (service role), never directly by browsers.
revoke insert, update, delete on funnel_events, marketing_leads from anon, authenticated;
revoke all on funnel_events, marketing_leads from anon;

/* ---------- server functions ---------- */
create or replace function record_funnel_event(p_funnel uuid, p_visitor text, p_event text, p_product uuid default null, p_utm jsonb default '{}', p_group uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select campaign_id into c from funnel_pages where id = p_funnel and status = 'published';
  if c is null then raise exception 'funnel_not_published'; end if;
  if p_event = 'purchase' then raise exception 'purchase_events_are_recorded_by_the_database'; end if;
  insert into funnel_events (funnel_id, campaign_id, visitor, event, product_id, utm, order_group_id)
    values (p_funnel, c, p_visitor, p_event, p_product, coalesce(p_utm, '{}'), p_group);
end $$;

-- Funnel checkout: the same atomic create_checkout, restricted to the campaign's own products, tagged for attribution.
create or replace function create_funnel_checkout(p_funnel uuid, p_visitor text, p_buyer jsonb, p_lines jsonb, p_utm jsonb default '{}', p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f record; res jsonb; gid uuid; bad int;
begin
  select * into f from funnel_pages where id = p_funnel and status = 'published';
  if f.id is null then raise exception 'funnel_not_published'; end if;
  select count(*) into bad from jsonb_array_elements(p_lines) l
    where not exists (select 1 from campaign_products cp where cp.campaign_id = f.campaign_id and cp.product_id = (l->>'product_id')::uuid);
  if bad > 0 then raise exception 'product_not_in_this_funnel'; end if;
  res := create_checkout(p_buyer, p_lines, p_idempotency_key);
  gid := (res->>'group_id')::uuid;
  if not coalesce((res->>'replayed')::boolean, false) then
    update order_groups set campaign_id = f.campaign_id,
      attribution = jsonb_build_object('funnel_id', f.id, 'visitor', p_visitor, 'utm', coalesce(p_utm, '{}'), 'model', 'last_funnel_checkout')
      where id = gid;
    insert into funnel_events (funnel_id, campaign_id, visitor, event, utm, order_group_id)
      values (f.id, f.campaign_id, p_visitor, 'checkout_start', coalesce(p_utm, '{}'), gid);
  end if;
  return res;
end $$;

-- A purchase is recorded by the database the moment a campaign-tagged group is paid: attribution cannot be forgotten or faked by a browser.
create or replace function record_campaign_purchase() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Never let marketing bookkeeping block a payment: only record when the group carries a funnel reference.
  if new.status = 'paid' and old.status is distinct from 'paid' and new.campaign_id is not null and (new.attribution->>'funnel_id') is not null then
    insert into funnel_events (funnel_id, campaign_id, visitor, event, utm, order_group_id)
      values ((new.attribution->>'funnel_id')::uuid, new.campaign_id, coalesce(new.attribution->>'visitor', 'unknown-visitor'),
              'purchase', coalesce(new.attribution->'utm', '{}'), new.id)
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger order_groups_record_purchase after update on order_groups for each row execute function record_campaign_purchase();

create or replace function record_lead(p_funnel uuid, p_email text, p_consent boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select campaign_id into c from funnel_pages where id = p_funnel and status = 'published';
  if c is null then raise exception 'funnel_not_published'; end if;
  if not coalesce(p_consent, false) then raise exception 'consent_required'; end if;
  insert into marketing_leads (funnel_id, campaign_id, email, consent) values (p_funnel, c, lower(trim(p_email)), true) on conflict do nothing;
end $$;

-- Measured campaign results. Every number is computed from real rows; what cannot be known is listed as unavailable, never guessed.
create or replace function campaign_report(p_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v uuid; vis int; views int; carts int; checkouts int; orders_n int; rev bigint; refunded bigint; commission bigint; spend bigint; roas numeric;
begin
  select vendor_id, reported_spend_paise into v, spend from campaigns where id = p_campaign;
  if v is null then raise exception 'campaign_not_found'; end if;
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' and v not in (select my_vendor_ids()) then
    raise exception 'not_your_campaign';
  end if;
  select count(distinct visitor) filter (where event = 'visit'), count(*) filter (where event = 'product_view'),
         count(*) filter (where event = 'add_to_cart'), count(distinct order_group_id) filter (where event = 'checkout_start')
    into vis, views, carts, checkouts from funnel_events where campaign_id = p_campaign;
  select count(distinct o.id), coalesce(sum(o.gross_paise), 0), coalesce(sum(o.refunded_paise), 0), coalesce(sum(o.commission_paise), 0)
    into orders_n, rev, refunded, commission
    from order_groups g join orders o on o.group_id = g.id
    where g.campaign_id = p_campaign and g.status = 'paid' and o.vendor_id = v;
  roas := case when spend is not null and spend > 0 then round((rev - refunded)::numeric / spend, 2) end;
  return jsonb_build_object(
    'campaign_id', p_campaign,
    'measured', jsonb_build_object('visitors', vis, 'product_views', views, 'add_to_cart', carts, 'checkouts_started', checkouts,
      'orders', orders_n, 'revenue_paise', rev, 'refunded_paise', refunded, 'net_revenue_paise', rev - refunded,
      'platform_commission_paise', commission,
      'visitor_to_order_rate', case when vis > 0 then round(orders_n::numeric / vis, 4) end,
      'average_order_value_paise', case when orders_n > 0 then round(rev::numeric / orders_n) end),
    'seller_reported', jsonb_build_object('ad_spend_paise', spend, 'roas', roas),
    'unavailable', jsonb_build_array('impressions', 'reach', 'platform_clicks', 'ad_platform_spend'),
    'basis', 'First-party events on the funnel plus real paid orders created through it. Orders placed outside the funnel are not attributed.');
end $$;

revoke execute on function record_funnel_event(uuid, text, text, uuid, jsonb, uuid), create_funnel_checkout(uuid, text, jsonb, jsonb, jsonb, text),
  record_lead(uuid, text, boolean), record_campaign_purchase() from public, anon, authenticated;
revoke execute on function campaign_report(uuid) from public, anon;
