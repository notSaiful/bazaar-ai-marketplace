-- 0017: the run log for scheduled maintenance (LOCAL/DEV ONLY until the hosted environment is confirmed).
-- Written by the worker in src/modules/jobs; readable by administrators only. Nothing a shop or customer does can touch it.
create table job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  status text not null check (status in ('running', 'ok', 'error', 'abandoned')),
  attempt int not null default 1,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result jsonb,
  error text
);
create index job_runs_job_idx on job_runs (job, id desc);
alter table job_runs enable row level security;
create policy job_runs_admin on job_runs for select using (app_role() = 'admin');
revoke all on job_runs from anon, authenticated;
grant select on job_runs to authenticated;

-- A worker that died mid-run leaves a 'running' row behind; the next run marks old ones abandoned so the log never lies about what is running.
create or replace function abandon_stale_job_runs(p_minutes int default 15) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update job_runs set status = 'abandoned', finished_at = now(), error = coalesce(error, 'worker stopped before finishing')
    where status = 'running' and started_at < now() - make_interval(mins => greatest(p_minutes, 1));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function abandon_stale_job_runs(int) from public, anon, authenticated;
