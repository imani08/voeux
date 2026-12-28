begin;

drop function if exists public.setup_participant_code(uuid, text, text);

create or replace function public.setup_participant_code(
  p_participant_id uuid,
  p_new_access_code text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_participant public.participants%rowtype;
  v_session public.draw_sessions%rowtype;
begin
  if coalesce(p_new_access_code, '') !~ '^[0-9]{4,12}$' then
    raise exception 'Le code doit contenir entre 4 et 12 chiffres.'
      using errcode = '22023';
  end if;

  select * into v_participant
  from public.participants
  where id = p_participant_id
  for update;

  if not found then
    raise exception 'Participant introuvable.'
      using errcode = '28000';
  end if;

  select * into v_session
  from public.draw_sessions
  where id = v_participant.session_id
  for update;

  if v_session.state <> 'ready' then
    raise exception 'La création du code est fermée.'
      using errcode = 'P0001';
  end if;

  if v_participant.access_code_hash is not null then
    raise exception 'Un code privé existe déjà. Saisis ton code habituel.'
      using errcode = '28000';
  end if;

  update public.participants
  set access_code_hash = extensions.crypt(
        p_new_access_code,
        extensions.gen_salt('bf')
      ),
      enrollment_code_hash = null,
      code_setup_at = now()
  where id = p_participant_id;

  return true;
end;
$$;

revoke all on function public.setup_participant_code(uuid, text)
from public;

grant execute on function public.setup_participant_code(uuid, text)
to anon, authenticated;

drop function if exists public.edge_admin_issue_enrollment_code(uuid, text);


create or replace function public.edge_admin_add_participant(
  p_name text,
  p_enrollment_code_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.draw_sessions%rowtype;
  v_id uuid;
begin
  if char_length(trim(coalesce(p_name, ''))) < 1
     or char_length(p_name) > 80 then
    raise exception 'Prénom invalide.';
  end if;

  if p_enrollment_code_hash is not null then
    raise exception 'Les codes d’autorisation ne sont plus utilisés.';
  end if;

  select * into v_session
  from public.draw_sessions
  where state = 'ready'
  limit 1
  for update;

  if not found then
    raise exception 'Aucune session en préparation.';
  end if;

  if exists (
    select 1 from public.participants
    where session_id = v_session.id
      and lower(display_name) = lower(trim(p_name))
  ) then
    raise exception 'Ce prénom existe déjà.';
  end if;

  insert into public.participants(
    session_id, display_name, access_code_hash, enrollment_code_hash
  )
  values (v_session.id, trim(p_name), null, null)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.edge_admin_add_participant(text, text)
from public, anon, authenticated;

grant execute on function public.edge_admin_add_participant(text, text)
to service_role;


commit;

