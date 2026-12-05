-- Private one-to-one and group conversations for Nutri-Local.
-- Conversations are available to authenticated accounts only. No e-mail fields are exposed.

create table if not exists public.nutri_conversations (
  id uuid primary key default gen_random_uuid(),
  conversation_type text not null check (conversation_type in ('direct', 'group')),
  title text,
  direct_key text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  check (
    (conversation_type = 'direct' and direct_key is not null and title is null)
    or (conversation_type = 'group' and direct_key is null and title is not null)
  )
);

create unique index if not exists nutri_conversations_direct_key_unique
  on public.nutri_conversations(direct_key)
  where conversation_type = 'direct';

create table if not exists public.nutri_conversation_members (
  conversation_id uuid not null references public.nutri_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);

create index if not exists nutri_conversation_members_user_idx
  on public.nutri_conversation_members(user_id, joined_at desc);

create table if not exists public.nutri_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.nutri_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default now()
);

create index if not exists nutri_messages_conversation_created_idx
  on public.nutri_messages(conversation_id, created_at desc);

alter table public.nutri_conversations enable row level security;
alter table public.nutri_conversation_members enable row level security;
alter table public.nutri_messages enable row level security;

-- Definer helper avoids recursive RLS when policies inspect the membership table.
create or replace function public.is_nutri_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $
  select exists (
    select 1 from public.nutri_conversation_members m
    where m.conversation_id = p_conversation_id
      and m.user_id = (select auth.uid())
  );
$;

revoke all on function public.is_nutri_conversation_member(uuid) from public, anon;
grant execute on function public.is_nutri_conversation_member(uuid) to authenticated;

drop policy if exists "Conversation members can read their conversations" on public.nutri_conversations;
create policy "Conversation members can read their conversations"
  on public.nutri_conversations for select to authenticated
  using (public.is_nutri_conversation_member(id));

drop policy if exists "Members can read participants in their conversations" on public.nutri_conversation_members;
create policy "Members can read participants in their conversations"
  on public.nutri_conversation_members for select to authenticated
  using (public.is_nutri_conversation_member(conversation_id));

drop policy if exists "Conversation members can read messages" on public.nutri_messages;
create policy "Conversation members can read messages"
  on public.nutri_messages for select to authenticated
  using (public.is_nutri_conversation_member(conversation_id));

grant select on public.nutri_conversations to authenticated;
grant select on public.nutri_conversation_members to authenticated;
grant select on public.nutri_messages to authenticated;
revoke all on public.nutri_conversations from anon;
revoke all on public.nutri_conversation_members from anon;
revoke all on public.nutri_messages from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.nutri_conversations, public.nutri_conversation_members, public.nutri_messages
  from anon, authenticated;

create or replace function public.search_nutri_people_for_chat(p_query text)
returns table (account_id uuid, pseudonym text)
language sql
security definer
set search_path = ''
as $$
  select p.user_id, p.pseudonym
  from public.profiles p
  where char_length(btrim(coalesce(p_query, ''))) >= 2
    and position(lower(btrim(p_query)) in lower(p.pseudonym)) > 0
    and p.user_id <> (select auth.uid())
    and not exists (
      select 1 from public.nutri_social_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.user_id)
         or (b.blocker_id = p.user_id and b.blocked_id = (select auth.uid()))
    )
  order by p.pseudonym
  limit 20;
$$;

create or replace function public.create_or_get_nutri_direct_conversation(p_target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  normalized_key text;
  conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour envoyer un message.';
  end if;
  if p_target_user_id is null or p_target_user_id = current_user_id then
    raise exception 'Tu ne peux pas créer une conversation avec ton propre compte.';
  end if;
  if not exists (select 1 from public.profiles p where p.user_id = p_target_user_id) then
    raise exception 'Ce compte Nutri-Local est introuvable.';
  end if;
  if exists (
    select 1 from public.nutri_social_blocks b
    where (b.blocker_id = current_user_id and b.blocked_id = p_target_user_id)
       or (b.blocker_id = p_target_user_id and b.blocked_id = current_user_id)
  ) then
    raise exception 'Cette conversation n’est pas disponible.';
  end if;

  normalized_key := least(current_user_id, p_target_user_id)::text || ':' ||
                    greatest(current_user_id, p_target_user_id)::text;

  insert into public.nutri_conversations (conversation_type, direct_key, created_by)
  values ('direct', normalized_key, current_user_id)
  on conflict (direct_key) where conversation_type = 'direct' do nothing;

  select c.id into conversation_id
  from public.nutri_conversations c
  where c.direct_key = normalized_key
    and c.conversation_type = 'direct';

  insert into public.nutri_conversation_members (conversation_id, user_id, role)
  values
    (conversation_id, current_user_id, 'member'),
    (conversation_id, p_target_user_id, 'member')
  on conflict do nothing;

  return conversation_id;
end;
$$;

create or replace function public.create_nutri_group_conversation(p_title text, p_member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  selected_ids uuid[];
  valid_count integer;
  blocked_count integer;
  conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour créer un groupe.';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 48 then
    raise exception 'Le nom du groupe doit contenir entre 2 et 48 caractères.';
  end if;

  select coalesce(array_agg(distinct x.user_id), '{}'::uuid[])
    into selected_ids
  from unnest(coalesce(p_member_ids, '{}'::uuid[])) as x(user_id)
  where x.user_id is not null and x.user_id <> current_user_id;

  if cardinality(selected_ids) < 2 then
    raise exception 'Sélectionne au moins deux autres personnes pour créer un groupe.';
  end if;
  if cardinality(selected_ids) > 19 then
    raise exception 'Un groupe peut contenir au maximum 20 participants, toi compris.';
  end if;

  select count(*) into valid_count
  from public.profiles p
  where p.user_id = any(selected_ids);

  if valid_count <> cardinality(selected_ids) then
    raise exception 'Un des comptes sélectionnés est introuvable.';
  end if;

  select count(*) into blocked_count
  from public.nutri_social_blocks b
  where (b.blocker_id = current_user_id and b.blocked_id = any(selected_ids))
     or (b.blocked_id = current_user_id and b.blocker_id = any(selected_ids));

  if blocked_count > 0 then
    raise exception 'Un des comptes sélectionnés n’est pas disponible.';
  end if;

  -- Do not create a shared group between two members who have blocked one another.
  select count(*) into blocked_count
  from public.nutri_social_blocks b
  where b.blocker_id = any(selected_ids)
    and b.blocked_id = any(selected_ids);
  if blocked_count > 0 then
    raise exception 'Le groupe ne peut pas réunir des comptes qui se sont bloqués.';
  end if;

  insert into public.nutri_conversations (conversation_type, title, created_by)
  values ('group', btrim(p_title), current_user_id)
  returning id into conversation_id;

  insert into public.nutri_conversation_members (conversation_id, user_id, role)
  values (conversation_id, current_user_id, 'admin');

  insert into public.nutri_conversation_members (conversation_id, user_id, role)
  select conversation_id, x.user_id, 'member'
  from unnest(selected_ids) as x(user_id)
  on conflict do nothing;

  return conversation_id;
end;
$$;

create or replace function public.list_nutri_conversations()
returns table (
  conversation_id uuid,
  conversation_type text,
  title text,
  last_message_at timestamptz,
  created_at timestamptz,
  members jsonb,
  last_message text,
  last_sender_id uuid
)
language sql
security definer
set search_path = ''
as $$
  select
    c.id,
    c.conversation_type,
    c.title,
    c.last_message_at,
    c.created_at,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'account_id', m.user_id,
          'pseudonym', coalesce(p.pseudonym, 'Membre'),
          'role', m.role
        ) order by m.joined_at
      )
      from public.nutri_conversation_members m
      left join public.profiles p on p.user_id = m.user_id
      where m.conversation_id = c.id
    ), '[]'::jsonb),
    (select msg.body from public.nutri_messages msg where msg.conversation_id = c.id order by msg.created_at desc limit 1),
    (select msg.sender_id from public.nutri_messages msg where msg.conversation_id = c.id order by msg.created_at desc limit 1)
  from public.nutri_conversations c
  join public.nutri_conversation_members mine on mine.conversation_id = c.id
  where mine.user_id = (select auth.uid())
  order by c.last_message_at desc, c.created_at desc;
$$;

create or replace function public.get_nutri_conversation_messages(p_conversation_id uuid, p_limit integer default 100)
returns table (message_id uuid, sender_id uuid, pseudonym text, body text, created_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select recent.message_id, recent.sender_id, recent.pseudonym, recent.body, recent.created_at
  from (
    select
      msg.id as message_id,
      msg.sender_id,
      coalesce(p.pseudonym, 'Membre') as pseudonym,
      msg.body,
      msg.created_at
    from public.nutri_messages msg
    join public.nutri_conversation_members mine
      on mine.conversation_id = msg.conversation_id
     and mine.user_id = (select auth.uid())
    left join public.profiles p on p.user_id = msg.sender_id
    where msg.conversation_id = p_conversation_id
    order by msg.created_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) recent
  order by recent.created_at asc;
$$;

create or replace function public.send_nutri_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  new_message_id uuid;
  clean_body text := btrim(coalesce(p_body, ''));
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour envoyer un message.';
  end if;
  if char_length(clean_body) not between 1 and 3000 then
    raise exception 'Un message doit contenir entre 1 et 3 000 caractères.';
  end if;
  if not exists (
    select 1 from public.nutri_conversation_members m
    where m.conversation_id = p_conversation_id
      and m.user_id = current_user_id
  ) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;

  insert into public.nutri_messages (conversation_id, sender_id, body)
  values (p_conversation_id, current_user_id, clean_body)
  returning id into new_message_id;

  update public.nutri_conversations
  set last_message_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_conversation_id;

  return new_message_id;
end;
$$;

revoke all on function public.search_nutri_people_for_chat(text) from public, anon;
revoke all on function public.create_or_get_nutri_direct_conversation(uuid) from public, anon;
revoke all on function public.create_nutri_group_conversation(text, uuid[]) from public, anon;
revoke all on function public.list_nutri_conversations() from public, anon;
revoke all on function public.get_nutri_conversation_messages(uuid, integer) from public, anon;
revoke all on function public.send_nutri_message(uuid, text) from public, anon;

grant execute on function public.search_nutri_people_for_chat(text) to authenticated;
grant execute on function public.create_or_get_nutri_direct_conversation(uuid) to authenticated;
grant execute on function public.create_nutri_group_conversation(text, uuid[]) to authenticated;
grant execute on function public.list_nutri_conversations() to authenticated;
grant execute on function public.get_nutri_conversation_messages(uuid, integer) to authenticated;
grant execute on function public.send_nutri_message(uuid, text) to authenticated;

-- Enable realtime delivery for new messages and incoming conversation memberships.
do $realtime$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'nutri_messages'
    ) then
      execute 'alter publication supabase_realtime add table public.nutri_messages';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'nutri_conversation_members'
    ) then
      execute 'alter publication supabase_realtime add table public.nutri_conversation_members';
    end if;
  end if;
end;
$realtime$;

comment on table public.nutri_conversations is
  'Private direct and group conversations. Only members can read them.';
comment on table public.nutri_conversation_members is
  'Membership and roles for private Nutri-Local conversations.';
comment on table public.nutri_messages is
  'Private text messages; access is restricted to conversation members.';
