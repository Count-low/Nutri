-- Camera capture behaviour is handled by the client.
-- Keep media private, allow ordinary document attachments, and ensure the sender
-- cannot consume or open their own ephemeral photo/video message.

alter table public.nutri_messages
  add column if not exists media_name text;

alter table public.nutri_messages
  drop constraint if exists nutri_messages_message_type_check;
alter table public.nutri_messages
  add constraint nutri_messages_message_type_check
  check (message_type in ('text','photo','video','voice','file','expired'));

alter table public.nutri_messages
  drop constraint if exists nutri_messages_media_consistency_check;
alter table public.nutri_messages
  add constraint nutri_messages_media_consistency_check
  check (
    (message_type in ('text','expired') and media_path is null)
    or
    (message_type in ('photo','video','voice','file')
      and media_path is not null
      and media_mime is not null
      and media_size is not null)
  );

update storage.buckets
set allowed_mime_types = array[
  'image/jpeg','image/png','image/webp','image/heic','image/heif',
  'video/mp4','video/quicktime','video/webm',
  'audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav',
  'application/pdf','text/plain','text/csv','application/rtf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip','application/x-zip-compressed','application/octet-stream',
  'application/epub+zip',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation'
]::text[],
file_size_limit = 26214400
where id='nutri-chat-media';

drop function if exists public.send_nutri_media_message(uuid,text,text,text,bigint);
create function public.send_nutri_media_message(
  p_conversation_id uuid,
  p_message_type text,
  p_media_path text,
  p_media_mime text,
  p_media_size bigint,
  p_media_name text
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
  clean_name text := left(btrim(coalesce(p_media_name, 'Fichier')), 180);
  max_size bigint;
  fallback_body text;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour envoyer une pièce jointe.';
  end if;
  if not public.is_nutri_conversation_member(p_conversation_id) then
    raise exception 'Tu ne participes pas à cette conversation.';
  end if;
  if clean_type not in ('photo','video','voice','file') then
    raise exception 'Type de pièce jointe non pris en charge.';
  end if;
  if cardinality(pg_catalog.string_to_array(clean_path, '/')) <> 3
     or pg_catalog.split_part(clean_path, '/', 1) <> current_user_id::text
     or pg_catalog.split_part(clean_path, '/', 2) <> p_conversation_id::text
     or clean_path like '%..%' then
    raise exception 'Chemin de fichier invalide.';
  end if;
  if clean_name = '' then
    clean_name := 'Fichier';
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
  elsif clean_type = 'voice' then
    max_size := 10485760;
    if clean_mime not in ('audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav') then
      raise exception 'Format audio non pris en charge.';
    end if;
    fallback_body := 'Message vocal';
  else
    max_size := 26214400;
    if clean_mime not in (
      'application/pdf','text/plain','text/csv','application/rtf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip','application/x-zip-compressed','application/octet-stream',
      'application/epub+zip',
      'application/vnd.oasis.opendocument.text',
      'application/vnd.oasis.opendocument.spreadsheet',
      'application/vnd.oasis.opendocument.presentation'
    ) then
      raise exception 'Type de fichier non pris en charge.';
    end if;
    fallback_body := 'Fichier : ' || clean_name;
  end if;

  if p_media_size is null or p_media_size < 1 or p_media_size > max_size then
    raise exception 'La taille de cette pièce jointe dépasse la limite autorisée.';
  end if;

  insert into public.nutri_messages (
    conversation_id, sender_id, body, message_type, media_path, media_mime, media_size, media_name
  )
  values (
    p_conversation_id, current_user_id, fallback_body,
    clean_type, clean_path, clean_mime, p_media_size, clean_name
  )
  returning id into new_message_id;

  update public.nutri_conversations
  set last_message_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_conversation_id;

  return new_message_id;
end;
$function$;

revoke all on function public.send_nutri_media_message(uuid,text,text,text,bigint,text) from public, anon;
grant execute on function public.send_nutri_media_message(uuid,text,text,text,bigint,text) to authenticated;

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
  if media_message.sender_id = current_user_id then
    raise exception 'Tu as envoyé ce média : seul le destinataire peut le lire.';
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

revoke all on function public.record_nutri_message_media_view(uuid) from public, anon;
grant execute on function public.record_nutri_message_media_view(uuid) to authenticated;

create or replace function private.can_read_nutri_chat_media(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.nutri_messages m
    where m.media_path = p_path
      and public.is_nutri_conversation_member(m.conversation_id)
      and (
        m.message_type in ('voice','file')
        or (
          m.message_type in ('photo','video')
          and m.sender_id <> (select auth.uid())
          and m.created_at > pg_catalog.now() - interval '5 minutes'
          and exists (
            select 1
            from public.nutri_message_media_views v
            where v.message_id = m.id
              and v.viewer_id = (select auth.uid())
              and v.view_count between 1 and 2
          )
        )
      )
  );
$function$;

revoke all on function private.can_read_nutri_chat_media(text) from public, anon;
grant execute on function private.can_read_nutri_chat_media(text) to authenticated;

drop function if exists public.get_nutri_conversation_messages(uuid,integer);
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
  media_expires_at timestamptz,
  media_name text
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
    recent.media_expires_at,
    recent.media_name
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
      msg.created_at + interval '5 minutes' as media_expires_at,
      msg.media_name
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

revoke all on function public.get_nutri_conversation_messages(uuid,integer) from public, anon;
grant execute on function public.get_nutri_conversation_messages(uuid,integer) to authenticated;
