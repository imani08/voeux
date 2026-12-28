begin;

-- Permet de recréer un code même après le lancement du tirage.
-- Verrouillage dans le même ordre que la réinitialisation admin.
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
  v_session_id uuid;
  v_participant public.participants%rowtype;
begin
  if coalesce(p_new_access_code, '') !~ '^[0-9]{4,12}$' then
    raise exception 'Le code doit contenir entre 4 et 12 chiffres.'
      using errcode = '22023';
  end if;

  select session_id into v_session_id
  from public.participants
  where id = p_participant_id;

  if not found then
    raise exception 'Participant introuvable.'
      using errcode = '28000';
  end if;

  perform 1
  from public.draw_sessions
  where id = v_session_id
  for update;

  if not found then
    raise exception 'Session introuvable.'
      using errcode = 'P0002';
  end if;

  select * into v_participant
  from public.participants
  where id = p_participant_id
  for update;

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

-- Réinitialisation réservée à l'administration.
-- Les attributions du tirage ne sont jamais modifiées.
create or replace function public.edge_admin_reset_participant_code(
  p_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session_id uuid;
begin
  select session_id into v_session_id
  from public.participants
  where id = p_id;

  if not found then
    raise exception 'Participant introuvable.'
      using errcode = 'P0002';
  end if;

  perform 1
  from public.draw_sessions
  where id = v_session_id
  for update;

  if not found then
    raise exception 'Session introuvable.'
      using errcode = 'P0002';
  end if;

  update public.participants
  set access_code_hash = null,
      enrollment_code_hash = null,
      code_setup_at = null
  where id = p_id
    and session_id = v_session_id;

  if not found then
    raise exception 'Participant introuvable.'
      using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.setup_participant_code(uuid, text)
from public;

grant execute on function public.setup_participant_code(uuid, text)
to anon, authenticated;

revoke all on function public.edge_admin_reset_participant_code(uuid)
from public, anon, authenticated;

grant execute on function public.edge_admin_reset_participant_code(uuid)
to service_role;

commit;
