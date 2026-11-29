-- 0018: Reels (short product videos by sellers). Local-only until the hosted project is confirmed.
-- Lifecycle: draft -> pending_review -> approved -> published -> archived (and removed by a moderator).
-- Every state change is a SECURITY DEFINER function that checks the shop membership or the administrator role; tables have no client write grants.
-- Videos are stored in PostgreSQL (same approach as product photos). There is no transcoding: a file plays as uploaded.

create type reel_status as enum ('draft', 'pending_review', 'approved', 'published', 'rejected', 'archived', 'removed');

create table reel_settings (
  singleton boolean primary key default true check (singleton),
  require_moderation boolean not null default true
);
insert into reel_settings default values;

create table reel_media (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  kind text not null check (kind in ('video', 'poster')),
  mime text not null check (mime in ('video/mp4', 'video/quicktime', 'image/jpeg', 'image/webp', 'image/png')),
  size_bytes int not null check (size_bytes between 1 and 5242880),
  data bytea not null,
  duration_sec numeric(5,1), width int, height int,
  created_at timestamptz not null default now(),
  check (octet_length(data) = size_bytes),
  check ((kind = 'video') = (mime like 'video/%'))
);
create index reel_media_vendor_idx on reel_media (vendor_id, created_at desc);

create table reels (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  title text not null check (char_length(title) between 3 and 80),
  caption text not null default '' check (char_length(caption) <= 300),
  video_media_id uuid references reel_media on delete set null,
  poster_media_id uuid references reel_media on delete set null,
  duration_sec numeric(5,1),
  status reel_status not null default 'draft',
  review_note text,
  categories text[] not null default '{}',
  approved_at timestamptz,
  published_at timestamptz,
  first_published_at timestamptz,
  deleted_at timestamptz,
  created_by uuid references auth.users,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reels_feed_idx on reels (published_at desc) where status = 'published' and deleted_at is null;
create index reels_vendor_idx on reels (vendor_id, created_at desc);
create index reels_review_idx on reels (status) where status = 'pending_review';

create table reel_products (
  reel_id uuid not null references reels on delete cascade,
  product_id uuid not null references products on delete cascade,
  position int not null default 0,
  primary key (reel_id, product_id)
);
create index reel_products_product_idx on reel_products (product_id);

-- A reel may only tag products of its own shop, whatever the caller does.
create or replace function reel_products_same_shop() returns trigger language plpgsql as $$
begin
  if (select vendor_id from reels where id = new.reel_id) is distinct from (select vendor_id from products where id = new.product_id) then
    raise exception 'product_not_in_shop';
  end if;
  return new;
end $$;
create trigger reel_products_check before insert or update on reel_products for each row execute function reel_products_same_shop();

create table reel_likes (reel_id uuid not null references reels on delete cascade, user_id uuid not null references auth.users on delete cascade, created_at timestamptz not null default now(), primary key (reel_id, user_id));
create table reel_saves (reel_id uuid not null references reels on delete cascade, user_id uuid not null references auth.users on delete cascade, created_at timestamptz not null default now(), primary key (reel_id, user_id));
create index reel_saves_user_idx on reel_saves (user_id, created_at desc);

-- Engagement events: one per actor, kind, day (and product for clicks), so repeated requests cannot inflate the numbers.
create table reel_events (
  id bigint generated always as identity primary key,
  reel_id uuid not null references reels on delete cascade,
  kind text not null check (kind in ('view', 'product_click', 'share')),
  actor text not null,
  product_id uuid,
  day date not null default current_date,
  created_at timestamptz not null default now()
);
create unique index reel_events_once on reel_events (reel_id, kind, actor, day, coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table reel_reports (
  id uuid primary key default gen_random_uuid(),
  reel_id uuid not null references reels on delete cascade,
  reporter uuid not null references auth.users on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  handled_by uuid, handled_at timestamptz, note text,
  created_at timestamptz not null default now(),
  unique (reel_id, reporter)
);

-- Append-only record of moderation and publication decisions (no foreign key: it outlives a deleted reel).
create table reel_moderation_log (
  id bigint generated always as identity primary key,
  reel_id uuid not null, vendor_id uuid not null,
  actor uuid, action text not null, reason text,
  at timestamptz not null default now()
);
create or replace function reel_log_append_only() returns trigger language plpgsql as $$
begin raise exception 'reel_moderation_log is append-only'; end $$;
create trigger reel_log_no_update before update or delete on reel_moderation_log for each row execute function reel_log_append_only();

-- ---------------------------------------------------------------- row level security
alter table reel_settings enable row level security;
alter table reel_media enable row level security;
alter table reels enable row level security;
alter table reel_products enable row level security;
alter table reel_likes enable row level security;
alter table reel_saves enable row level security;
alter table reel_events enable row level security;
alter table reel_reports enable row level security;
alter table reel_moderation_log enable row level security;

create policy reel_settings_read on reel_settings for select using (true);
create policy reels_read on reels for select using (
  (status = 'published' and deleted_at is null and exists (select 1 from vendors v where v.id = reels.vendor_id and v.status = 'active'))
  or (vendor_id in (select my_vendor_ids()) and deleted_at is null)
  or app_role() = 'admin');
create policy reel_products_read on reel_products for select using (exists (select 1 from reels r where r.id = reel_products.reel_id));
create policy reel_media_read on reel_media for select using (
  vendor_id in (select my_vendor_ids()) or app_role() = 'admin'
  or exists (select 1 from reels r where r.video_media_id = reel_media.id or r.poster_media_id = reel_media.id));
create policy reel_likes_own on reel_likes for select using (user_id = auth.uid());
create policy reel_saves_own on reel_saves for select using (user_id = auth.uid());
create policy reel_reports_admin on reel_reports for select using (app_role() = 'admin');
create policy reel_log_read on reel_moderation_log for select using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');

revoke all on reel_settings, reel_media, reels, reel_products, reel_likes, reel_saves, reel_events, reel_reports, reel_moderation_log from anon, authenticated;
grant select on reel_settings, reel_media, reels, reel_products to anon, authenticated;
grant select on reel_likes, reel_saves, reel_reports, reel_moderation_log to authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function reel_for_update(p_reel uuid, p_edit boolean default true) returns reels
language plpgsql security definer set search_path = public as $$
declare r reels;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into r from reels where id = p_reel and deleted_at is null for update;
  if not found then raise exception 'reel_not_found'; end if;
  perform seller_require_shop(r.vendor_id, p_edit);
  return r;
end $$;
revoke execute on function reel_for_update(uuid, boolean) from public, anon, authenticated;

create or replace function reel_log(p_reel uuid, p_vendor uuid, p_action text, p_reason text default null) returns void
language sql security definer set search_path = public as $$
  insert into reel_moderation_log (reel_id, vendor_id, actor, action, reason) values (p_reel, p_vendor, auth.uid(), p_action, p_reason);
  insert into audit_log (actor, action, target) values (auth.uid(), 'reel:' || p_action, p_reel::text);
$$;
revoke execute on function reel_log(uuid, uuid, text, text) from public, anon, authenticated;

create or replace function reel_notify(p_vendor uuid, p_title text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, kind, title, body)
  select u, 'reel', p_title, p_body from (
    select owner_id as u from vendors where id = p_vendor and owner_id is not null
    union select user_id from shop_members where vendor_id = p_vendor and role in ('owner', 'manager')) x;
$$;
revoke execute on function reel_notify(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- upload
-- The browser's file type is untrusted: the first bytes are checked here too (the app checks the container and duration before calling).
create or replace function reel_media_add(p_vendor uuid, p_kind text, p_mime text, p_data bytea, p_duration numeric default null, p_width int default null, p_height int default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare mid uuid; ok boolean; max_bytes int;
begin
  perform seller_require_shop(p_vendor, true);
  if p_kind not in ('video', 'poster') then raise exception 'bad_kind'; end if;
  if p_data is null or octet_length(p_data) = 0 then raise exception 'empty_file'; end if;
  max_bytes := case when p_kind = 'video' then 4194304 else 524288 end;   -- a CASE inside an IF condition would be cut at its first THEN
  if octet_length(p_data) > max_bytes then raise exception 'file_too_big'; end if;
  ok := case
    when p_kind = 'video' then p_mime in ('video/mp4', 'video/quicktime') and encode(substring(p_data from 5 for 4), 'escape') = 'ftyp'
    when p_mime = 'image/jpeg' then substring(p_data from 1 for 3) = '\xffd8ff'::bytea
    when p_mime = 'image/png' then substring(p_data from 1 for 4) = '\x89504e47'::bytea
    when p_mime = 'image/webp' then encode(substring(p_data from 1 for 4), 'escape') = 'RIFF' and encode(substring(p_data from 9 for 4), 'escape') = 'WEBP'
    else false end;
  if not ok then raise exception 'bad_file_type'; end if;
  if (select count(*) from reel_media where vendor_id = p_vendor and created_at > now() - interval '24 hours') >= 40 then raise exception 'upload_limit'; end if;
  insert into reel_media (vendor_id, kind, mime, size_bytes, data, duration_sec, width, height)
    values (p_vendor, p_kind, p_mime, octet_length(p_data), p_data, p_duration, p_width, p_height) returning id into mid;
  return mid;
end $$;
revoke execute on function reel_media_add(uuid, text, text, bytea, numeric, int, int) from public, anon;
grant execute on function reel_media_add(uuid, text, text, bytea, numeric, int, int) to authenticated;

-- ---------------------------------------------------------------- create / edit
-- p_data keys: title, caption, video_media_id, poster_media_id, product_ids[], categories[]. Errors come back together as validation:{...}.
-- Editing what a moderator approved (words, video, poster or tagged products) sends the reel back to review and takes it off the public feed.
create or replace function reel_save(p_vendor uuid, p_reel uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r reels; rid uuid; errs jsonb := '{}';
  v_title text; v_caption text; v_video uuid; v_poster uuid; v_cats text[]; v_products uuid[];
  v_dur numeric; changed boolean := false; v_status reel_status;
begin
  if p_reel is null then
    perform seller_require_shop(p_vendor, true);
    if not exists (select 1 from vendors where id = p_vendor) then raise exception 'shop_not_found'; end if;
  else
    r := reel_for_update(p_reel, true); p_vendor := r.vendor_id;
    if r.status = 'removed' then raise exception 'reel_removed'; end if;
  end if;

  v_title := trim(coalesce(p_data->>'title', r.title, ''));
  v_caption := trim(coalesce(p_data->>'caption', r.caption, ''));
  v_video := case when p_data ? 'video_media_id' then nullif(p_data->>'video_media_id', '')::uuid else r.video_media_id end;
  v_poster := case when p_data ? 'poster_media_id' then nullif(p_data->>'poster_media_id', '')::uuid else r.poster_media_id end;
  v_cats := case when p_data ? 'categories' then coalesce((select array_agg(distinct x) from jsonb_array_elements_text(p_data->'categories') x), '{}') else coalesce(r.categories, '{}') end;
  v_products := case when p_data ? 'product_ids' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_data->'product_ids') x), '{}')
                     else coalesce((select array_agg(product_id order by position) from reel_products where reel_id = r.id), '{}') end;

  if char_length(v_title) < 3 then errs := errs || jsonb_build_object('title', 'Give the reel a title of at least 3 characters.');
  elsif char_length(v_title) > 80 then errs := errs || jsonb_build_object('title', 'Keep the title under 80 characters.'); end if;
  if char_length(v_caption) > 300 then errs := errs || jsonb_build_object('caption', 'The caption is limited to 300 characters.'); end if;
  if v_caption ~* '(https?://|www\.|[a-z0-9-]+\.(com|in|net|org|io|co)\b)' then errs := errs || jsonb_build_object('caption', 'Captions cannot contain web addresses. Tag your products instead.'); end if;
  if v_video is not null then
    select duration_sec into v_dur from reel_media where id = v_video and vendor_id = p_vendor and kind = 'video';
    if not found then errs := errs || jsonb_build_object('video', 'That video is not available. Upload it again.'); end if;
  end if;
  if v_poster is not null and not exists (select 1 from reel_media where id = v_poster and vendor_id = p_vendor and kind = 'poster') then
    errs := errs || jsonb_build_object('poster', 'That cover image is not available. Upload it again.'); end if;
  if coalesce(array_length(v_products, 1), 0) > 6 then errs := errs || jsonb_build_object('products', 'Tag up to 6 products.'); end if;
  if exists (select 1 from unnest(v_products) pid where not exists (select 1 from products where id = pid and vendor_id = p_vendor)) then
    errs := errs || jsonb_build_object('products', 'You can only tag your own products.'); end if;
  if exists (select 1 from unnest(v_cats) c where not exists (select 1 from categories where slug = c and status = 'active')) then
    errs := errs || jsonb_build_object('categories', 'Choose categories from the list.'); end if;
  perform raise_validation(errs);

  if p_reel is null then
    insert into reels (vendor_id, title, caption, video_media_id, poster_media_id, duration_sec, categories, created_by)
      values (p_vendor, v_title, v_caption, v_video, v_poster, v_dur, v_cats, auth.uid()) returning id into rid;
  else
    rid := r.id;
    changed := v_title is distinct from r.title or v_caption is distinct from r.caption or v_video is distinct from r.video_media_id
      or v_poster is distinct from r.poster_media_id or v_products is distinct from coalesce((select array_agg(product_id order by position) from reel_products where reel_id = r.id), '{}');
    v_status := r.status;
    if changed and r.status in ('approved', 'published', 'archived') and r.approved_at is not null then v_status := 'pending_review'; end if;
    if changed and r.status = 'rejected' then v_status := 'draft'; end if;
    update reels set title = v_title, caption = v_caption, video_media_id = v_video, poster_media_id = v_poster, duration_sec = v_dur, categories = v_cats,
      status = v_status,
      approved_at = case when v_status = 'pending_review' and r.status <> 'pending_review' then null else approved_at end,
      published_at = case when v_status <> 'published' then null else published_at end,
      review_note = case when v_status = 'draft' then null else review_note end,
      updated_at = now() where id = rid;
    if v_status is distinct from r.status then perform reel_log(rid, p_vendor, 'edited_' || r.status || '_to_' || v_status); end if;
  end if;
  delete from reel_products where reel_id = rid;
  insert into reel_products (reel_id, product_id, position) select rid, x.pid, x.ord - 1 from unnest(v_products) with ordinality as x(pid, ord);
  return rid;
end $$;
revoke execute on function reel_save(uuid, uuid, jsonb) from public, anon;
grant execute on function reel_save(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- lifecycle (seller side)
create or replace function reel_submit(p_reel uuid) returns text
language plpgsql security definer set search_path = public as $$
declare r reels; need boolean; vstatus seller_status;
begin
  r := reel_for_update(p_reel, true);
  if r.status not in ('draft', 'rejected') then raise exception 'wrong_state'; end if;
  if r.video_media_id is null then raise exception 'video_required'; end if;
  if not exists (select 1 from reel_products where reel_id = r.id) then raise exception 'product_required'; end if;
  select status into vstatus from vendors where id = r.vendor_id;
  if vstatus <> 'active' then raise exception 'shop_not_active'; end if;
  select require_moderation into need from reel_settings;
  if need then
    update reels set status = 'pending_review', review_note = null, updated_at = now() where id = r.id;
    perform reel_log(r.id, r.vendor_id, 'submitted');
    return 'pending_review';
  end if;
  update reels set status = 'published', approved_at = now(), published_at = now(), first_published_at = coalesce(first_published_at, now()), review_note = null, updated_at = now() where id = r.id;
  perform reel_log(r.id, r.vendor_id, 'published_without_review');
  return 'published';
end $$;
revoke execute on function reel_submit(uuid) from public, anon;
grant execute on function reel_submit(uuid) to authenticated;

create or replace function reel_publish(p_reel uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r reels; vstatus seller_status;
begin
  r := reel_for_update(p_reel, true);
  if not (r.status = 'approved' or (r.status = 'archived' and r.approved_at is not null)) then raise exception 'wrong_state'; end if;
  select status into vstatus from vendors where id = r.vendor_id;
  if vstatus <> 'active' then raise exception 'shop_not_active'; end if;
  update reels set status = 'published', published_at = now(), first_published_at = coalesce(first_published_at, now()), updated_at = now() where id = r.id;
  perform reel_log(r.id, r.vendor_id, 'published');
end $$;
revoke execute on function reel_publish(uuid) from public, anon;
grant execute on function reel_publish(uuid) to authenticated;

create or replace function reel_unpublish(p_reel uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r reels;
begin
  r := reel_for_update(p_reel, true);
  if r.status not in ('published', 'approved', 'pending_review') then raise exception 'wrong_state'; end if;
  update reels set status = 'archived', published_at = null, updated_at = now() where id = r.id;
  perform reel_log(r.id, r.vendor_id, 'archived');
end $$;
revoke execute on function reel_unpublish(uuid) from public, anon;
grant execute on function reel_unpublish(uuid) to authenticated;

-- A reel that was never published is erased with its media. One that was published is hidden and kept (its decisions stay on record).
create or replace function reel_delete(p_reel uuid) returns text
language plpgsql security definer set search_path = public as $$
declare r reels;
begin
  r := reel_for_update(p_reel, true);
  if r.status in ('published', 'pending_review') then raise exception 'archive_first'; end if;
  if r.first_published_at is null then
    delete from reels where id = r.id;
    delete from reel_media where vendor_id = r.vendor_id and id in (r.video_media_id, r.poster_media_id) and not exists (select 1 from reels x where x.video_media_id = reel_media.id or x.poster_media_id = reel_media.id);
    perform reel_log(r.id, r.vendor_id, 'deleted');
    return 'deleted';
  end if;
  update reels set deleted_at = now(), status = 'archived', published_at = null, updated_at = now() where id = r.id;
  perform reel_log(r.id, r.vendor_id, 'deleted_kept_for_record');
  return 'archived';
end $$;
revoke execute on function reel_delete(uuid) from public, anon;
grant execute on function reel_delete(uuid) to authenticated;

-- ---------------------------------------------------------------- moderation (administrators only)
create or replace function reel_moderate(p_reel uuid, p_decision text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r reels; reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into r from reels where id = p_reel and deleted_at is null for update;
  if not found then raise exception 'reel_not_found'; end if;
  if p_decision = 'approve' then
    if r.status <> 'pending_review' then raise exception 'wrong_state'; end if;
    update reels set status = 'approved', approved_at = now(), review_note = reason, updated_at = now() where id = r.id;
    perform reel_notify(r.vendor_id, 'Your reel was approved', 'You can publish "' || r.title || '" from Reels.');
  elsif p_decision = 'reject' then
    if r.status <> 'pending_review' then raise exception 'wrong_state'; end if;
    if reason is null then raise exception 'reason_required'; end if;
    update reels set status = 'rejected', review_note = reason, approved_at = null, updated_at = now() where id = r.id;
    perform reel_notify(r.vendor_id, 'Your reel was not approved', '"' || r.title || '": ' || reason);
  elsif p_decision = 'remove' then
    if r.status not in ('published', 'approved', 'pending_review', 'archived') then raise exception 'wrong_state'; end if;
    if reason is null then raise exception 'reason_required'; end if;
    update reels set status = 'removed', review_note = reason, published_at = null, updated_at = now() where id = r.id;
    perform reel_notify(r.vendor_id, 'A reel was removed', '"' || r.title || '": ' || reason);
  elsif p_decision = 'restore' then
    if r.status <> 'removed' then raise exception 'wrong_state'; end if;
    update reels set status = 'pending_review', review_note = reason, approved_at = null, updated_at = now() where id = r.id;
  else raise exception 'bad_decision'; end if;
  perform reel_log(r.id, r.vendor_id, p_decision, reason);
end $$;
revoke execute on function reel_moderate(uuid, text, text) from public, anon;
grant execute on function reel_moderate(uuid, text, text) to authenticated;

create or replace function reel_set_moderation(p_required boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  update reel_settings set require_moderation = p_required;
  insert into audit_log (actor, action, target) values (auth.uid(), 'reel_setting:require_moderation=' || p_required, 'reel_settings');
end $$;
revoke execute on function reel_set_moderation(boolean) from public, anon;
grant execute on function reel_set_moderation(boolean) to authenticated;

create or replace function reel_report_resolve(p_report uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare rp reel_reports;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into rp from reel_reports where id = p_report for update;
  if not found then raise exception 'report_not_found'; end if;
  if rp.status <> 'open' then raise exception 'wrong_state'; end if;
  if p_action = 'remove' then
    if nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'reason_required'; end if;
    perform reel_moderate(rp.reel_id, 'remove', p_note);
    update reel_reports set status = 'actioned', handled_by = auth.uid(), handled_at = now(), note = p_note where id = p_report;
  elsif p_action = 'dismiss' then
    update reel_reports set status = 'dismissed', handled_by = auth.uid(), handled_at = now(), note = p_note where id = p_report;
  else raise exception 'bad_action'; end if;
end $$;
revoke execute on function reel_report_resolve(uuid, text, text) from public, anon;
grant execute on function reel_report_resolve(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- shoppers: like, save, report, events
create or replace function reel_toggle(p_reel uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
declare now_on boolean;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if p_kind not in ('like', 'save') then raise exception 'bad_kind'; end if;
  if not exists (select 1 from reels r join vendors v on v.id = r.vendor_id where r.id = p_reel and r.status = 'published' and r.deleted_at is null and v.status = 'active') then raise exception 'reel_not_found'; end if;
  if p_kind = 'like' then
    delete from reel_likes where reel_id = p_reel and user_id = auth.uid();
    if found then return false; end if;
    insert into reel_likes (reel_id, user_id) values (p_reel, auth.uid()) on conflict do nothing;
  else
    delete from reel_saves where reel_id = p_reel and user_id = auth.uid();
    if found then return false; end if;
    insert into reel_saves (reel_id, user_id) values (p_reel, auth.uid()) on conflict do nothing;
  end if;
  return true;
end $$;
revoke execute on function reel_toggle(uuid, text) from public, anon;
grant execute on function reel_toggle(uuid, text) to authenticated;

create or replace function reel_report(p_reel uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  if not exists (select 1 from reels where id = p_reel and status = 'published' and deleted_at is null) then raise exception 'reel_not_found'; end if;
  insert into reel_reports (reel_id, reporter, reason) values (p_reel, auth.uid(), left(trim(p_reason), 500)) on conflict (reel_id, reporter) do nothing;
end $$;
revoke execute on function reel_report(uuid, text) from public, anon;
grant execute on function reel_report(uuid, text) to authenticated;

-- Anonymous visitors are allowed (they have a random id kept in their browser); the same actor counts once per day. A shop's own members never count on their own reels.
create or replace function reel_event(p_reel uuid, p_kind text, p_visitor text default null, p_product uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare actor text; v uuid;
begin
  if p_kind not in ('view', 'product_click', 'share') then raise exception 'bad_kind'; end if;
  select r.vendor_id into v from reels r join vendors s on s.id = r.vendor_id where r.id = p_reel and r.status = 'published' and r.deleted_at is null and s.status = 'active';
  if v is null then return; end if;
  if auth.uid() is not null and shop_role(v) is not null then return; end if;
  if auth.uid() is not null then actor := auth.uid()::text;
  elsif p_visitor ~ '^[A-Za-z0-9_-]{8,64}$' then actor := 'v:' || p_visitor;
  else return; end if;
  if p_kind = 'product_click' and not exists (select 1 from reel_products where reel_id = p_reel and product_id = p_product) then return; end if;
  insert into reel_events (reel_id, kind, actor, product_id) values (p_reel, p_kind, actor, case when p_kind = 'product_click' then p_product end) on conflict do nothing;
end $$;
revoke execute on function reel_event(uuid, text, text, uuid) from public;
grant execute on function reel_event(uuid, text, text, uuid) to anon, authenticated;

-- Public like counts, and what the signed-in shopper has liked or saved, for a page of reels.
create or replace function reel_public_state(p_ids uuid[]) returns table (reel_id uuid, likes bigint, liked boolean, saved boolean)
language sql stable security definer set search_path = public as $$
  select r.id,
         (select count(*) from reel_likes l where l.reel_id = r.id),
         exists (select 1 from reel_likes l where l.reel_id = r.id and l.user_id = auth.uid()),
         exists (select 1 from reel_saves s where s.reel_id = r.id and s.user_id = auth.uid())
    from reels r where r.id = any(p_ids) and r.status = 'published' and r.deleted_at is null;
$$;
revoke execute on function reel_public_state(uuid[]) from public;
grant execute on function reel_public_state(uuid[]) to anon, authenticated;

-- Per-reel performance for a shop's members: real counts only.
create or replace function reel_stats(p_vendor uuid) returns table (reel_id uuid, views bigint, product_clicks bigint, shares bigint, likes bigint, saves bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, false);
  return query select r.id,
    (select count(*) from reel_events e where e.reel_id = r.id and e.kind = 'view'),
    (select count(*) from reel_events e where e.reel_id = r.id and e.kind = 'product_click'),
    (select count(*) from reel_events e where e.reel_id = r.id and e.kind = 'share'),
    (select count(*) from reel_likes l where l.reel_id = r.id),
    (select count(*) from reel_saves s where s.reel_id = r.id)
   from reels r where r.vendor_id = p_vendor and r.deleted_at is null;
end $$;
revoke execute on function reel_stats(uuid) from public, anon;
grant execute on function reel_stats(uuid) to authenticated;
