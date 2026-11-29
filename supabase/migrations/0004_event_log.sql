-- Shared demo state: one ordered log of successful store mutations (see src/lib/shared.ts).
-- Every instance replays it on the deterministic seed, so all visitors see the same marketplace.
-- Service role only: RLS is on and there are no policies, and the functions are not granted to anon.
create table if not exists event_log (
  id bigint generated always as identity primary key,
  name text not null,
  args jsonb not null,
  at bigint not null,            -- epoch ms of the original call (replay uses it as the clock)
  created_at timestamptz not null default now()
);
alter table event_log enable row level security;

-- Optimistic append: succeeds only if the caller has seen every row (p_after = current max id).
-- Returns the new max id, or -1 when another writer got there first.
create or replace function append_events(p_after bigint, p_events jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare last_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('bazaar_event_log'));
  select coalesce(max(id), 0) into last_id from event_log;
  if last_id <> p_after then return -1; end if;
  insert into event_log (name, args, at)
    select e->>0, e->1, (e->>2)::bigint from jsonb_array_elements(p_events) as e;
  select max(id) into last_id from event_log;
  return last_id;
end $$;

-- Clears the log and leaves a marker so running instances also start over from the seed.
create or replace function reset_events() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('bazaar_event_log'));
  delete from event_log;
  insert into event_log (name, args, at) values ('__reset__', '[]'::jsonb, (extract(epoch from now()) * 1000)::bigint);
end $$;

revoke all on function append_events(bigint, jsonb) from public, anon, authenticated;
revoke all on function reset_events() from public, anon, authenticated;
