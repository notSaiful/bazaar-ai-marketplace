-- 0011: identity for real authentication (Supabase Auth). LOCAL/DEV ONLY until the hosted environment is confirmed.
-- Roles come ONLY from auth.users.raw_app_meta_data (set by the server with the service role); user_metadata is never used for authorization.
-- A seller is not a JWT role: it is a membership of a shop (shop_members). Approval of a shop is a database-side, audited admin action.

alter table profiles add column if not exists status text not null default 'active' check (status in ('active', 'suspended'));
alter table profiles add column if not exists phone text;
alter table profiles add column if not exists email text;

-- Users may edit only their display name and phone: never their status or identity columns.
revoke update on profiles from anon, authenticated;
grant update (full_name, phone) on profiles to authenticated;
revoke insert, delete on profiles from anon, authenticated;

-- Every new auth user gets a profile (the trigger runs as the table owner, so users cannot forge or skip it).
create or replace function handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, email) values (new.id, nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''), new.email)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_auth_user();
revoke execute on function handle_new_auth_user() from public, anon, authenticated;
-- Backfill for users that exist already (no-op on a fresh database).
insert into profiles (id, email) select id, email from auth.users on conflict (id) do nothing;

-- Shop membership: who may act for a shop. Writes happen only through server code / functions.
create table shop_members (
  vendor_id uuid not null references vendors on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'manager', 'staff')),
  created_at timestamptz not null default now(),
  primary key (vendor_id, user_id)
);
create index shop_members_user_idx on shop_members (user_id);
alter table shop_members enable row level security;
-- owner_id is not readable by API roles (0007), so a policy cannot subquery it directly; a SECURITY DEFINER helper does it safely.
create or replace function owned_vendor_ids() returns setof uuid language sql stable security definer set search_path = public as $$
  select id from vendors where owner_id = auth.uid()
$$;
create policy shop_members_read on shop_members for select
  using (user_id = (select auth.uid()) or vendor_id in (select owned_vendor_ids()) or app_role() = 'admin');
revoke insert, update, delete on shop_members from anon, authenticated;
revoke all on shop_members from anon;

-- The vendor's owner is always a member (so team features work without special cases).
create or replace function add_owner_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into shop_members (vendor_id, user_id, role) values (new.id, new.owner_id, 'owner') on conflict do nothing;
  return null;
end $$;
drop trigger if exists vendors_add_owner on vendors;
create trigger vendors_add_owner after insert on vendors for each row execute function add_owner_membership();
revoke execute on function add_owner_membership() from public, anon, authenticated;
insert into shop_members (vendor_id, user_id, role) select id, owner_id, 'owner' from vendors on conflict do nothing;

-- Every "my shop" policy already goes through my_vendor_ids(): it now means "shops I own or am a member of".
create or replace function my_vendor_ids() returns setof uuid language sql stable security definer set search_path = public as $$
  select vendor_id from shop_members where user_id = auth.uid()
  union select id from vendors where owner_id = auth.uid()
$$;

-- Owners add and remove team members through a function that checks ownership (no direct writes).
create or replace function set_shop_member(p_vendor uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_role not in ('manager', 'staff') then raise exception 'role_must_be_manager_or_staff'; end if;
  if not exists (select 1 from vendors v where v.id = p_vendor and v.owner_id = auth.uid()) and app_role() <> 'admin' then raise exception 'only_the_owner_can_manage_team'; end if;
  if not exists (select 1 from profiles where id = p_user and status = 'active') then raise exception 'user_not_found'; end if;
  insert into shop_members (vendor_id, user_id, role) values (p_vendor, p_user, p_role)
    on conflict (vendor_id, user_id) do update set role = excluded.role where shop_members.role <> 'owner';
  insert into audit_log (actor, action, target) values (auth.uid(), 'shop_member_set:' || p_role, p_vendor::text || ':' || p_user::text);
end $$;
create or replace function remove_shop_member(p_vendor uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from vendors v where v.id = p_vendor and v.owner_id = auth.uid()) and app_role() <> 'admin' then raise exception 'only_the_owner_can_manage_team'; end if;
  delete from shop_members where vendor_id = p_vendor and user_id = p_user and role <> 'owner';
  insert into audit_log (actor, action, target) values (auth.uid(), 'shop_member_removed', p_vendor::text || ':' || p_user::text);
end $$;
revoke execute on function set_shop_member(uuid, uuid, text), remove_shop_member(uuid, uuid) from public, anon;

-- Shop approval, rejection, suspension: admin only (JWT app_metadata role), always audited. A seller can never change their own status.
create or replace function set_vendor_status(p_vendor uuid, p_status seller_status, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare old seller_status;
begin
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' then raise exception 'admin_only'; end if;
  select status into old from vendors where id = p_vendor for update;
  if old is null then raise exception 'vendor_not_found'; end if;
  update vendors set status = p_status where id = p_vendor;
  insert into audit_log (actor, action, target) values (auth.uid(), 'vendor_status:' || old || '->' || p_status || coalesce(':' || p_reason, ''), p_vendor::text);
end $$;
revoke execute on function set_vendor_status(uuid, seller_status, text) from public, anon;

-- Suspend or reinstate an account's profile (admin only). The auth server ban (done by server code) stops sign-in and token refresh.
create or replace function set_profile_status(p_user uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' then raise exception 'admin_only'; end if;
  if p_status not in ('active', 'suspended') then raise exception 'bad_status'; end if;
  update profiles set status = p_status where id = p_user;
  insert into audit_log (actor, action, target) values (auth.uid(), 'profile_status:' || p_status, p_user::text);
end $$;
revoke execute on function set_profile_status(uuid, text) from public, anon;
