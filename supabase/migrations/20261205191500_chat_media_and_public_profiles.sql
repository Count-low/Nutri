-- Chat attachments, short-lived photo/video playback, and public profile lookup.
-- Storage remains private. All message/media reads are scoped to conversation membership.

alter table public.nutri_messages
  add column if not exists message_type text not null default 'text',
  add column if not exists media_path text,
  add column if not exists media_mime text,
  add column if not exists media_size bigint;

alter table public.nutri_messages
  drop constraint if exists nutri_messages_message_type_check;
alter table public.nutri_messages
  add constraint nutri_messages_message_type_check
  check (message_type in ('text', 'photo', 'video', 'voice', 'expired'));

alter table public.nutri_messages
  drop constraint if exists nutri_messages_media_consistency_check;
alter table public.nutri_messages
  add constraint nutri_messages_media_consistency_check
  check (
    (message_type in ('text', 'expired') and media_path is null)
    or
    (message_type in ('photo', 'video', 'voice') and media_path is not null and media_mime is not null and media_size is not null)
  );

create table if not exists public.nutri_message_media_views (
  message_id uuid not null references public.nutri_messages(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  view_count smallint not null default 0 check (view_count between 0 and 2),
  first_viewed_at timestamptz not null default now(),
  last_viewed_at timestamptz not null default now(),
  primary key (message_id, viewer_id)
);

alter table public.nutri_message_media_views enable row level security;
revoke all on table public.nutri_message_media_views from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'nutri-chat-media',
  'nutri-chat-media',
  false,
  26214400,
  array[
    'image/jpeg','image/png','image/webp','image/heic','image/heif',
    'video/mp4','video/quicktime','video/webm',
    'audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav'
  ]::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Nutri chat members can upload their own media" on storage.objects;
create policy "Nutri chat members can upload their own media"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'nutri-chat-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and public.is_nutri_conversation_member(((storage.foldername(name))[2])::uuid)
);

drop policy if exists "Nutri chat members can read their media" on storage.objects;
create policy "Nutri chat members can read their media"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'nutri-chat-media'
  and exists (
    select 1
    from public.nutri_messages m
    where m.media_path = storage.objects.name
      and public.is_nutri_conversation_member(m.conversation_id)
      and (
        m.message_type = 'voice'
        or (
          m.message_type in ('photo','video')
          and m.created_at > now() - interval '5 minutes'
          and exists (
            select 1
            from public.nutri_message_media_views v
            where v.message_id = m.id
              and v.viewer_id = (select auth.uid())
              and v.view_count between 1 and 2
          )
        )
      )
  )
);

drop policy if exists "Nutri chat members can remove expired media" on storage.objects;
create policy "Nutri chat members can remove expired media"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'nutri-chat-media'
  and exists (
    select 1
    from public.nutri_messages m
    where m.media_path = storage.objects.name
      and public.is_nutri_conversation_member(m.conversation_id)
      and (
        m.sender_id = (select auth.uid())
        or (
          m.message_type in ('photo','video')
          and (
            m.created_at <= now() - interval '5 minutes'
            or not exists (
              select 1
              from public.nutri_conversation_members recipient
              where recipient.conversation_id = m.conversation_id
                and recipient.user_id <> m.sender_id
                and not exists (
                  select 1
                  from public.nutri_message_media_views v
                  where v.message_id = m.id
                    and v.viewer_id = recipient.user_id
                    and v.view_count >= 2
                )
            )
          )
        )
      )
  )
);

create or replace function public.send_nutri_media_message(
  p_conversation_id uuid,
  p_message_type text,
  p_media_path text,
  p_media_mime text,
  p_media_size bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := (select auth.uid());
  new_message_id uuid;
  clean_type text := lower(btrim(coalesce(p_message_type, '')));
  clean_mime text := lower(btrim(coalesce(p_media_mime, '')));
  clean_path text := btrim(coalesce(p_media_path, ''));
  max_size bigint;
  fallback_body text;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour envoyer un média.';
  end if;
  if not public.is_nutri_conversation_member(p_conversation_id) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;
  if clean_type not in ('photo','video','voice') then
    raise exception 'Type de média non pris en charge.';
  end if;
  if cardinality(pg_catalog.string_to_array(clean_path, '/')) <> 3
     or pg_catalog.split_part(clean_path, '/', 1) <> current_user_id::text
     or pg_catalog.split_part(clean_path, '/', 2) <> p_conversation_id::text
     or clean_path like '%..%' then
    raise exception 'Chemin de fichier invalide.';
  end if;

  if clean_type = 'photo' then
    max_size := 8388608;
    if clean_mime not in ('image/jpeg','image/png','image/webp','image/heic','image/heif') then
      raise exception 'Format photo non pris en charge.';
    end if;
    fallback_body := 'Photo';
  elsif clean_type = 'video' then
    max_size := 26214400;
    if clean_mime not in ('video/mp4','video/quicktime','video/webm') then
      raise exception 'Format vidéo non pris en charge.';
    end if;
    fallback_body := 'Vidéo';
  else
    max_size := 10485760;
    if clean_mime not in ('audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav') then
      raise exception 'Format audio non pris en charge.';
    end if;
    fallback_body := 'Message vocal';
  end if;

  if p_media_size is null or p_media_size < 1 or p_media_size > max_size then
    raise exception 'La taille de ce média dépasse la limite autorisée.';
  end if;

  insert into public.nutri_messages (
    conversation_id, sender_id, body, message_type, media_path, media_mime, media_size
  )
  values (
    p_conversation_id, current_user_id, fallback_body,
    clean_type, clean_path, clean_mime, p_media_size
  )
  returning id into new_message_id;

  update public.nutri_conversations
  set last_message_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_conversation_id;

  return new_message_id;
end;
$function$;

create or replace function public.record_nutri_message_media_view(p_message_id uuid)
returns smallint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := (select auth.uid());
  media_message public.nutri_messages%rowtype;
  next_view_count smallint;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour ouvrir ce média.';
  end if;

  select * into media_message
  from public.nutri_messages
  where id = p_message_id;

  if not found or media_message.message_type not in ('photo','video') or media_message.media_path is null then
    raise exception 'Ce média n’est plus disponible.';
  end if;
  if not public.is_nutri_conversation_member(media_message.conversation_id) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;
  if media_message.created_at <= pg_catalog.now() - interval '5 minutes' then
    raise exception 'Ce média a expiré après cinq minutes.';
  end if;

  insert into public.nutri_message_media_views (message_id, viewer_id, view_count)
  values (p_message_id, current_user_id, 1)
  on conflict (message_id, viewer_id) do update
    set view_count = least(2, public.nutri_message_media_views.view_count + 1),
        last_viewed_at = pg_catalog.now()
    where public.nutri_message_media_views.view_count < 2
  returning view_count into next_view_count;

  if next_view_count is null then
    raise exception 'Tu as déjà ouvert ce média deux fois.';
  end if;
  return next_view_count;
end;
$function$;

create or replace function public.cleanup_nutri_message_media(p_message_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  media_message public.nutri_messages%rowtype;
  all_recipients_finished boolean;
begin
  if auth.uid() is null then
    raise exception 'Connecte-toi pour nettoyer ce média.';
  end if;

  select * into media_message
  from public.nutri_messages
  where id = p_message_id;

  if not found or media_message.media_path is null
     or media_message.message_type not in ('photo','video') then
    return null;
  end if;
  if not public.is_nutri_conversation_member(media_message.conversation_id) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;

  select not exists (
    select 1
    from public.nutri_conversation_members recipient
    where recipient.conversation_id = media_message.conversation_id
      and recipient.user_id <> media_message.sender_id
      and not exists (
        select 1 from public.nutri_message_media_views v
        where v.message_id = media_message.id
          and v.viewer_id = recipient.user_id
          and v.view_count >= 2
      )
  ) into all_recipients_finished;

  if media_message.created_at <= pg_catalog.now() - interval '5 minutes'
     or all_recipients_finished then
    return media_message.media_path;
  end if;
  return null;
end;
$function$;

create or replace function public.finalize_nutri_message_media_delete(p_message_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  media_message public.nutri_messages%rowtype;
  all_recipients_finished boolean;
begin
  if auth.uid() is null then
    raise exception 'Connecte-toi pour finaliser ce média.';
  end if;

  select * into media_message
  from public.nutri_messages
  where id = p_message_id;

  if not found or media_message.media_path is null then
    return false;
  end if;
  if not public.is_nutri_conversation_member(media_message.conversation_id) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;

  select not exists (
    select 1
    from public.nutri_conversation_members recipient
    where recipient.conversation_id = media_message.conversation_id
      and recipient.user_id <> media_message.sender_id
      and not exists (
        select 1 from public.nutri_message_media_views v
        where v.message_id = media_message.id
          and v.viewer_id = recipient.user_id
          and v.view_count >= 2
      )
  ) into all_recipients_finished;

  if media_message.created_at > pg_catalog.now() - interval '5 minutes'
     and not all_recipients_finished then
    return false;
  end if;

  update public.nutri_messages
  set message_type = 'expired',
      body = case when media_message.message_type = 'photo' then 'Photo expirée' else 'Vidéo expirée' end,
      media_path = null,
      media_mime = null,
      media_size = null
  where id = p_message_id
    and media_path = media_message.media_path;
  return found;
end;
$function$;

drop function if exists public.get_nutri_conversation_messages(uuid, integer);
create function public.get_nutri_conversation_messages(
  p_conversation_id uuid,
  p_limit integer default 100
)
returns table(
  message_id uuid,
  sender_id uuid,
  pseudonym text,
  body text,
  created_at timestamptz,
  message_type text,
  media_path text,
  media_mime text,
  media_size bigint,
  media_view_count integer,
  media_expires_at timestamptz
)
language sql
security definer
set search_path = ''
as $function$
  select
    recent.message_id,
    recent.sender_id,
    recent.pseudonym,
    recent.body,
    recent.created_at,
    recent.message_type,
    recent.media_path,
    recent.media_mime,
    recent.media_size,
    coalesce(recent.media_view_count, 0)::integer,
    recent.media_expires_at
  from (
    select
      msg.id as message_id,
      msg.sender_id,
      coalesce(p.pseudonym, 'Membre') as pseudonym,
      msg.body,
      msg.created_at,
      msg.message_type,
      msg.media_path,
      msg.media_mime,
      msg.media_size,
      views.view_count as media_view_count,
      msg.created_at + interval '5 minutes' as media_expires_at
    from public.nutri_messages msg
    join public.nutri_conversation_members mine
      on mine.conversation_id = msg.conversation_id
     and mine.user_id = (select auth.uid())
    left join public.profiles p on p.user_id = msg.sender_id
    left join public.nutri_message_media_views views
      on views.message_id = msg.id
     and views.viewer_id = (select auth.uid())
    where msg.conversation_id = p_conversation_id
    order by msg.created_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) recent
  order by recent.created_at asc;
$function$;

drop function if exists public.find_nutri_friend_by_pseudonym(text);
create function public.find_nutri_friend_by_pseudonym(p_pseudonym text)
returns table(account_id uuid, pseudonym text)
language sql
security definer
set search_path = ''
as $function$
  select p.user_id, p.pseudonym
  from public.profiles p
  where nullif(btrim(p_pseudonym), '') is not null
    and lower(btrim(p.pseudonym)) = lower(btrim(p_pseudonym))
    and p.user_id <> (select auth.uid())
    and not exists (
      select 1 from public.nutri_social_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.user_id)
         or (b.blocker_id = p.user_id and b.blocked_id = (select auth.uid()))
    )
  limit 1;
$function$;

create or replace function public.get_nutri_public_profile(p_user_id uuid)
returns table(user_id uuid, pseudonym text, is_friend boolean, created_at timestamptz)
language sql
security definer
set search_path = ''
as $function$
  select
    p.user_id,
    p.pseudonym,
    (
      p.user_id = (select auth.uid())
      or exists (
        select 1 from public.nutri_friendships f
        where (f.user_a = (select auth.uid()) and f.user_b = p.user_id)
           or (f.user_b = (select auth.uid()) and f.user_a = p.user_id)
      )
    ) as is_friend,
    p.created_at
  from public.profiles p
  where p.user_id = p_user_id
    and (select auth.uid()) is not null
    and not exists (
      select 1 from public.nutri_social_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.user_id)
         or (b.blocked_id = (select auth.uid()) and b.blocker_id = p.user_id)
    );
$function$;

revoke all on function public.send_nutri_media_message(uuid,text,text,text,bigint) from public, anon;
revoke all on function public.record_nutri_message_media_view(uuid) from public, anon;
revoke all on function public.cleanup_nutri_message_media(uuid) from public, anon;
revoke all on function public.finalize_nutri_message_media_delete(uuid) from public, anon;
revoke all on function public.get_nutri_conversation_messages(uuid,integer) from public, anon;
revoke all on function public.find_nutri_friend_by_pseudonym(text) from public, anon;
revoke all on function public.get_nutri_public_profile(uuid) from public, anon;

grant execute on function public.send_nutri_media_message(uuid,text,text,text,bigint) to authenticated;
grant execute on function public.record_nutri_message_media_view(uuid) to authenticated;
grant execute on function public.cleanup_nutri_message_media(uuid) to authenticated;
grant execute on function public.finalize_nutri_message_media_delete(uuid) to authenticated;
grant execute on function public.get_nutri_conversation_messages(uuid,integer) to authenticated;
grant execute on function public.find_nutri_friend_by_pseudonym(text) to authenticated;
grant execute on function public.get_nutri_public_profile(uuid) to authenticated;
