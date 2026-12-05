create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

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
        m.message_type = 'voice'
        or (
          m.message_type in ('photo','video')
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

create or replace function private.can_delete_nutri_chat_media(p_path text)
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
        m.sender_id = (select auth.uid())
        or (
          m.message_type in ('photo','video')
          and (
            m.created_at <= pg_catalog.now() - interval '5 minutes'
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
  );
$function$;

revoke all on function private.can_read_nutri_chat_media(text) from public, anon;
revoke all on function private.can_delete_nutri_chat_media(text) from public, anon;
grant execute on function private.can_read_nutri_chat_media(text) to authenticated;
grant execute on function private.can_delete_nutri_chat_media(text) to authenticated;

drop policy if exists "Nutri chat members can read their media" on storage.objects;
create policy "Nutri chat members can read their media"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'nutri-chat-media'
  and private.can_read_nutri_chat_media(name)
);

drop policy if exists "Nutri chat members can remove expired media" on storage.objects;
create policy "Nutri chat members can remove expired media"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'nutri-chat-media'
  and private.can_delete_nutri_chat_media(name)
);
