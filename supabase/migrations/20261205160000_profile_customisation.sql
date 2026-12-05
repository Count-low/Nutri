-- Profile customisation: private avatar image and user-selected profile wall colour.
-- Email addresses remain exclusively in auth.users and are not added to public.profiles.

alter table public.profiles
  add column if not exists avatar_path text,
  add column if not exists wall_color text not null default '#285b43';

do $profile$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_avatar_path_own_folder'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_avatar_path_own_folder
      check (avatar_path is null or avatar_path like (user_id::text || '/%'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_wall_color_hex'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_wall_color_hex
      check (wall_color ~ '^#[0-9A-Fa-f]{6}$');
  end if;
end;
$profile$;

-- Private bucket: signed URLs are created only after the account has authenticated.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'nutri-profile-assets',
  'nutri-profile-assets',
  false,
  2097152,
  array['image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/webp'];

drop policy if exists "Users can view their own Nutri profile avatars" on storage.objects;
create policy "Users can view their own Nutri profile avatars"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'nutri-profile-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can upload their own Nutri profile avatars" on storage.objects;
create policy "Users can upload their own Nutri profile avatars"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'nutri-profile-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name like ((select auth.uid())::text || '/avatar-%')
  );

drop policy if exists "Users can delete their own Nutri profile avatars" on storage.objects;
create policy "Users can delete their own Nutri profile avatars"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'nutri-profile-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

comment on column public.profiles.avatar_path is
  'Private avatar object path in storage bucket nutri-profile-assets; owner-only Storage policies apply.';
comment on column public.profiles.wall_color is
  'User-selected profile cover colour in #RRGGBB format.';
comment on table public.profiles is
  'Private account profile. RLS permits a user to read and update only their own row; email stays in Supabase Auth.';
