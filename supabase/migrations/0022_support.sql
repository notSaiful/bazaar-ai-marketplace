-- 0022: Customer support tickets. Local only until the hosted project is confirmed.
--
-- A customer opens a ticket (optionally about one of their orders). Marketplace administrators handle it; when it is about an order, that shop's owner or
-- manager can read it and answer in the thread (staff of the shop can read). Internal notes are for administrators only and are never visible to the customer
-- or the shop. Tickets never move money: refunds go through the returns flow. An AI Support Agent can classify a ticket and write a DRAFT reply from the
-- order's real facts; a draft is never sent by itself, and a draft flagged "needs a human decision" cannot be sent without an explicit confirmation.

create type ticket_status as enum ('open', 'waiting_customer', 'resolved', 'closed');

create table support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_no bigint generated always as identity unique,
  buyer_id uuid not null references auth.users,
  order_id uuid references orders,
  vendor_id uuid references vendors,
  category text not null check (category in ('order_issue', 'delivery', 'payment', 'refund_return', 'product', 'account', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  subject text not null check (char_length(subject) between 3 and 120),
  status ticket_status not null default 'open',
  assigned_to uuid references auth.users,
  ai_category text, ai_priority text, ai_summary text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index support_tickets_buyer_idx on support_tickets (buyer_id, created_at desc);
create index support_tickets_status_idx on support_tickets (status, priority, created_at);
create index support_tickets_vendor_idx on support_tickets (vendor_id, status) where vendor_id is not null;
create table ticket_messages (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references support_tickets on delete cascade,
  author_id uuid references auth.users,
  author_role text not null check (author_role in ('customer', 'admin', 'seller', 'system')),
  body text not null check (char_length(body) between 1 and 4000),
  internal boolean not null default false,
  created_at timestamptz not null default now(),
  check (not internal or author_role = 'admin')
);
create index ticket_messages_ticket_idx on ticket_messages (ticket_id, id);
create table ticket_media (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references support_tickets on delete cascade,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes int not null check (size_bytes between 1 and 2097152),
  data bytea not null,
  uploaded_by uuid references auth.users,
  created_at timestamptz not null default now(),
  check (octet_length(data) = size_bytes)
);
create table ticket_drafts (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references support_tickets on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  category text, priority text, summary text,
  needs_human boolean not null default true,
  warnings jsonb not null default '[]'::jsonb,
  provider text not null, model text, mocked boolean not null default false, prompt_id text, prompt_version int,
  status text not null default 'draft' check (status in ('draft', 'sent', 'discarded')),
  created_by uuid references auth.users, created_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, edited boolean
);
create table ticket_events (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references support_tickets on delete cascade,
  actor uuid, kind text not null, detail text, at timestamptz not null default now()
);
create or replace function ticket_events_append_only() returns trigger language plpgsql as $$ begin raise exception 'ticket_events is append-only'; end $$;
create trigger ticket_events_no_update before update or delete on ticket_events for each row execute function ticket_events_append_only();

alter table support_tickets enable row level security;
alter table ticket_messages enable row level security;
alter table ticket_media enable row level security;
alter table ticket_drafts enable row level security;
alter table ticket_events enable row level security;

create or replace function ticket_role(p_ticket uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when app_role() = 'admin' then 'admin'
    when exists (select 1 from support_tickets t where t.id = p_ticket and t.buyer_id = auth.uid()) then 'customer'
    when exists (select 1 from support_tickets t join shop_members m on m.vendor_id = t.vendor_id where t.id = p_ticket and m.user_id = auth.uid()) then 'seller'
    else null end
$$;
revoke execute on function ticket_role(uuid) from public, anon;
grant execute on function ticket_role(uuid) to authenticated;
create policy support_tickets_read on support_tickets for select using (ticket_role(id) is not null);
create policy ticket_messages_read on ticket_messages for select using (ticket_role(ticket_id) = 'admin' or (not internal and ticket_role(ticket_id) is not null));
create policy ticket_media_read on ticket_media for select using (ticket_role(ticket_id) is not null);
create policy ticket_drafts_read on ticket_drafts for select using (app_role() = 'admin');
create policy ticket_events_read on ticket_events for select using (app_role() = 'admin');
revoke all on support_tickets, ticket_messages, ticket_media, ticket_drafts, ticket_events from anon, authenticated;
grant select on support_tickets, ticket_messages, ticket_media, ticket_drafts, ticket_events to authenticated;

create or replace function ticket_notify_admins(p_ticket uuid, p_title text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, kind, title, body) select u.id, 'support', p_title, p_body from auth.users u where u.raw_app_meta_data ->> 'role' = 'admin'
$$;
revoke execute on function ticket_notify_admins(uuid, text, text) from public, anon, authenticated;
create or replace function ticket_notify_shop(p_vendor uuid, p_order uuid, p_title text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, kind, title, body, order_id)
  select x.u, 'support', p_title, p_body, p_order from (select owner_id as u from vendors where id = p_vendor and owner_id is not null union select user_id from shop_members where vendor_id = p_vendor and role in ('owner', 'manager')) x
$$;
revoke execute on function ticket_notify_shop(uuid, uuid, text, text) from public, anon, authenticated;
create or replace function ticket_event(p_ticket uuid, p_kind text, p_detail text default null) returns void
language sql security definer set search_path = public as $$ insert into ticket_events (ticket_id, actor, kind, detail) values (p_ticket, auth.uid(), p_kind, p_detail) $$;
revoke execute on function ticket_event(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- customer
create or replace function ticket_create(p_order uuid, p_category text, p_subject text, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid := gen_random_uuid(); o orders; g order_groups; subj text := trim(coalesce(p_subject, '')); msg text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if p_category not in ('order_issue', 'delivery', 'payment', 'refund_return', 'product', 'account', 'other') then raise exception 'bad_category'; end if;
  if char_length(subj) < 3 or char_length(subj) > 120 then raise exception 'bad_subject'; end if;
  if char_length(msg) < 1 or char_length(msg) > 4000 then raise exception 'bad_message'; end if;
  if (select count(*) from support_tickets where buyer_id = auth.uid() and status in ('open', 'waiting_customer')) >= 5 then raise exception 'too_many_open'; end if;
  if (select count(*) from support_tickets where buyer_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then raise exception 'rate_limited'; end if;
  if p_order is not null then
    select * into o from orders where id = p_order; select * into g from order_groups where id = o.group_id;
    if o.id is null or g.buyer_id is distinct from auth.uid() then raise exception 'order_not_found'; end if;
  end if;
  insert into support_tickets (id, buyer_id, order_id, vendor_id, category, subject) values (tid, auth.uid(), o.id, o.vendor_id, p_category, subj);
  insert into ticket_messages (ticket_id, author_id, author_role, body) values (tid, auth.uid(), 'customer', msg);
  perform ticket_event(tid, 'created', p_category);
  perform ticket_notify_admins(tid, 'New support ticket', left(subj, 80));
  if o.id is not null then perform ticket_notify_shop(o.vendor_id, o.id, 'A customer contacted support about an order', left(subj, 80) || ' (order #' || left(o.id::text, 8) || ')'); end if;
  return tid;
end $$;

-- Customer, administrator or the shop's owner/manager replies. A customer reply reopens a waiting or resolved ticket; a staff reply makes it wait for the customer.
create or replace function ticket_reply(p_ticket uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare t support_tickets; r text; msg text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into t from support_tickets where id = p_ticket for update;
  if not found then raise exception 'ticket_not_found'; end if;
  r := ticket_role(p_ticket);
  if r is null then raise exception 'ticket_not_found'; end if;
  if r = 'seller' and not exists (select 1 from shop_members m where m.vendor_id = t.vendor_id and m.user_id = auth.uid() and m.role in ('owner', 'manager')) and not exists (select 1 from vendors v where v.id = t.vendor_id and v.owner_id = auth.uid()) then raise exception 'insufficient_role'; end if;
  if t.status = 'closed' then raise exception 'ticket_closed'; end if;
  if char_length(msg) < 1 or char_length(msg) > 4000 then raise exception 'bad_message'; end if;
  insert into ticket_messages (ticket_id, author_id, author_role, body) values (p_ticket, auth.uid(), r, msg);
  if r = 'customer' then
    update support_tickets set status = 'open', resolved_at = null, updated_at = now() where id = p_ticket;
    perform ticket_notify_admins(p_ticket, 'Customer replied to a ticket', left(t.subject, 80));
    if t.vendor_id is not null then perform ticket_notify_shop(t.vendor_id, t.order_id, 'A customer replied to a support ticket', left(t.subject, 80)); end if;
  else
    update support_tickets set status = case when t.status = 'resolved' then 'resolved'::ticket_status else 'waiting_customer'::ticket_status end, updated_at = now() where id = p_ticket;
    insert into notifications (user_id, kind, title, body, order_id) values (t.buyer_id, 'support', 'You have a reply from support', left(t.subject, 80), t.order_id);
  end if;
  perform ticket_event(p_ticket, 'reply_' || r, null);
end $$;

create or replace function ticket_media_add(p_ticket uuid, p_data bytea, p_mime text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t support_tickets; r text; mid uuid;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select * into t from support_tickets where id = p_ticket for update;
  r := ticket_role(p_ticket);
  if not found or r is null or r = 'seller' then raise exception 'ticket_not_found'; end if;
  if t.status = 'closed' then raise exception 'ticket_closed'; end if;
  if p_data is null or octet_length(p_data) = 0 then raise exception 'empty_file'; end if;
  if octet_length(p_data) > 2097152 then raise exception 'file_too_big'; end if;
  if not (case p_mime when 'image/jpeg' then substring(p_data from 1 for 3) = '\xffd8ff'::bytea when 'image/png' then substring(p_data from 1 for 4) = '\x89504e47'::bytea
          when 'image/webp' then encode(substring(p_data from 1 for 4), 'escape') = 'RIFF' and encode(substring(p_data from 9 for 4), 'escape') = 'WEBP' else false end) then raise exception 'bad_file_type'; end if;
  if (select count(*) from ticket_media where ticket_id = p_ticket) >= 6 then raise exception 'too_many_photos'; end if;
  insert into ticket_media (ticket_id, mime, size_bytes, data, uploaded_by) values (p_ticket, p_mime, octet_length(p_data), p_data, auth.uid()) returning id into mid;
  perform ticket_event(p_ticket, 'photo_added', r);
  return mid;
end $$;

-- ---------------------------------------------------------------- administrators
create or replace function ticket_note(p_ticket uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare msg text := trim(coalesce(p_body, ''));
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if not exists (select 1 from support_tickets where id = p_ticket) then raise exception 'ticket_not_found'; end if;
  if char_length(msg) < 1 or char_length(msg) > 4000 then raise exception 'bad_message'; end if;
  insert into ticket_messages (ticket_id, author_id, author_role, body, internal) values (p_ticket, auth.uid(), 'admin', msg, true);
  perform ticket_event(p_ticket, 'internal_note', null);
end $$;

create or replace function ticket_update(p_ticket uuid, p_status text, p_priority text, p_assignee uuid, p_unassign boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare t support_tickets; st ticket_status;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into t from support_tickets where id = p_ticket for update;
  if not found then raise exception 'ticket_not_found'; end if;
  if p_priority is not null and p_priority not in ('low', 'normal', 'high', 'urgent') then raise exception 'bad_priority'; end if;
  if p_status is not null and p_status not in ('open', 'waiting_customer', 'resolved', 'closed') then raise exception 'bad_status'; end if;
  if p_assignee is not null and not exists (select 1 from auth.users u where u.id = p_assignee and u.raw_app_meta_data ->> 'role' = 'admin') then raise exception 'assignee_not_admin'; end if;
  st := coalesce(p_status::ticket_status, t.status);
  update support_tickets set status = st, priority = coalesce(p_priority, priority), assigned_to = case when p_unassign then null else coalesce(p_assignee, assigned_to) end, updated_at = now(),
    resolved_at = case when st in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end where id = p_ticket;
  if p_status is not null and p_status <> t.status::text then
    perform ticket_event(p_ticket, 'status', t.status::text || ' -> ' || p_status);
    if p_status in ('resolved', 'closed') then insert into notifications (user_id, kind, title, body, order_id) values (t.buyer_id, 'support', 'Your support ticket was ' || p_status, left(t.subject, 80), t.order_id); end if;
  end if;
  if p_priority is not null and p_priority <> t.priority then perform ticket_event(p_ticket, 'priority', t.priority || ' -> ' || p_priority); end if;
  if p_unassign or p_assignee is not null then perform ticket_event(p_ticket, 'assigned', coalesce((select u.email from auth.users u where u.id = p_assignee), 'nobody')); end if;
end $$;

-- Facts the AI may use. Deliberately contains no phone, address or e-mail.
create or replace function ticket_context(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t support_tickets; o orders; s shipments; result jsonb;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into t from support_tickets where id = p_ticket;
  if not found then raise exception 'ticket_not_found'; end if;
  result := jsonb_build_object('ticket_no', t.ticket_no, 'category', t.category, 'subject', t.subject, 'status', t.status::text,
    'customer_orders', (select count(*) from order_groups g where g.buyer_id = t.buyer_id and g.status = 'paid'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('from', m.author_role, 'text', m.body) order by m.id) from ticket_messages m where m.ticket_id = p_ticket and not m.internal), '[]'::jsonb));
  if t.order_id is not null then
    select * into o from orders where id = t.order_id; select * into s from shipments where order_id = t.order_id;
    result := result || jsonb_build_object('order', jsonb_build_object('id_short', left(o.id::text, 8), 'status', o.status::text, 'total_rupees', o.gross_paise / 100.0, 'refunded_rupees', o.refunded_paise / 100.0,
      'shop', (select name from vendors where id = o.vendor_id),
      'delivered_at', order_delivered_at(o.id),
      'items', coalesce((select jsonb_agg(jsonb_build_object('title', i.title, 'qty', i.qty)) from order_items i where i.order_id = o.id), '[]'::jsonb),
      'shipment', case when s.id is null then null else jsonb_build_object('carrier', s.carrier, 'tracking', s.tracking_number, 'status', s.status) end,
      'returns', coalesce((select jsonb_agg(jsonb_build_object('status', r.status::text, 'refund_rupees', r.refund_paise / 100.0)) from return_requests r where r.order_id = o.id), '[]'::jsonb),
      'return_window_days', (select hold_days from finance_settings)));
  end if;
  return result;
end $$;

-- Saving what the agent proposed. Nothing is sent to the customer here.
create or replace function ticket_draft_save(p_ticket uuid, p_body text, p_category text, p_priority text, p_summary text, p_needs_human boolean, p_warnings jsonb,
  p_provider text, p_model text, p_mocked boolean, p_prompt_id text, p_prompt_version int) returns uuid
language plpgsql security definer set search_path = public as $$
declare did uuid := gen_random_uuid();
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  if not exists (select 1 from support_tickets where id = p_ticket) then raise exception 'ticket_not_found'; end if;
  insert into ticket_drafts (id, ticket_id, body, category, priority, summary, needs_human, warnings, provider, model, mocked, prompt_id, prompt_version, created_by)
    values (did, p_ticket, left(p_body, 4000), p_category, p_priority, left(p_summary, 500), coalesce(p_needs_human, true) or jsonb_array_length(coalesce(p_warnings, '[]'::jsonb)) > 0, coalesce(p_warnings, '[]'::jsonb), p_provider, p_model, coalesce(p_mocked, false), p_prompt_id, p_prompt_version, auth.uid());
  update support_tickets set ai_category = case when p_category in ('order_issue', 'delivery', 'payment', 'refund_return', 'product', 'account', 'other') then p_category end,
    ai_priority = case when p_priority in ('low', 'normal', 'high', 'urgent') then p_priority end, ai_summary = left(p_summary, 500) where id = p_ticket;
  perform ticket_event(p_ticket, 'ai_draft', p_provider || case when p_mocked then ' (mock)' else '' end);
  return did;
end $$;

create or replace function ticket_draft_send(p_draft uuid, p_body text, p_confirmed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d ticket_drafts; t support_tickets; msg text := trim(coalesce(p_body, ''));
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into d from ticket_drafts where id = p_draft for update;
  if not found then raise exception 'draft_not_found'; end if;
  if d.status <> 'draft' then raise exception 'wrong_state'; end if;
  if d.needs_human and not coalesce(p_confirmed, false) then raise exception 'confirmation_required'; end if;
  select * into t from support_tickets where id = d.ticket_id for update;
  if t.status = 'closed' then raise exception 'ticket_closed'; end if;
  if char_length(msg) < 1 or char_length(msg) > 4000 then raise exception 'bad_message'; end if;
  insert into ticket_messages (ticket_id, author_id, author_role, body) values (t.id, auth.uid(), 'admin', msg);
  update support_tickets set status = case when t.status = 'resolved' then 'resolved'::ticket_status else 'waiting_customer'::ticket_status end, updated_at = now() where id = t.id;
  update ticket_drafts set status = 'sent', decided_by = auth.uid(), decided_at = now(), edited = (msg <> d.body) where id = d.id;
  insert into notifications (user_id, kind, title, body, order_id) values (t.buyer_id, 'support', 'You have a reply from support', left(t.subject, 80), t.order_id);
  perform ticket_event(t.id, 'ai_draft_sent', case when msg <> d.body then 'edited by a person' else 'sent as written' end);
end $$;

create or replace function ticket_draft_discard(p_draft uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d ticket_drafts;
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  select * into d from ticket_drafts where id = p_draft for update;
  if not found then raise exception 'draft_not_found'; end if;
  if d.status <> 'draft' then raise exception 'wrong_state'; end if;
  update ticket_drafts set status = 'discarded', decided_by = auth.uid(), decided_at = now() where id = d.id;
  perform ticket_event(d.ticket_id, 'ai_draft_discarded', null);
end $$;

-- ---------------------------------------------------------------- read models
create or replace function ticket_detail(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t support_tickets; r text := ticket_role(p_ticket); o orders;
begin
  if auth.uid() is null or r is null then raise exception 'ticket_not_found'; end if;
  select * into t from support_tickets where id = p_ticket;
  if t.order_id is not null then select * into o from orders where id = t.order_id; end if;
  return jsonb_build_object('role', r,
    'ticket', jsonb_build_object('id', t.id, 'no', t.ticket_no, 'status', t.status::text, 'category', t.category, 'priority', t.priority, 'subject', t.subject, 'created_at', t.created_at, 'updated_at', t.updated_at,
      'order_id', t.order_id, 'order_status', o.status::text, 'shop', (select name from vendors where id = t.vendor_id), 'assigned_to', t.assigned_to,
      'ai_category', case when r = 'admin' then t.ai_category end, 'ai_priority', case when r = 'admin' then t.ai_priority end, 'ai_summary', case when r = 'admin' then t.ai_summary end,
      'customer', case when r = 'admin' then (select u.email from auth.users u where u.id = t.buyer_id) when r = 'seller' then 'Customer' end),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.author_role, 'body', m.body, 'internal', m.internal, 'at', m.created_at) order by m.id) from ticket_messages m where m.ticket_id = p_ticket and (r = 'admin' or not m.internal)), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(m.id order by m.created_at) from ticket_media m where m.ticket_id = p_ticket), '[]'::jsonb),
    'drafts', case when r = 'admin' then coalesce((select jsonb_agg(to_jsonb(d) - 'ticket_id' order by d.created_at desc) from ticket_drafts d where d.ticket_id = p_ticket), '[]'::jsonb) end,
    'events', case when r = 'admin' then coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'detail', e.detail, 'at', e.at) order by e.id) from ticket_events e where e.ticket_id = p_ticket), '[]'::jsonb) end);
end $$;

create or replace function admin_tickets_page(p_status text default null, p_mine boolean default false, p_search text default null, p_page int default 1) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := 25; off int := (greatest(coalesce(p_page, 1), 1) - 1) * lim; q text := nullif(trim(coalesce(p_search, '')), '');
begin
  if app_role() is distinct from 'admin' then raise exception 'admin_only'; end if;
  return jsonb_build_object(
    'counts', jsonb_build_object('open', (select count(*) from support_tickets where status = 'open'), 'waiting_customer', (select count(*) from support_tickets where status = 'waiting_customer'),
      'resolved', (select count(*) from support_tickets where status = 'resolved'), 'closed', (select count(*) from support_tickets where status = 'closed'),
      'unassigned_open', (select count(*) from support_tickets where status = 'open' and assigned_to is null),
      'urgent_open', (select count(*) from support_tickets where status = 'open' and priority = 'urgent')),
    'total', (select count(*) from support_tickets t where (p_status is null or t.status::text = p_status) and (not p_mine or t.assigned_to = auth.uid()) and (q is null or t.subject ilike '%' || q || '%' or t.ticket_no::text = q)),
    'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
      select t.id, t.ticket_no as no, t.status::text as status, t.category, t.priority, t.subject, t.created_at, t.updated_at, t.order_id, t.assigned_to, t.ai_category, t.ai_priority,
             (select name from vendors where id = t.vendor_id) as shop,
             (select count(*)::int from ticket_messages m where m.ticket_id = t.id and not m.internal) as messages,
             (select m.author_role from ticket_messages m where m.ticket_id = t.id and not m.internal order by m.id desc limit 1) as last_from
        from support_tickets t
       where (p_status is null or t.status::text = p_status) and (not p_mine or t.assigned_to = auth.uid()) and (q is null or t.subject ilike '%' || q || '%' or t.ticket_no::text = q)
       order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, t.updated_at desc limit lim offset off) x), '[]'::jsonb));
end $$;

create or replace function my_tickets() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc), '[]'::jsonb) from (
    select t.id, t.ticket_no as no, t.status::text as status, t.category, t.subject, t.created_at, t.updated_at, t.order_id,
           (select count(*)::int from ticket_messages m where m.ticket_id = t.id and not m.internal) as messages
      from support_tickets t where t.buyer_id = auth.uid() order by t.updated_at desc limit 100) x
$$;
create or replace function seller_tickets(p_vendor uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform seller_require_shop(p_vendor, false);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from (
    select t.id, t.ticket_no as no, t.status::text as status, t.category, t.subject, t.created_at, t.updated_at, t.order_id, split_part(coalesce(g.customer_name, 'Customer'), ' ', 1) as customer,
           (select count(*)::int from ticket_messages m where m.ticket_id = t.id and not m.internal) as messages
      from support_tickets t left join orders o on o.id = t.order_id left join order_groups g on g.id = o.group_id where t.vendor_id = p_vendor order by t.updated_at desc limit 100) x), '[]'::jsonb);
end $$;
revoke execute on function ticket_create(uuid, text, text, text), ticket_reply(uuid, text), ticket_media_add(uuid, bytea, text), ticket_note(uuid, text), ticket_update(uuid, text, text, uuid, boolean),
  ticket_context(uuid), ticket_draft_save(uuid, text, text, text, text, boolean, jsonb, text, text, boolean, text, int), ticket_draft_send(uuid, text, boolean), ticket_draft_discard(uuid),
  ticket_detail(uuid), admin_tickets_page(text, boolean, text, int), my_tickets(), seller_tickets(uuid) from public, anon;
grant execute on function ticket_create(uuid, text, text, text), ticket_reply(uuid, text), ticket_media_add(uuid, bytea, text), ticket_note(uuid, text), ticket_update(uuid, text, text, uuid, boolean),
  ticket_context(uuid), ticket_draft_save(uuid, text, text, text, text, boolean, jsonb, text, text, boolean, text, int), ticket_draft_send(uuid, text, boolean), ticket_draft_discard(uuid),
  ticket_detail(uuid), admin_tickets_page(text, boolean, text, int), my_tickets(), seller_tickets(uuid) to authenticated;
