-- Nutri-Local cloud foundation
-- Authentication is handled by Supabase Auth. This migration never stores passwords.
-- Each authenticated user can access only their own profile and nutrition records.

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  pseudonym text not null
    check (char_length(btrim(pseudonym)) between 2 and 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists profiles_pseudonym_ci_unique
  on public.profiles (lower(btrim(pseudonym)));

alter table public.profiles enable row level security;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own pseudonym" on public.profiles;
create policy "Users can update their own pseudonym"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, update on public.profiles to authenticated;
revoke all on public.profiles from anon;

-- Create a profile row as soon as the Auth user is created. This is important
-- when email confirmation is enabled and no client session exists yet.
create or replace function public.handle_new_nutri_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_pseudonym text;
begin
  requested_pseudonym := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'pseudonym', '')), '');

  if requested_pseudonym is null then
    requested_pseudonym := 'Membre-' || left(new.id::text, 8);
  end if;

  insert into public.profiles (user_id, pseudonym)
  values (new.id, requested_pseudonym);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_nutri_profile on auth.users;
create trigger on_auth_user_created_nutri_profile
  after insert on auth.users
  for each row execute procedure public.handle_new_nutri_user();

-- The admin list is managed only from the Supabase SQL editor or trusted
-- server-side functions. Regular users cannot grant themselves admin rights.
create table if not exists public.nutri_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.nutri_admins enable row level security;

drop policy if exists "Admins can read their own admin flag" on public.nutri_admins;
create policy "Admins can read their own admin flag"
  on public.nutri_admins for select
  to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.nutri_admins to authenticated;
revoke insert, update, delete, truncate, references, trigger on public.nutri_admins from anon, authenticated;

-- Generic JSONB records preserve the existing IndexedDB row structures while
-- allowing a later offline-first sync implementation. Local safety/backup stores
-- are intentionally excluded from cloud sync.
create table if not exists public.nutri_user_data (
  user_id uuid not null references auth.users (id) on delete cascade,
  collection text not null check (collection in (
    'app_meta',
    'profile',
    'body_stats_versions',
    'nutrition_goals',
    'meal_categories',
    'user_foods',
    'food_log_entries',
    'measurements'
  )),
  record_id text not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, collection, record_id)
);

create index if not exists nutri_user_data_collection_idx
  on public.nutri_user_data (user_id, collection);

alter table public.nutri_user_data enable row level security;

drop policy if exists "Users can read their own nutrition data" on public.nutri_user_data;
create policy "Users can read their own nutrition data"
  on public.nutri_user_data for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own nutrition data" on public.nutri_user_data;
create policy "Users can insert their own nutrition data"
  on public.nutri_user_data for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own nutrition data" on public.nutri_user_data;
create policy "Users can update their own nutrition data"
  on public.nutri_user_data for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own nutrition data" on public.nutri_user_data;
create policy "Users can delete their own nutrition data"
  on public.nutri_user_data for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.nutri_user_data to authenticated;
revoke all on public.nutri_user_data from anon;

create or replace function public.set_nutri_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_nutri_user_data_updated_at on public.nutri_user_data;
create trigger set_nutri_user_data_updated_at
  before update on public.nutri_user_data
  for each row execute procedure public.set_nutri_updated_at();

drop trigger if exists set_nutri_profile_updated_at on public.profiles;
create trigger set_nutri_profile_updated_at
  before update on public.profiles
  for each row execute procedure public.set_nutri_updated_at();

comment on table public.profiles is
  'Public, non-sensitive Nutri-Local account metadata. Authentication credentials stay in Supabase Auth.';
comment on table public.nutri_admins is
  'Server-managed administrator allowlist. Do not grant write access to application clients.';
comment on table public.nutri_user_data is
  'Per-user JSONB sync rows for Nutri-Local personal data. RLS isolates every user.';
