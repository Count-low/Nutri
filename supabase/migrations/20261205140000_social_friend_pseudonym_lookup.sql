-- Friend invitations are resolved by unique pseudonym instead of sharing a friend code.
-- profiles_pseudonym_ci_unique guarantees case-insensitive uniqueness.
create or replace function public.find_nutri_friend_by_pseudonym(p_pseudonym text)
returns table (account_id uuid, pseudonym text)
language sql
security definer
set search_path = ''
as $$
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
$$;

drop function if exists public.send_nutri_friend_request(text);
create function public.send_nutri_friend_request(p_pseudonym text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_id uuid;
  request_id uuid;
begin
  if current_user_id is null then
    raise exception 'Connecte-toi pour inviter un ami.';
  end if;

  if nullif(btrim(p_pseudonym), '') is null
     or char_length(btrim(p_pseudonym)) not between 2 and 32 then
    raise exception 'Saisis un pseudonyme valide (2 à 32 caractères).';
  end if;

  select p.user_id into target_id
  from public.profiles p
  where lower(btrim(p.pseudonym)) = lower(btrim(p_pseudonym))
  limit 1;

  if target_id is null or target_id = current_user_id then
    raise exception 'Aucun autre compte ne correspond à ce pseudonyme.';
  end if;

  if exists (
    select 1 from public.nutri_social_blocks b
    where (b.blocker_id = current_user_id and b.blocked_id = target_id)
       or (b.blocker_id = target_id and b.blocked_id = current_user_id)
  ) then
    raise exception 'Cette invitation n’est pas disponible.';
  end if;

  if exists (
    select 1 from public.nutri_friendships f
    where f.user_a = least(current_user_id, target_id)
      and f.user_b = greatest(current_user_id, target_id)
  ) then
    raise exception 'Vous êtes déjà amis.';
  end if;

  if exists (
    select 1 from public.nutri_friend_requests r
    where r.sender_id = target_id and r.recipient_id = current_user_id
      and r.status = 'pending'
  ) then
    raise exception 'Cette personne t’a déjà envoyé une invitation. Accepte-la dans les demandes reçues.';
  end if;

  select r.id into request_id
  from public.nutri_friend_requests r
  where r.sender_id = current_user_id and r.recipient_id = target_id
    and r.status = 'pending';

  if request_id is null then
    insert into public.nutri_friend_requests (sender_id, recipient_id, status)
    values (current_user_id, target_id, 'pending')
    returning id into request_id;
  end if;

  return request_id;
end;
$$;

revoke all on function public.find_nutri_friend_by_pseudonym(text) from public, anon;
revoke all on function public.send_nutri_friend_request(text) from public, anon;
grant execute on function public.find_nutri_friend_by_pseudonym(text) to authenticated;
grant execute on function public.send_nutri_friend_request(text) to authenticated;
