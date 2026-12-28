begin;

create or replace function public.claim_draw(p_participant_id uuid, p_access_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_session draw_sessions%rowtype;
  v_participant participants%rowtype;
  v_sender_ids uuid[];
  v_recipient_ids uuid[];
  v_count integer;
  i integer;
  j integer;
  v_tmp uuid;
  v_recipient text;
  v_already boolean;
begin
  if char_length(coalesce(p_access_code, '')) < 4 then
    raise exception 'Code privé invalide' using errcode = '22023';
  end if;

  select * into v_participant
  from participants
  where id = p_participant_id;

  if not found
     or crypt(p_access_code, v_participant.access_code_hash) <> v_participant.access_code_hash then
    raise exception 'Code privé invalide' using errcode = '28000';
  end if;

  select * into v_session
  from draw_sessions
  where id = v_participant.session_id
  for update;

  if not found then
    raise exception 'Session introuvable' using errcode = 'P0001';
  end if;

  if v_session.state = 'ready' then
    raise exception 'Le tirage n’a pas encore été lancé' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from assignments
    where session_id = v_session.id
  ) then
    if v_session.state = 'complete' then
      raise exception 'Tirage terminé mais associations introuvables' using errcode = 'P0001';
    end if;

    select array_agg(id order by id), count(*)
    into v_sender_ids, v_count
    from participants
    where session_id = v_session.id;

    if v_count < 2 then
      raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001';
    end if;

    v_recipient_ids := v_sender_ids;

    for i in reverse v_count..2 loop
      j := floor(random() * (i - 1) + 1)::integer;
      v_tmp := v_recipient_ids[i];
      v_recipient_ids[i] := v_recipient_ids[j];
      v_recipient_ids[j] := v_tmp;
    end loop;

    for i in 1..v_count loop
      insert into assignments(session_id, sender_id, recipient_id)
      values (v_session.id, v_sender_ids[i], v_recipient_ids[i]);
    end loop;
  end if;

  select p.display_name, a.revealed_at is not null
  into v_recipient, v_already
  from assignments a
  join participants p on p.id = a.recipient_id
  where a.session_id = v_session.id
    and a.sender_id = v_participant.id;

  if not found then
    raise exception 'Votre attribution est introuvable' using errcode = 'P0001';
  end if;

  update assignments
  set revealed_at = coalesce(revealed_at, now())
  where session_id = v_session.id
    and sender_id = v_participant.id;

  if (
    select count(*) from assignments
    where session_id = v_session.id and revealed_at is not null
  ) = (
    select count(*) from participants
    where session_id = v_session.id
  ) then
    update draw_sessions
    set state = 'complete',
        completed_at = coalesce(completed_at, now())
    where id = v_session.id;
  end if;

  return jsonb_build_object(
    'recipient_name', v_recipient,
    'already_revealed', v_already
  );
end;
$$;

revoke all on function public.claim_draw(uuid, text) from public;
grant execute on function public.claim_draw(uuid, text) to anon, authenticated;

revoke all on function public.public_final_assignments()
from public, anon, authenticated;
drop function if exists public.public_final_assignments();

drop function if exists public.admin_final_assignments(text);

revoke all on function public.edge_admin_final_assignments()
from public, anon, authenticated, service_role;
drop function if exists public.edge_admin_final_assignments();

commit;
