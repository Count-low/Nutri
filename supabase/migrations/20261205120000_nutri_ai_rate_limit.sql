-- Rate limit the authenticated Nutri-Local assistant by Supabase user ID.
-- The table is private; clients can only call the SECURITY DEFINER function below.

create table if not exists public.nutri_ai_rate_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0
);

alter table public.nutri_ai_rate_limits enable row level security;
revoke all on public.nutri_ai_rate_limits from anon, authenticated;

create or replace function public.consume_nutri_ai_rate_limit()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_time_value timestamptz := clock_timestamp();
  allowed boolean;
begin
  if current_user_id is null then
    return false;
  end if;

  insert into public.nutri_ai_rate_limits as existing (
    user_id,
    window_started_at,
    request_count
  )
  values (current_user_id, current_time_value, 1)
  on conflict (user_id) do update
  set
    window_started_at = case
      when existing.window_started_at <= current_time_value - interval '10 minutes'
      then current_time_value
      else existing.window_started_at
    end,
    request_count = case
      when existing.window_started_at <= current_time_value - interval '10 minutes'
      then 1
      else existing.request_count + 1
    end;

  select request_count <= 20
    into allowed
    from public.nutri_ai_rate_limits
    where user_id = current_user_id;

  return coalesce(allowed, false);
end;
$$;

revoke all on function public.consume_nutri_ai_rate_limit() from public, anon;
grant execute on function public.consume_nutri_ai_rate_limit() to authenticated;

comment on table public.nutri_ai_rate_limits is
  'Private per-account request windows for the Nutri-Local AI assistant.';

