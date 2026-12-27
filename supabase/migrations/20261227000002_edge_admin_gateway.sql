-- Administration is now reachable only through the admin-gateway Edge Function.
-- The function owns the service-role credential; browser clients have no direct
-- execute grant on these procedures and cannot create database sessions.

revoke all on function public.admin_dashboard(text), public.admin_participants(text, text), public.admin_add_participant(text, text, text), public.admin_update_participant(text, uuid, text, text), public.admin_delete_participant(text, uuid), public.admin_prepare_draw(text), public.admin_launch_draw(text), public.admin_final_assignments(text), public.admin_reset_draw(text, text) from anon, authenticated, public;
drop function if exists public.admin_dashboard(text);
drop function if exists public.admin_participants(text, text);
drop function if exists public.admin_add_participant(text, text, text);
drop function if exists public.admin_update_participant(text, uuid, text, text);
drop function if exists public.admin_delete_participant(text, uuid);
drop function if exists public.admin_prepare_draw(text);
drop function if exists public.admin_launch_draw(text);
drop function if exists public.admin_final_assignments(text);
drop function if exists public.admin_reset_draw(text, text);
drop function if exists public.require_admin_secret(text);
drop function if exists public.admin_request_fingerprint();

create table public.admin_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create index admin_sessions_active_idx on public.admin_sessions(token_hash, expires_at) where revoked_at is null;
alter table public.admin_sessions enable row level security;
revoke all on public.admin_sessions from anon, authenticated, public;

create table public.admin_login_attempts (
  fingerprint text primary key,
  failed_count integer not null default 0 check (failed_count >= 0),
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.admin_login_attempts enable row level security;
revoke all on public.admin_login_attempts from anon, authenticated, public;

create or replace function public.edge_admin_dashboard()
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'participant_count', (select count(*) from participants where session_id = s.id),
    'revealed_count', (select count(*) from assignments where session_id = s.id and revealed_at is not null),
    'remaining_count', greatest((select count(*) from participants where session_id = s.id) - (select count(*) from assignments where session_id = s.id and revealed_at is not null), 0),
    'state', s.state,
    'started_at', s.started_at,
    'prepared_at', s.prepared_at,
    'can_show_results', s.state = 'complete'
  ) from draw_sessions s order by created_at limit 1
$$;

create or replace function public.edge_admin_participants(p_query text default null)
returns table(id uuid, display_name text, has_drawn boolean, created_at timestamptz)
language sql security definer set search_path = public as $$
  select p.id, p.display_name,
    exists(select 1 from assignments a where a.session_id = p.session_id and a.sender_id = p.id and a.revealed_at is not null),
    p.created_at
  from participants p
  where p_query is null or btrim(p_query) = '' or p.display_name ilike '%' || btrim(p_query) || '%'
  order by p.display_name collate "C"
$$;

create or replace function public.edge_admin_add_participant(p_name text, p_access_code text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_session uuid; v_id uuid; v_name text := btrim(coalesce(p_name, ''));
begin
  if char_length(v_name) = 0 then raise exception 'Le prénom est obligatoire' using errcode = '22023'; end if;
  if char_length(v_name) > 80 then raise exception 'Le prénom est trop long' using errcode = '22023'; end if;
  if char_length(coalesce(p_access_code, '')) < 4 then raise exception 'Code privé trop court' using errcode = '22023'; end if;
  select id into v_session from draw_sessions order by created_at limit 1 for update;
  if exists(select 1 from draw_sessions where id = v_session and state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  if exists(select 1 from participants where session_id = v_session and lower(btrim(display_name)) = lower(v_name)) then raise exception 'Ce prénom existe déjà' using errcode = '23505'; end if;
  insert into participants(session_id, display_name, access_code_hash) values(v_session, v_name, crypt(p_access_code, gen_salt('bf'))) returning id into v_id;
  return v_id;
end $$;

create or replace function public.edge_admin_update_participant(p_id uuid, p_name text, p_access_code text default null)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
  if char_length(v_name) = 0 or char_length(v_name) > 80 then raise exception 'Prénom invalide' using errcode = '22023'; end if;
  if p_access_code is not null and char_length(p_access_code) < 4 then raise exception 'Code privé trop court' using errcode = '22023'; end if;
  if exists(select 1 from participants p join draw_sessions s on s.id = p.session_id where p.id = p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  if exists(select 1 from participants p where p.id <> p_id and p.session_id = (select session_id from participants where id = p_id) and lower(btrim(p.display_name)) = lower(v_name)) then raise exception 'Ce prénom existe déjà' using errcode = '23505'; end if;
  update participants set display_name = v_name, access_code_hash = case when p_access_code is null then access_code_hash else crypt(p_access_code, gen_salt('bf')) end where id = p_id;
  if not found then raise exception 'Participant introuvable' using errcode = 'P0002'; end if;
  return true;
end $$;

create or replace function public.edge_admin_delete_participant(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from participants p join draw_sessions s on s.id = p.session_id where p.id = p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  delete from participants where id = p_id;
  if not found then raise exception 'Participant introuvable' using errcode = 'P0002'; end if;
  return true;
end $$;

create or replace function public.edge_admin_prepare_draw()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_session draw_sessions%rowtype; v_count integer;
begin
  select * into v_session from draw_sessions order by created_at limit 1 for update;
  if v_session.state <> 'ready' then raise exception 'Le tirage est déjà lancé' using errcode = 'P0001'; end if;
  select count(*) into v_count from participants where session_id = v_session.id;
  if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
  update draw_sessions set prepared_at = now() where id = v_session.id;
  return jsonb_build_object('participant_count', v_count, 'state', 'ready', 'prepared_at', now());
end $$;

create or replace function public.edge_admin_launch_draw()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_session draw_sessions%rowtype; v_count integer;
begin
  select * into v_session from draw_sessions order by created_at limit 1 for update;
  if v_session.state <> 'ready' then raise exception 'Le tirage est déjà lancé' using errcode = 'P0001'; end if;
  select count(*) into v_count from participants where session_id = v_session.id;
  if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
  update draw_sessions set state = 'in_progress', started_at = now(), prepared_at = coalesce(prepared_at, now()) where id = v_session.id;
  return jsonb_build_object('participant_count', v_count, 'state', 'in_progress', 'started_at', now());
end $$;

create or replace function public.edge_admin_final_assignments()
returns table(sender_name text, recipient_name text) language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from draw_sessions where state = 'complete') then raise exception 'Les résultats ne sont disponibles qu’une fois tous les tirages effectués' using errcode = '42501'; end if;
  return query select sender.display_name, recipient.display_name from assignments a join participants sender on sender.id = a.sender_id join participants recipient on recipient.id = a.recipient_id order by sender.display_name collate "C";
end $$;

create or replace function public.edge_admin_reset_draw(p_confirmation text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_session uuid;
begin
  if p_confirmation <> 'RÉINITIALISER LE TIRAGE' then raise exception 'Confirmation de réinitialisation incorrecte' using errcode = '22023'; end if;
  select id into v_session from draw_sessions order by created_at limit 1 for update;
  delete from assignments where session_id = v_session;
  update draw_sessions set state = 'ready', started_at = null, completed_at = null, prepared_at = null where id = v_session;
  return true;
end $$;

revoke all on function public.edge_admin_dashboard(), public.edge_admin_participants(text), public.edge_admin_add_participant(text, text), public.edge_admin_update_participant(uuid, text, text), public.edge_admin_delete_participant(uuid), public.edge_admin_prepare_draw(), public.edge_admin_launch_draw(), public.edge_admin_final_assignments(), public.edge_admin_reset_draw(text) from public, anon, authenticated;
grant execute on function public.edge_admin_dashboard(), public.edge_admin_participants(text), public.edge_admin_add_participant(text, text), public.edge_admin_update_participant(uuid, text, text), public.edge_admin_delete_participant(uuid), public.edge_admin_prepare_draw(), public.edge_admin_launch_draw(), public.edge_admin_final_assignments(), public.edge_admin_reset_draw(text) to service_role;
