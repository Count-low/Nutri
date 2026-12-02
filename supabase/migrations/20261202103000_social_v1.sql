-- Nutri-Local Social V1
-- Private friend network. No nutrition journal data is exposed automatically.
-- All social content is visible only to the author and accepted friends.

create table if not exists public.nutri_social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  friend_code text not null unique
    check (friend_code ~ '^[A-F0-9]{12}$'),
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_nutri_social_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.nutri_social_profiles (user_id, friend_code)
  values (
    new.id,
    upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12))
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_nutri_social_profile on auth.users;
create trigger on_auth_user_created_nutri_social_profile
  after insert on auth.users
  for each row execute procedure public.handle_new_nutri_social_profile();

insert into public.nutri_social_profiles (user_id, friend_code)
select u.id, upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12))
from auth.users u
on conflict (user_id) do nothing;

alter table public.nutri_social_profiles enable row level security;
revoke all on public.nutri_social_profiles from anon, authenticated;

create table if not exists public.nutri_friendships (
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
alter table public.nutri_friendships enable row level security;

create policy "Friends can read their own relationships"
  on public.nutri_friendships for select to authenticated
  using ((select auth.uid()) = user_a or (select auth.uid()) = user_b);
create policy "Friends can remove their own relationships"
  on public.nutri_friendships for delete to authenticated
  using ((select auth.uid()) = user_a or (select auth.uid()) = user_b);
grant select, delete on public.nutri_friendships to authenticated;
revoke insert, update, truncate, references, trigger on public.nutri_friendships from anon, authenticated;

create table if not exists public.nutri_social_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.nutri_social_blocks enable row level security;
create policy "Users can view blocks involving their account"
  on public.nutri_social_blocks for select to authenticated
  using ((select auth.uid()) = blocker_id or (select auth.uid()) = blocked_id);
create policy "Users can block other accounts"
  on public.nutri_social_blocks for insert to authenticated
  with check ((select auth.uid()) = blocker_id);
create policy "Users can undo their own blocks"
  on public.nutri_social_blocks for delete to authenticated
  using ((select auth.uid()) = blocker_id);
grant select, insert, delete on public.nutri_social_blocks to authenticated;

create table if not exists public.nutri_friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);
create unique index if not exists nutri_friend_requests_pending_unique
  on public.nutri_friend_requests (sender_id, recipient_id) where status = 'pending';
create index if not exists nutri_friend_requests_recipient_idx
  on public.nutri_friend_requests (recipient_id, status, created_at desc);
alter table public.nutri_friend_requests enable row level security;
create policy "Users can read friend requests involving their account"
  on public.nutri_friend_requests for select to authenticated
  using ((select auth.uid()) = sender_id or (select auth.uid()) = recipient_id);
grant select on public.nutri_friend_requests to authenticated;
revoke insert, update, delete, truncate, references, trigger on public.nutri_friend_requests from anon, authenticated;

create table if not exists public.nutri_social_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null check (char_length(btrim(author_name)) between 2 and 32),
  post_type text not null default 'note'
    check (post_type in ('note', 'meal', 'recipe', 'daily_prompt', 'milestone')),
  content text not null default '' check (char_length(content) <= 1200),
  image_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(btrim(content)) > 0 or image_path is not null)
);


-- Display names are always taken from the authenticated account profile.
-- Clients cannot impersonate another pseudonym by editing post/comment payloads.
create or replace function public.set_nutri_social_post_author_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select p.pseudonym into new.author_name
  from public.profiles p
  where p.user_id = new.user_id;
  if new.author_name is null then
    raise exception 'Profil Nutri-Local introuvable.';
  end if;
  return new;
end;
$$;

drop trigger if exists set_nutri_social_post_author on public.nutri_social_posts;
create trigger set_nutri_social_post_author
  before insert or update of user_id, author_name on public.nutri_social_posts
  for each row execute procedure public.set_nutri_social_post_author_name();

create index if not exists nutri_social_posts_created_idx
  on public.nutri_social_posts (created_at desc);
create index if not exists nutri_social_posts_user_idx
  on public.nutri_social_posts (user_id, created_at desc);
alter table public.nutri_social_posts enable row level security;

create policy "Authors and accepted friends can read posts"
  on public.nutri_social_posts for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      exists (
        select 1 from public.nutri_friendships f
        where (f.user_a = (select auth.uid()) and f.user_b = nutri_social_posts.user_id)
           or (f.user_b = (select auth.uid()) and f.user_a = nutri_social_posts.user_id)
      )
      and not exists (
        select 1 from public.nutri_social_blocks b
        where (b.blocker_id = (select auth.uid()) and b.blocked_id = nutri_social_posts.user_id)
           or (b.blocker_id = nutri_social_posts.user_id and b.blocked_id = (select auth.uid()))
      )
    )
  );
create policy "Users can publish their own posts"
  on public.nutri_social_posts for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Authors can edit their own posts"
  on public.nutri_social_posts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Authors can delete their own posts"
  on public.nutri_social_posts for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, insert, update, delete on public.nutri_social_posts to authenticated;

create table if not exists public.nutri_social_reactions (
  post_id uuid not null references public.nutri_social_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reaction text not null default 'like' check (reaction in ('like')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.nutri_social_reactions enable row level security;
create policy "Visible post reactions can be read"
  on public.nutri_social_reactions for select to authenticated
  using (exists (select 1 from public.nutri_social_posts p where p.id = post_id));
create policy "Users can react to visible posts"
  on public.nutri_social_reactions for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.nutri_social_posts p where p.id = post_id
  ));
create policy "Users can remove their own reactions"
  on public.nutri_social_reactions for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, insert, delete on public.nutri_social_reactions to authenticated;

create table if not exists public.nutri_social_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.nutri_social_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null check (char_length(btrim(author_name)) between 2 and 32),
  content text not null check (char_length(btrim(content)) between 1 and 600),
  created_at timestamptz not null default now()
);


create or replace function public.set_nutri_social_comment_author_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select p.pseudonym into new.author_name
  from public.profiles p
  where p.user_id = new.user_id;
  if new.author_name is null then
    raise exception 'Profil Nutri-Local introuvable.';
  end if;
  return new;
end;
$$;

drop trigger if exists set_nutri_social_comment_author on public.nutri_social_comments;
create trigger set_nutri_social_comment_author
  before insert or update of user_id, author_name on public.nutri_social_comments
  for each row execute procedure public.set_nutri_social_comment_author_name();

create index if not exists nutri_social_comments_post_idx
  on public.nutri_social_comments (post_id, created_at);
alter table public.nutri_social_comments enable row level security;
create policy "Visible post comments can be read"
  on public.nutri_social_comments for select to authenticated
  using (exists (select 1 from public.nutri_social_posts p where p.id = post_id));
create policy "Users can comment on visible posts"
  on public.nutri_social_comments for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.nutri_social_posts p where p.id = post_id)
  );
create policy "Authors can delete their own comments"
  on public.nutri_social_comments for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, insert, delete on public.nutri_social_comments to authenticated;

create table if not exists public.nutri_social_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.nutri_social_posts(id) on delete cascade,
  reason text not null default 'Contenu inapproprié',
  created_at timestamptz not null default now()
);
alter table public.nutri_social_reports enable row level security;
create policy "Users can report posts"
  on public.nutri_social_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and exists (select 1 from public.nutri_social_posts p where p.id = post_id)
  );
create policy "Users can read their own reports"
  on public.nutri_social_reports for select to authenticated
  using (reporter_id = (select auth.uid()));
grant select, insert on public.nutri_social_reports to authenticated;

-- Private photo storage. Object names start with the owner's UUID.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nutri-social', 'nutri-social', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = false, file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

create policy "Users can upload their own social photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'nutri-social'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users can delete their own social photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'nutri-social'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Friends can view shared social photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'nutri-social'
    and exists (
      select 1 from public.nutri_social_posts p
      where p.image_path = storage.objects.name
    )
  );

-- Read only the minimum public information needed to build an invitation flow.
create or replace function public.get_nutri_social_me()
returns table (account_id uuid, pseudonym text, friend_code text)
language sql
security definer
set search_path = ''
as $$
  select s.user_id, p.pseudonym, s.friend_code
  from public.nutri_social_profiles s
  join public.profiles p on p.user_id = s.user_id
  where s.user_id = (select auth.uid());
$$;

create or replace function public.get_nutri_social_friends()
returns table (friend_user_id uuid, pseudonym text, created_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select
    case when f.user_a = (select auth.uid()) then f.user_b else f.user_a end,
    p.pseudonym,
    f.created_at
  from public.nutri_friendships f
  join public.profiles p
    on p.user_id = case when f.user_a = (select auth.uid()) then f.user_b else f.user_a end
  where f.user_a = (select auth.uid()) or f.user_b = (select auth.uid())
  order by f.created_at desc;
$$;

create or replace function public.get_nutri_social_incoming_requests()
returns table (request_id uuid, sender_id uuid, sender_name text, created_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select r.id, r.sender_id, p.pseudonym, r.created_at
  from public.nutri_friend_requests r
  join public.profiles p on p.user_id = r.sender_id
  where r.recipient_id = (select auth.uid()) and r.status = 'pending'
  order by r.created_at desc;
$$;

create or replace function public.find_nutri_friend_by_code(p_friend_code text)
returns table (account_id uuid, pseudonym text)
language sql
security definer
set search_path = ''
as $$
  select s.user_id, p.pseudonym
  from public.nutri_social_profiles s
  join public.profiles p on p.user_id = s.user_id
  where s.friend_code = upper(btrim(p_friend_code))
    and s.user_id <> (select auth.uid())
    and not exists (
      select 1 from public.nutri_social_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = s.user_id)
         or (b.blocker_id = s.user_id and b.blocked_id = (select auth.uid()))
    )
  limit 1;
$$;

create or replace function public.send_nutri_friend_request(p_friend_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_id uuid;
  request_id uuid;
begin
  select s.user_id into target_id
  from public.nutri_social_profiles s
  where s.friend_code = upper(btrim(p_friend_code));

  if target_id is null or target_id = (select auth.uid()) then
    raise exception 'Code ami introuvable.';
  end if;

  if exists (
    select 1 from public.nutri_social_blocks b
    where (b.blocker_id = (select auth.uid()) and b.blocked_id = target_id)
       or (b.blocker_id = target_id and b.blocked_id = (select auth.uid()))
  ) then
    raise exception 'Cette invitation n’est pas disponible.';
  end if;

  if exists (
    select 1 from public.nutri_friendships f
    where (f.user_a = least((select auth.uid()), target_id)
       and f.user_b = greatest((select auth.uid()), target_id))
  ) then
    raise exception 'Vous êtes déjà amis.';
  end if;

  if exists (
    select 1 from public.nutri_friend_requests r
    where r.sender_id = target_id and r.recipient_id = (select auth.uid())
      and r.status = 'pending'
  ) then
    raise exception 'Cette personne t’a déjà envoyé une invitation. Accepte-la dans les demandes reçues.';
  end if;

  select r.id into request_id
  from public.nutri_friend_requests r
  where r.sender_id = (select auth.uid()) and r.recipient_id = target_id
    and r.status = 'pending';

  if request_id is null then
    insert into public.nutri_friend_requests (sender_id, recipient_id, status)
    values ((select auth.uid()), target_id, 'pending')
    returning id into request_id;
  end if;
  return request_id;
end;
$$;

create or replace function public.respond_nutri_friend_request(p_request_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_request public.nutri_friend_requests%rowtype;
  first_user uuid;
  second_user uuid;
begin
  select * into selected_request
  from public.nutri_friend_requests r
  where r.id = p_request_id
    and r.recipient_id = (select auth.uid())
    and r.status = 'pending'
  for update;

  if not found then
    raise exception 'Cette demande n’est plus disponible.';
  end if;

  update public.nutri_friend_requests
  set status = case when p_accept then 'accepted' else 'declined' end,
      updated_at = pg_catalog.now()
  where id = selected_request.id;

  if p_accept then
    first_user := least(selected_request.sender_id, selected_request.recipient_id);
    second_user := greatest(selected_request.sender_id, selected_request.recipient_id);
    insert into public.nutri_friendships (user_a, user_b)
    values (first_user, second_user)
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.remove_nutri_friend(p_friend_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.nutri_friendships f
  where (f.user_a = least((select auth.uid()), p_friend_id)
     and f.user_b = greatest((select auth.uid()), p_friend_id));
end;
$$;

create or replace function public.block_nutri_user(p_blocked_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_blocked_id = (select auth.uid()) then
    raise exception 'Action impossible sur ton propre compte.';
  end if;
  insert into public.nutri_social_blocks (blocker_id, blocked_id)
  values ((select auth.uid()), p_blocked_id)
  on conflict do nothing;

  delete from public.nutri_friendships f
  where f.user_a = least((select auth.uid()), p_blocked_id)
    and f.user_b = greatest((select auth.uid()), p_blocked_id);

  update public.nutri_friend_requests
  set status = 'declined', updated_at = pg_catalog.now()
  where status = 'pending'
    and ((sender_id = (select auth.uid()) and recipient_id = p_blocked_id)
      or (sender_id = p_blocked_id and recipient_id = (select auth.uid())));
end;
$$;

revoke all on function public.get_nutri_social_me() from public, anon;
revoke all on function public.get_nutri_social_friends() from public, anon;
revoke all on function public.get_nutri_social_incoming_requests() from public, anon;
revoke all on function public.find_nutri_friend_by_code(text) from public, anon;
revoke all on function public.send_nutri_friend_request(text) from public, anon;
revoke all on function public.respond_nutri_friend_request(uuid, boolean) from public, anon;
revoke all on function public.remove_nutri_friend(uuid) from public, anon;
revoke all on function public.block_nutri_user(uuid) from public, anon;

grant execute on function public.get_nutri_social_me() to authenticated;
grant execute on function public.get_nutri_social_friends() to authenticated;
grant execute on function public.get_nutri_social_incoming_requests() to authenticated;
grant execute on function public.find_nutri_friend_by_code(text) to authenticated;
grant execute on function public.send_nutri_friend_request(text) to authenticated;
grant execute on function public.respond_nutri_friend_request(uuid, boolean) to authenticated;
grant execute on function public.remove_nutri_friend(uuid) to authenticated;
grant execute on function public.block_nutri_user(uuid) to authenticated;

comment on table public.nutri_social_posts is
  'Voluntary social posts. Journal entries and nutrition statistics are never copied here automatically.';
comment on table public.nutri_social_profiles is
  'Private social account data. Friend codes are resolved through authenticated RPCs, not direct table reads.';
