-- Rate limiting for AI requests (Generate Insights + Ask a Question).
-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.

create table if not exists ai_requests (
  id bigint generated always as identity primary key,
  session_id text not null,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_requests_session_idx on ai_requests (session_id, created_at);
create index if not exists ai_requests_ip_idx on ai_requests (ip_hash, created_at);

-- Row Level Security with no policies: the public anon key can't read or write
-- this table directly. Access only goes through the function below.
alter table ai_requests enable row level security;

-- Checks the limits and records the request in one step.
-- Returns true if the request is allowed, false if a limit was hit.
create or replace function check_ai_limit(
  p_session_id text,
  p_ip_hash text,
  p_session_limit int,
  p_ip_limit int
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  session_count int;
  ip_count int;
begin
  -- Housekeeping: drop records older than two days
  delete from ai_requests where created_at < now() - interval '2 days';

  select count(*) into session_count from ai_requests
    where session_id = p_session_id and created_at > now() - interval '1 day';
  select count(*) into ip_count from ai_requests
    where ip_hash = p_ip_hash and created_at > now() - interval '1 day';

  if session_count >= p_session_limit or ip_count >= p_ip_limit then
    return false;
  end if;

  insert into ai_requests (session_id, ip_hash) values (p_session_id, p_ip_hash);
  return true;
end;
$$;

revoke execute on function check_ai_limit(text, text, int, int) from public;
grant execute on function check_ai_limit(text, text, int, int) to anon, authenticated;
