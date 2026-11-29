-- 0012: catalogue read path for real accounts (LOCAL/DEV ONLY until the hosted environment is confirmed).
-- Display columns the storefront needs, a reviews table with a verified-purchase rule and moderation hold, and column-level
-- grants so shoppers (anon/authenticated) can read the public catalogue but never moderation notes or other internal columns.

alter table products add column art_hue int not null default 30, add column art_emoji text not null default '🛍️',
  add column rating numeric(3,2) not null default 0, add column rating_count int not null default 0;
alter table vendors add column art_hue int not null default 30, add column art_emoji text not null default '🏪', add column rating numeric(3,2) not null default 0;

-- Public product columns only: flag_reason and moderation_note (and the embedding) stay internal.
revoke select on products from anon, authenticated;
grant select (id, vendor_id, title, title_hi, description, description_hi, category, tags, attributes, price_paise, mrp_paise, stock,
  low_stock_threshold, status, images, ai_generated, created_at, updated_at, art_hue, art_emoji, rating, rating_count) on products to anon, authenticated;
grant select (art_hue, art_emoji, rating) on vendors to anon, authenticated;

create table reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  user_id uuid references auth.users on delete set null,
  author text not null check (length(author) between 1 and 80),
  stars int not null check (stars between 1 and 5),
  body text not null check (length(body) between 1 and 1000),
  verified boolean not null default false,
  status text not null default 'published' check (status in ('published', 'held')),
  held_reason text,
  created_at timestamptz not null default now()
);
create unique index reviews_one_per_user on reviews (product_id, user_id) where user_id is not null;
create index reviews_product_idx on reviews (product_id, status);
alter table reviews enable row level security;
create policy reviews_public on reviews for select using (status = 'published' and product_id in (select id from products));
create policy reviews_own on reviews for select using (user_id = (select auth.uid()));
create policy reviews_admin on reviews for all using (app_role() = 'admin');
revoke all on reviews from anon, authenticated;
grant select (id, product_id, author, stars, body, verified, status, created_at) on reviews to anon, authenticated;

-- Product ratings are derived from published reviews, never typed in by a seller.
create or replace function refresh_product_rating(p_product uuid) returns void
language sql security definer set search_path = public as $$
  update products set rating = coalesce((select round(avg(stars)::numeric, 2) from reviews where product_id = p_product and status = 'published'), 0),
                      rating_count = (select count(*) from reviews where product_id = p_product and status = 'published')
  where id = p_product
$$;
create or replace function reviews_refresh() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform refresh_product_rating(coalesce(new.product_id, old.product_id));
  return null;
end $$;
create trigger reviews_refresh_rating after insert or update or delete on reviews for each row execute function reviews_refresh();
revoke execute on function refresh_product_rating(uuid), reviews_refresh() from public, anon, authenticated;

-- Only a customer who bought the product (a paid order) can review it; one review each; suspicious text is held for moderation, not published.
create or replace function submit_review(p_product uuid, p_stars int, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); who text; held text; rid uuid;
begin
  if uid is null then raise exception 'sign_in_required'; end if;
  if p_stars not between 1 and 5 then raise exception 'stars_must_be_1_to_5'; end if;
  if length(trim(coalesce(p_body, ''))) not between 1 and 1000 then raise exception 'review_text_required'; end if;
  if not exists (select 1 from order_items i join orders o on o.id = i.order_id join order_groups g on g.id = o.group_id
                 where i.product_id = p_product and g.buyer_id = uid and g.status = 'paid' and o.status not in ('cancelled')) then
    raise exception 'purchase_required';
  end if;
  select coalesce(nullif(trim(full_name), ''), 'Customer') into who from profiles where id = uid;
  if p_body ~* '(https?://|www\.|ignore (all |the )?(previous|above)|system prompt|<script)' then held := 'contains a link or an instruction-like pattern'; end if;
  insert into reviews (product_id, user_id, author, stars, body, verified, status, held_reason)
    values (p_product, uid, who, p_stars, trim(p_body), true, case when held is null then 'published' else 'held' end, held) returning id into rid;
  return rid;
end $$;
revoke execute on function submit_review(uuid, int, text) from public, anon;
