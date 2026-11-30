-- 0023: Shop operations: team invitations and permissions, shop settings, seller CRM, buyer/seller messaging. Local only until the hosted project is confirmed.
--
-- Roles (unchanged): owner, manager, staff.
--   owner    everything, including team, invitations, settings, blocking
--   manager  products, inventory, orders, returns, support replies, promotions, customers (CRM), messages (reply, block)
--   staff    read-only everywhere they can see plus order fulfilment; no customer data (CRM), no replies
-- Invitations carry a random token that is shown once to the owner (Bazaar sends no e-mail yet) and stored only as a hash; they expire after 7 days, can be revoked,
-- and can only be accepted by the signed-in person whose verified e-mail address matches.

-- ---------------------------------------------------------------- team
create table shop_invitations (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 5 and 120),
  role text not null check (role in ('manager', 'staff')),
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  invited_by uuid not null references auth.users,
  expires_at timestamptz not null,
  accepted_by uuid references auth.users, accepted_at timestamptz,
  revoked_by uuid references auth.users, revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index shop_invitations_vendor_idx on shop_invitations (vendor_id, status);
create table team_events (
  id bigint generated always as identity primary key,
  vendor_id uuid not null references vendors on delete cascade,
  actor uuid, kind text not null, subject text, detail text, at timestamptz not null default now()
);
create index team_events_vendor_idx on team_events (vendor_id, id desc);
create or replace function team_events_append_only() returns trigger language plpgsql as $$ begin raise exception 'team_events is append-only'; end $$;
create trigger team_events_no_update before update or delete on team_events for each row execute function team_events_append_only();
alter table shop_invitations enable row level security;
alter table team_events enable row level security;
revoke all on shop_invitations, team_events from anon, authenticated;       -- read only through team_overview (owner), never the token hash

create or replace function team_event(p_vendor uuid, p_kind text, p_subject text, p_detail text default null) returns void
language sql security definer set search_path = public as $$ insert into team_events (vendor_id, actor, kind, subject, detail) values (p_vendor, auth.uid(), p_kind, p_subject, p_detail) $$;
revoke execute on function team_event(uuid, text, text, text) from public, anon, authenticated;
create or replace function team_require_owner(p_vendor uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if shop_role(p_vendor) is null then raise exception 'shop_not_found'; end if;
  if shop_role(p_vendor) <> 'owner' then raise exception 'only_the_owner'; end if;
end $$;
revoke execute on function team_require_owner(uuid) from public, anon, authenticated;

create or replace function team_invite(p_vendor uuid, p_email text, p_role text) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email, ''))); tok text; v vendors;
begin
  perform team_require_owner(p_vendor);
  select * into v from vendors where id = p_vendor;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(em) > 120 then raise exception 'bad_email'; end if;
  if p_role not in ('manager', 'staff') then raise exception 'bad_role'; end if;
  if exists (select 1 from shop_members m join auth.users u on u.id = m.user_id where m.vendor_id = p_vendor and lower(u.email) = em) then raise exception 'already_member'; end if;
  if (select count(*) from shop_invitations where vendor_id = p_vendor and status = 'pending' and expires_at > now()) >= 20 then raise exception 'too_many_invitations'; end if;
  update shop_invitations set status = 'revoked', revoked_by = auth.uid(), revoked_at = now() where vendor_id = p_vendor and email = em and status = 'pending';
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into shop_invitations (vendor_id, email, role, token_hash, invited_by, expires_at) values (p_vendor, em, p_role, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), auth.uid(), now() + interval '7 days');
  perform team_event(p_vendor, 'invited', em, p_role);
  insert into audit_log (actor, action, target) values (auth.uid(), 'team_invited:' || p_role, p_vendor::text || ':' || em);
  return tok;
end $$;

-- What the accept page shows: only the shop, the role, and whether the signed-in person's e-mail is the invited one. Never the invited address.
create or replace function team_invitation_preview(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i shop_invitations; me text; v vendors; verified boolean;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into i from shop_invitations where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if not found then raise exception 'invitation_not_found'; end if;
  select * into v from vendors where id = i.vendor_id;
  select lower(u.email), u.email_confirmed_at is not null into me, verified from auth.users u where u.id = auth.uid();
  return jsonb_build_object('shop', v.name, 'role', i.role, 'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
    'expires_at', i.expires_at, 'email_matches', me = i.email, 'verified', coalesce(verified, false), 'already_member', shop_role(i.vendor_id) is not null);
end $$;

create or replace function team_accept(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare i shop_invitations; me text; verified boolean; v vendors;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into i from shop_invitations where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') for update;
  if not found then raise exception 'invitation_not_found'; end if;
  if i.status = 'revoked' then raise exception 'invitation_revoked'; end if;
  if i.status = 'accepted' then raise exception 'invitation_used'; end if;
  if i.expires_at <= now() then raise exception 'invitation_expired'; end if;
  select lower(u.email), u.email_confirmed_at is not null into me, verified from auth.users u where u.id = auth.uid();
  if me is distinct from i.email then raise exception 'wrong_account'; end if;
  if not coalesce(verified, false) then raise exception 'email_not_verified'; end if;
  select * into v from vendors where id = i.vendor_id;
  if shop_role(i.vendor_id) is not null then raise exception 'already_member'; end if;
  insert into shop_members (vendor_id, user_id, role) values (i.vendor_id, auth.uid(), i.role);
  update shop_invitations set status = 'accepted', accepted_by = auth.uid(), accepted_at = now() where id = i.id;
  perform team_event(i.vendor_id, 'accepted', i.email, i.role);
  insert into audit_log (actor, action, target) values (auth.uid(), 'team_accepted:' || i.role, i.vendor_id::text || ':' || auth.uid()::text);
  insert into notifications (user_id, kind, title, body) values (v.owner_id, 'team', 'A new team member joined ' || v.name, i.email || ' joined as ' || i.role || '.');
  return i.vendor_id;
end $$;

create or replace function team_revoke_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i shop_invitations;
begin
  select * into i from shop_invitations where id = p_invite for update;
  if not found then raise exception 'invitation_not_found'; end if;
  perform team_require_owner(i.vendor_id);
  if i.status <> 'pending' then raise exception 'wrong_state'; end if;
  update shop_invitations set status = 'revoked', revoked_by = auth.uid(), revoked_at = now() where id = p_invite;
  perform team_event(i.vendor_id, 'invitation_revoked', i.email, null);
end $$;

create or replace function team_set_role(p_vendor uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare m shop_members; em text;
begin
  perform team_require_owner(p_vendor);
  if p_role not in ('manager', 'staff') then raise exception 'bad_role'; end if;
  select * into m from shop_members where vendor_id = p_vendor and user_id = p_user for update;
  if not found then raise exception 'member_not_found'; end if;
  if m.role = 'owner' then raise exception 'cannot_change_owner'; end if;
  update shop_members set role = p_role where vendor_id = p_vendor and user_id = p_user;
  select email into em from auth.users where id = p_user;
  perform team_event(p_vendor, 'role_changed', em, m.role || ' -> ' || p_role);
  insert into audit_log (actor, action, target) values (auth.uid(), 'shop_member_set:' || p_role, p_vendor::text || ':' || p_user::text);
end $$;

create or replace function team_remove(p_vendor uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m shop_members; em text;
begin
  perform team_require_owner(p_vendor);
  select * into m from shop_members where vendor_id = p_vendor and user_id = p_user for update;
  if not found then raise exception 'member_not_found'; end if;
  if m.role = 'owner' then raise exception 'cannot_change_owner'; end if;
  delete from shop_members where vendor_id = p_vendor and user_id = p_user;
  select email into em from auth.users where id = p_user;
  perform team_event(p_vendor, 'removed', em, m.role);
  insert into audit_log (actor, action, target) values (auth.uid(), 'shop_member_removed', p_vendor::text || ':' || p_user::text);
  insert into notifications (user_id, kind, title, body) values (p_user, 'team', 'You were removed from a shop team', 'You no longer have access to that shop.');
end $$;

create or replace function team_leave(p_vendor uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m shop_members; em text;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into m from shop_members where vendor_id = p_vendor and user_id = auth.uid() for update;
  if not found then raise exception 'member_not_found'; end if;
  if m.role = 'owner' then raise exception 'cannot_change_owner'; end if;
  delete from shop_members where vendor_id = p_vendor and user_id = auth.uid();
  select email into em from auth.users where id = auth.uid();
  perform team_event(p_vendor, 'left', em, m.role);
end $$;

create or replace function team_overview(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r text := shop_role(p_vendor);
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if r is null then raise exception 'shop_not_found'; end if;
  return jsonb_build_object('role', r,
    'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'role', m.role, 'since', m.created_at, 'you', m.user_id = auth.uid()) order by (m.role = 'owner') desc, m.created_at) from shop_members m join auth.users u on u.id = m.user_id where m.vendor_id = p_vendor), '[]'::jsonb),
    'invitations', case when r = 'owner' then coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role, 'created_at', i.created_at, 'expires_at', i.expires_at,
        'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end) order by i.created_at desc) from (select * from shop_invitations where vendor_id = p_vendor order by created_at desc limit 30) i), '[]'::jsonb) end,
    'events', case when r = 'owner' then coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'subject', e.subject, 'detail', e.detail, 'at', e.at) order by e.id desc) from (select * from team_events where vendor_id = p_vendor order by id desc limit 30) e), '[]'::jsonb) end);
end $$;

-- ---------------------------------------------------------------- shop settings
alter table vendors add column description text check (description is null or char_length(description) <= 1000);
grant select (description) on vendors to anon, authenticated;
create table shop_settings (
  vendor_id uuid primary key references vendors on delete cascade,
  support_email text, support_phone text,
  handling_days int not null default 2 check (handling_days between 0 and 14),
  return_note text check (return_note is null or char_length(return_note) <= 600),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table shop_settings enable row level security;
revoke all on shop_settings from anon, authenticated;
create policy shop_settings_read on shop_settings for select using (vendor_id in (select my_vendor_ids()) or app_role() = 'admin');
grant select on shop_settings to authenticated;

create or replace function shop_settings_get(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v vendors; s shop_settings;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if shop_role(p_vendor) is null then raise exception 'shop_not_found'; end if;
  select * into v from vendors where id = p_vendor; select * into s from shop_settings where vendor_id = p_vendor;
  return jsonb_build_object('role', shop_role(p_vendor), 'name', v.name, 'tagline', v.tagline, 'city', v.city, 'description', v.description, 'slug', v.slug,
    'support_email', s.support_email, 'support_phone', s.support_phone, 'handling_days', coalesce(s.handling_days, 2), 'return_note', s.return_note);
end $$;

create or replace function shop_settings_save(p_vendor uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare errs jsonb := '{}'; nm text := trim(coalesce(p_data->>'name', '')); tg text := nullif(trim(coalesce(p_data->>'tagline', '')), ''); cy text := nullif(trim(coalesce(p_data->>'city', '')), '');
  ds text := nullif(trim(coalesce(p_data->>'description', '')), ''); em text := nullif(lower(trim(coalesce(p_data->>'support_email', ''))), ''); ph text := nullif(regexp_replace(coalesce(p_data->>'support_phone', ''), '[\s-]', '', 'g'), '');
  hd int; rn text := nullif(trim(coalesce(p_data->>'return_note', '')), '');
begin
  perform team_require_owner(p_vendor);
  if char_length(nm) < 2 or char_length(nm) > 60 then errs := errs || jsonb_build_object('name', 'Shop name must be 2 to 60 characters.'); end if;
  if tg is not null and char_length(tg) > 90 then errs := errs || jsonb_build_object('tagline', 'Keep the tagline under 90 characters.'); end if;
  if cy is not null and char_length(cy) > 60 then errs := errs || jsonb_build_object('city', 'City is too long.'); end if;
  if ds is not null and char_length(ds) > 1000 then errs := errs || jsonb_build_object('description', 'Keep the description under 1,000 characters.'); end if;
  if em is not null and (em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(em) > 120) then errs := errs || jsonb_build_object('support_email', 'Enter a valid e-mail address.'); end if;
  if ph is not null and ph !~ '^(\+91)?[6-9][0-9]{9}$' then errs := errs || jsonb_build_object('support_phone', 'Enter a 10-digit Indian mobile number.'); end if;
  begin hd := coalesce(nullif(p_data->>'handling_days', ''), '2')::int; exception when others then hd := -1; end;
  if hd < 0 or hd > 14 then errs := errs || jsonb_build_object('handling_days', 'Dispatch time must be 0 to 14 days.'); end if;
  if rn is not null and char_length(rn) > 600 then errs := errs || jsonb_build_object('return_note', 'Keep the note under 600 characters.'); end if;
  perform raise_validation(errs);
  update vendors set name = nm, tagline = tg, city = cy, description = ds where id = p_vendor;
  insert into shop_settings (vendor_id, support_email, support_phone, handling_days, return_note, updated_by) values (p_vendor, em, ph, hd, rn, auth.uid())
    on conflict (vendor_id) do update set support_email = excluded.support_email, support_phone = excluded.support_phone, handling_days = excluded.handling_days, return_note = excluded.return_note, updated_by = auth.uid(), updated_at = now();
  perform team_event(p_vendor, 'settings_saved', null, null);
  insert into audit_log (actor, action, target) values (auth.uid(), 'shop_settings_saved', p_vendor::text);
end $$;

-- ---------------------------------------------------------------- seller CRM: only customers who bought from this shop, and only what the shop needs
create table shop_customer_notes (
  vendor_id uuid not null references vendors on delete cascade,
  buyer_id uuid not null references auth.users on delete cascade,
  note text check (note is null or char_length(note) <= 1000),
  tags text[] not null default '{}' check (cardinality(tags) <= 5),
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (vendor_id, buyer_id)
);
alter table shop_customer_notes enable row level security;
revoke all on shop_customer_notes from anon, authenticated;

create or replace function shop_has_customer(p_vendor uuid, p_buyer uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from orders o join order_groups g on g.id = o.group_id where o.vendor_id = p_vendor and g.buyer_id = p_buyer and g.status = 'paid')
$$;
revoke execute on function shop_has_customer(uuid, uuid) from public, anon, authenticated;

-- Segments: new = one order in the last 90 days; repeat = 2 or more orders; lapsed = last order over 90 days ago; high_value = ₹5,000 or more kept after refunds.
create or replace function seller_customers(p_vendor uuid, p_segment text default null, p_search text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(trim(coalesce(p_search, '')), '');
begin
  perform seller_require_shop(p_vendor, true);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.last_order_at desc) from (
    select * from (
      select g.buyer_id as customer, split_part(coalesce(max(g.customer_name), 'Customer'), ' ', 1) as first_name, max(g.city) as city, count(distinct o.id)::int as orders,
             coalesce(sum(o.gross_paise - o.refunded_paise), 0)::float8 as spent, min(o.created_at) as first_order_at, max(o.created_at) as last_order_at,
             coalesce(n.tags, '{}') as tags, n.note,
             case when count(distinct o.id) >= 2 then 'repeat' when max(o.created_at) < now() - interval '90 days' then 'lapsed' else 'new' end as kind,
             (max(o.created_at) < now() - interval '90 days') as lapsed, (coalesce(sum(o.gross_paise - o.refunded_paise), 0) >= 500000) as high_value
        from orders o join order_groups g on g.id = o.group_id left join shop_customer_notes n on n.vendor_id = o.vendor_id and n.buyer_id = g.buyer_id
       where o.vendor_id = p_vendor and g.status = 'paid' group by g.buyer_id, n.tags, n.note) c
     where (p_segment is null or (p_segment = 'repeat' and c.orders >= 2) or (p_segment = 'new' and c.orders = 1 and not c.lapsed) or (p_segment = 'lapsed' and c.lapsed) or (p_segment = 'high_value' and c.high_value))
       and (q is null or c.first_name ilike '%' || q || '%' or c.city ilike '%' || q || '%' or q = any (c.tags))
     limit 300) x), '[]'::jsonb);
end $$;

create or replace function seller_customer_note_save(p_vendor uuid, p_buyer uuid, p_note text, p_tags text[]) returns void
language plpgsql security definer set search_path = public as $$
declare nt text := nullif(trim(coalesce(p_note, '')), ''); tg text[]; t text;
begin
  perform seller_require_shop(p_vendor, true);
  if not shop_has_customer(p_vendor, p_buyer) then raise exception 'customer_not_found'; end if;
  if nt is not null and char_length(nt) > 1000 then raise exception 'note_too_long'; end if;
  tg := '{}';
  foreach t in array coalesce(p_tags, '{}') loop
    t := lower(trim(t)); if t = '' then continue; end if;
    if t !~ '^[a-z0-9][a-z0-9 -]{0,19}$' then raise exception 'bad_tag'; end if;
    if not (t = any (tg)) then tg := tg || t; end if;
  end loop;
  if cardinality(tg) > 5 then raise exception 'too_many_tags'; end if;
  insert into shop_customer_notes (vendor_id, buyer_id, note, tags, updated_by) values (p_vendor, p_buyer, nt, tg, auth.uid())
    on conflict (vendor_id, buyer_id) do update set note = excluded.note, tags = excluded.tags, updated_by = auth.uid(), updated_at = now();
  insert into audit_log (actor, action, target) values (auth.uid(), 'crm_note_saved', p_vendor::text || ':' || p_buyer::text);
end $$;

create or replace function seller_customer_orders(p_vendor uuid, p_buyer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, true);
  if not shop_has_customer(p_vendor, p_buyer) then raise exception 'customer_not_found'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status::text, 'gross', o.gross_paise::float8, 'refunded', o.refunded_paise::float8, 'at', o.created_at,
    'items', (select string_agg(i.qty || ' × ' || i.title, ', ') from order_items i where i.order_id = o.id)) order by o.created_at desc)
    from orders o join order_groups g on g.id = o.group_id where o.vendor_id = p_vendor and g.buyer_id = p_buyer and g.status = 'paid'), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- messaging
create table conversations (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors on delete cascade,
  buyer_id uuid not null references auth.users on delete cascade,
  order_id uuid references orders,
  subject text not null check (char_length(subject) between 3 and 120),
  created_at timestamptz not null default now(), last_message_at timestamptz not null default now(),
  buyer_read_at timestamptz, shop_read_at timestamptz
);
create unique index conversations_unique on conversations (vendor_id, buyer_id, coalesce(order_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index conversations_buyer_idx on conversations (buyer_id, last_message_at desc);
create index conversations_vendor_idx on conversations (vendor_id, last_message_at desc);
create table conversation_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references conversations on delete cascade,
  sender_id uuid not null references auth.users,
  sender_role text not null check (sender_role in ('buyer', 'shop')),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index conversation_messages_idx on conversation_messages (conversation_id, id);
create table shop_blocks (
  vendor_id uuid not null references vendors on delete cascade, buyer_id uuid not null references auth.users on delete cascade,
  reason text, created_by uuid, created_at timestamptz not null default now(), primary key (vendor_id, buyer_id)
);
alter table conversations enable row level security; alter table conversation_messages enable row level security; alter table shop_blocks enable row level security;
create or replace function conversation_role(p_conv uuid) returns text language sql stable security definer set search_path = public as $$
  select case when app_role() = 'admin' then 'admin'
    when exists (select 1 from conversations c where c.id = p_conv and c.buyer_id = auth.uid()) then 'buyer'
    when exists (select 1 from conversations c where c.id = p_conv and shop_role(c.vendor_id) is not null) then 'shop' else null end
$$;
revoke execute on function conversation_role(uuid) from public, anon;
grant execute on function conversation_role(uuid) to authenticated;
create policy conversations_read on conversations for select using (conversation_role(id) is not null);
create policy conversation_messages_read on conversation_messages for select using (conversation_role(conversation_id) is not null);
revoke all on conversations, conversation_messages, shop_blocks from anon, authenticated;
grant select on conversations, conversation_messages to authenticated;

create or replace function message_start(p_vendor uuid, p_order uuid, p_subject text, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v vendors; cid uuid; o orders; g order_groups; subj text := trim(coalesce(p_subject, '')); msg text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into v from vendors where id = p_vendor;
  if not found or v.status <> 'active' then raise exception 'shop_not_found'; end if;
  if v.owner_id = auth.uid() or shop_role(p_vendor) is not null then raise exception 'own_shop'; end if;
  if exists (select 1 from shop_blocks where vendor_id = p_vendor and buyer_id = auth.uid()) then raise exception 'blocked'; end if;
  if char_length(subj) < 3 or char_length(subj) > 120 then raise exception 'bad_subject'; end if;
  if char_length(msg) < 1 or char_length(msg) > 2000 then raise exception 'bad_message'; end if;
  if p_order is not null then
    select * into o from orders where id = p_order; select * into g from order_groups where id = o.group_id;
    if o.id is null or g.buyer_id is distinct from auth.uid() or o.vendor_id <> p_vendor then raise exception 'order_not_found'; end if;
  end if;
  select id into cid from conversations where vendor_id = p_vendor and buyer_id = auth.uid() and order_id is not distinct from p_order;
  if cid is null then
    if (select count(*) from conversations where buyer_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then raise exception 'rate_limited'; end if;
    insert into conversations (vendor_id, buyer_id, order_id, subject, buyer_read_at) values (p_vendor, auth.uid(), p_order, subj, now()) returning id into cid;
  end if;
  perform message_post(cid, 'buyer', msg);
  return cid;
end $$;

-- The one place a message is written: limits, duplicate guard, timestamps, notifications.
create or replace function message_post(p_conv uuid, p_role text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare c conversations;
begin
  select * into c from conversations where id = p_conv for update;
  if p_role = 'buyer' then
    if (select count(*) from conversation_messages where sender_id = auth.uid() and sender_role = 'buyer' and created_at > now() - interval '1 hour') >= 20 then raise exception 'rate_limited'; end if;
  else
    if (select count(*) from conversation_messages m join conversations x on x.id = m.conversation_id where x.vendor_id = c.vendor_id and m.sender_role = 'shop' and m.created_at > now() - interval '1 hour') >= 60 then raise exception 'rate_limited'; end if;
  end if;
  if (select count(*) from conversation_messages where conversation_id = p_conv and sender_id = auth.uid() and body = p_body and created_at > now() - interval '10 minutes') >= 2 then raise exception 'duplicate_message'; end if;
  insert into conversation_messages (conversation_id, sender_id, sender_role, body) values (p_conv, auth.uid(), p_role, p_body);
  update conversations set last_message_at = now(), buyer_read_at = case when p_role = 'buyer' then now() else buyer_read_at end, shop_read_at = case when p_role = 'shop' then now() else shop_read_at end where id = p_conv;
  if p_role = 'buyer' then
    insert into notifications (user_id, kind, title, body, order_id)
      select x.u, 'message', 'New message from a customer', left(c.subject, 80), c.order_id from (select owner_id as u from vendors where id = c.vendor_id and owner_id is not null union select user_id from shop_members where vendor_id = c.vendor_id and role in ('owner', 'manager')) x;
  else
    insert into notifications (user_id, kind, title, body, order_id) values (c.buyer_id, 'message', 'The shop replied to your message', left(c.subject, 80), c.order_id);
  end if;
end $$;
revoke execute on function message_post(uuid, text, text) from public, anon, authenticated;

create or replace function message_send(p_conv uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare c conversations; r text; msg text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  r := conversation_role(p_conv);
  if r is null or r = 'admin' then raise exception 'conversation_not_found'; end if;
  select * into c from conversations where id = p_conv;
  if char_length(msg) < 1 or char_length(msg) > 2000 then raise exception 'bad_message'; end if;
  if r = 'buyer' then
    if exists (select 1 from shop_blocks where vendor_id = c.vendor_id and buyer_id = auth.uid()) then raise exception 'blocked'; end if;
    perform message_post(p_conv, 'buyer', msg);
  else
    if shop_role(c.vendor_id) not in ('owner', 'manager') then raise exception 'insufficient_role'; end if;
    perform message_post(p_conv, 'shop', msg);
  end if;
end $$;

-- Opening a conversation marks it read for the caller's side.
create or replace function conversation_open(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c conversations; r text := conversation_role(p_conv); blocked boolean;
begin
  if auth.uid() is null or r is null then raise exception 'conversation_not_found'; end if;
  select * into c from conversations where id = p_conv;
  if r = 'buyer' then update conversations set buyer_read_at = now() where id = p_conv; elsif r = 'shop' then update conversations set shop_read_at = now() where id = p_conv; end if;
  select exists (select 1 from shop_blocks where vendor_id = c.vendor_id and buyer_id = c.buyer_id) into blocked;
  return jsonb_build_object('role', r, 'blocked', blocked,
    'conversation', jsonb_build_object('id', c.id, 'subject', c.subject, 'order_id', c.order_id, 'shop', (select name from vendors where id = c.vendor_id), 'vendor_id', c.vendor_id,
      'customer', case when r = 'buyer' then null when r = 'shop' then split_part(coalesce((select g.customer_name from order_groups g join orders o on o.group_id = g.id where g.buyer_id = c.buyer_id and o.vendor_id = c.vendor_id and g.status = 'paid' limit 1), 'Customer'), ' ', 1)
        else (select email from auth.users where id = c.buyer_id) end,
      'created_at', c.created_at),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.sender_role, 'body', m.body, 'at', m.created_at) order by m.id) from conversation_messages m where m.conversation_id = p_conv), '[]'::jsonb));
end $$;

create or replace function my_conversations() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.last_message_at desc), '[]'::jsonb) from (
    select c.id, c.subject, c.order_id, v.name as shop, c.last_message_at,
           (select count(*)::int from conversation_messages m where m.conversation_id = c.id and m.sender_role = 'shop' and (c.buyer_read_at is null or m.created_at > c.buyer_read_at)) as unread,
           (select left(m.body, 90) from conversation_messages m where m.conversation_id = c.id order by m.id desc limit 1) as preview
      from conversations c join vendors v on v.id = c.vendor_id where c.buyer_id = auth.uid() order by c.last_message_at desc limit 100) x
$$;
create or replace function shop_conversations(p_vendor uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, false);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.last_message_at desc) from (
    select c.id, c.subject, c.order_id, c.last_message_at,
           split_part(coalesce((select g.customer_name from order_groups g join orders o on o.group_id = g.id where g.buyer_id = c.buyer_id and o.vendor_id = c.vendor_id and g.status = 'paid' limit 1), 'Customer'), ' ', 1) as customer,
           (select count(*)::int from conversation_messages m where m.conversation_id = c.id and m.sender_role = 'buyer' and (c.shop_read_at is null or m.created_at > c.shop_read_at)) as unread,
           (select left(m.body, 90) from conversation_messages m where m.conversation_id = c.id order by m.id desc limit 1) as preview,
           exists (select 1 from shop_blocks b where b.vendor_id = c.vendor_id and b.buyer_id = c.buyer_id) as blocked
      from conversations c where c.vendor_id = p_vendor order by c.last_message_at desc limit 100) x), '[]'::jsonb);
end $$;

create or replace function shop_block(p_conv uuid, p_block boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c conversations;
begin
  select * into c from conversations where id = p_conv;
  if not found then raise exception 'conversation_not_found'; end if;
  perform seller_require_shop(c.vendor_id, true);
  if p_block then
    insert into shop_blocks (vendor_id, buyer_id, reason, created_by) values (c.vendor_id, c.buyer_id, left(nullif(trim(coalesce(p_reason, '')), ''), 300), auth.uid()) on conflict do nothing;
  else delete from shop_blocks where vendor_id = c.vendor_id and buyer_id = c.buyer_id; end if;
  insert into audit_log (actor, action, target) values (auth.uid(), case when p_block then 'shop_blocked_customer' else 'shop_unblocked_customer' end, c.vendor_id::text || ':' || c.buyer_id::text);
  perform team_event(c.vendor_id, case when p_block then 'customer_blocked' else 'customer_unblocked' end, null, null);
end $$;

-- A report becomes a support ticket owned by the reporter (the reported person never sees it). Administrators can read the conversation for moderation.
create or replace function message_report(p_conv uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r text := conversation_role(p_conv); c conversations; why text := nullif(trim(coalesce(p_reason, '')), ''); tid uuid := gen_random_uuid();
begin
  if auth.uid() is null or r is null or r = 'admin' then raise exception 'conversation_not_found'; end if;
  if why is null or char_length(why) > 1000 then raise exception 'reason_required'; end if;
  if (select count(*) from support_tickets where buyer_id = auth.uid() and subject like 'Reported conversation%' and created_at > now() - interval '1 day') >= 5 then raise exception 'rate_limited'; end if;
  select * into c from conversations where id = p_conv;
  insert into support_tickets (id, buyer_id, category, priority, subject) values (tid, auth.uid(), 'other', 'high', 'Reported conversation: ' || left(c.subject, 80));
  insert into ticket_messages (ticket_id, author_id, author_role, body) values (tid, auth.uid(), 'customer', 'I reported conversation ' || p_conv || ' (' || r || '): ' || why);
  perform ticket_event(tid, 'created', 'message_report');
  perform ticket_notify_admins(tid, 'A conversation was reported', left(c.subject, 80));
  return tid;
end $$;

create or replace function admin_conversation(p_conv uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c conversations;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into c from conversations where id = p_conv;
  if not found then raise exception 'conversation_not_found'; end if;
  return jsonb_build_object('conversation', jsonb_build_object('id', c.id, 'subject', c.subject, 'shop', (select name from vendors where id = c.vendor_id), 'customer', (select email from auth.users where id = c.buyer_id),
      'blocked', exists (select 1 from shop_blocks b where b.vendor_id = c.vendor_id and b.buyer_id = c.buyer_id)),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.sender_role, 'body', m.body, 'at', m.created_at) order by m.id) from conversation_messages m where m.conversation_id = p_conv), '[]'::jsonb));
end $$;

revoke execute on function team_invite(uuid, text, text), team_invitation_preview(text), team_accept(text), team_revoke_invite(uuid), team_set_role(uuid, uuid, text), team_remove(uuid, uuid), team_leave(uuid), team_overview(uuid),
  shop_settings_get(uuid), shop_settings_save(uuid, jsonb), seller_customers(uuid, text, text), seller_customer_note_save(uuid, uuid, text, text[]), seller_customer_orders(uuid, uuid),
  message_start(uuid, uuid, text, text), message_send(uuid, text), conversation_open(uuid), my_conversations(), shop_conversations(uuid), shop_block(uuid, boolean, text), message_report(uuid, text), admin_conversation(uuid) from public, anon;
grant execute on function team_invite(uuid, text, text), team_invitation_preview(text), team_accept(text), team_revoke_invite(uuid), team_set_role(uuid, uuid, text), team_remove(uuid, uuid), team_leave(uuid), team_overview(uuid),
  shop_settings_get(uuid), shop_settings_save(uuid, jsonb), seller_customers(uuid, text, text), seller_customer_note_save(uuid, uuid, text, text[]), seller_customer_orders(uuid, uuid),
  message_start(uuid, uuid, text, text), message_send(uuid, text), conversation_open(uuid), my_conversations(), shop_conversations(uuid), shop_block(uuid, boolean, text), message_report(uuid, text), admin_conversation(uuid) to authenticated;
