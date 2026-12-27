-- Shared-secret administration. The secret is stored in Supabase Vault under
-- `family_wishes_admin_secret`; it is never a VITE variable or browser setting.
-- Configure it once in SQL Editor: select vault.create_secret('a-long-random-secret', 'family_wishes_admin_secret');

alter table public.draw_sessions add column if not exists prepared_at timestamptz;

-- Fail explicitly rather than silently accepting existing case-insensitive duplicates.
do $$
begin
  if exists (
    select 1 from public.participants
    group by session_id, lower(btrim(display_name)) having count(*) > 1
  ) then
    raise exception 'Des participants existants ont le même prénom (sans tenir compte de la casse). Corrigez-les avant cette migration.';
  end if;
end $$;
create unique index if not exists participants_session_lower_name_key
  on public.participants(session_id, lower(btrim(display_name)));

-- The original Auth-only API is no longer callable or present.
drop policy if exists "admin manages sessions" on public.draw_sessions;
drop policy if exists "admin manages participants" on public.participants;
drop policy if exists "admin reads assignments" on public.assignments;
drop function if exists public.admin_add_participant(text, text);
drop function if exists public.admin_update_participant(uuid, text, text);
drop function if exists public.admin_delete_participant(uuid);
drop function if exists public.is_admin();

create table if not exists public.admin_secret_attempts (
  fingerprint text primary key,
  failed_count integer not null default 0 check (failed_count >= 0),
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.admin_secret_attempts enable row level security;
revoke all on public.admin_secret_attempts from anon, authenticated;

-- A best-effort network fingerprint from the trusted API gateway headers. When a
-- header is unavailable, it still rate-limits the anonymous fallback bucket.
create or replace function public.admin_request_fingerprint()
returns text language sql stable security definer set search_path = public, extensions as $$
  select encode(digest(coalesce(
    nullif((coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'cf-connecting-ip'), ''),
    nullif((coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-forwarded-for'), ''),
    'anonymous-gateway'
  ), 'sha256'), 'hex')
$$;

create or replace function public.require_admin_secret(p_admin_secret text)
returns boolean language plpgsql security definer set search_path = public, vault, extensions as $$
declare
  v_expected text;
  v_fingerprint text := public.admin_request_fingerprint();
  v_attempt public.admin_secret_attempts%rowtype;
begin
  select decrypted_secret into v_expected from vault.decrypted_secrets
  where name = 'family_wishes_admin_secret' limit 1;
  if v_expected is null then
    return false;
  end if;
  select * into v_attempt from public.admin_secret_attempts where fingerprint = v_fingerprint for update;
  if found and v_attempt.blocked_until > now() then
    return false;
  end if;
  if p_admin_secret is distinct from v_expected then
    insert into public.admin_secret_attempts(fingerprint, failed_count, window_started_at, blocked_until, updated_at)
    values (v_fingerprint, 1, now(), null, now())
    on conflict (fingerprint) do update set
      failed_count = case when admin_secret_attempts.window_started_at < now() - interval '15 minutes' then 1 else admin_secret_attempts.failed_count + 1 end,
      window_started_at = case when admin_secret_attempts.window_started_at < now() - interval '15 minutes' then now() else admin_secret_attempts.window_started_at end,
      blocked_until = case when (case when admin_secret_attempts.window_started_at < now() - interval '15 minutes' then 1 else admin_secret_attempts.failed_count + 1 end) >= 5 then now() + interval '15 minutes' else null end,
      updated_at = now();
    return false;
  end if;
  delete from public.admin_secret_attempts where fingerprint = v_fingerprint;
  return true;
end $$;

create or replace function public.admin_dashboard(p_admin_secret text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.require_admin_secret(p_admin_secret) then return jsonb_build_object('authorized', false); end if;
  return (select jsonb_build_object(
    'authorized', true,
    'participant_count', (select count(*) from participants where session_id = s.id),
    'revealed_count', (select count(*) from assignments where session_id = s.id and revealed_at is not null),
    'remaining_count', greatest((select count(*) from participants where session_id = s.id) - (select count(*) from assignments where session_id = s.id and revealed_at is not null), 0),
    'state', s.state,
    'started_at', s.started_at,
    'prepared_at', s.prepared_at,
    'can_show_results', s.state = 'complete'
  ) from draw_sessions s order by created_at limit 1);
end
$$;

create or replace function public.admin_participants(p_admin_secret text, p_query text default null)
returns table(id uuid, display_name text, has_drawn boolean, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.require_admin_secret(p_admin_secret) then return; end if;
  return query select p.id, p.display_name,
    exists(select 1 from assignments a where a.session_id = p.session_id and a.sender_id = p.id and a.revealed_at is not null),
    p.created_at
  from participants p
  where p_query is null or btrim(p_query) = '' or p.display_name ilike '%' || btrim(p_query) || '%'
  order by p.display_name collate "C";
end $$;

create or replace function public.admin_add_participant(p_admin_secret text, p_name text, p_access_code text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_session uuid; v_id uuid; v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.require_admin_secret(p_admin_secret) then return null; end if;
  if char_length(v_name) = 0 then raise exception 'Le prénom est obligatoire' using errcode = '22023'; end if;
  if char_length(v_name) > 80 then raise exception 'Le prénom est trop long' using errcode = '22023'; end if;
  if char_length(coalesce(p_access_code, '')) < 4 then raise exception 'Code privé trop court' using errcode = '22023'; end if;
  select id into v_session from draw_sessions order by created_at limit 1 for update;
  if exists(select 1 from draw_sessions where id = v_session and state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  if exists(select 1 from participants where session_id = v_session and lower(btrim(display_name)) = lower(v_name)) then raise exception 'Ce prénom existe déjà' using errcode = '23505'; end if;
  insert into participants(session_id, display_name, access_code_hash) values(v_session, v_name, crypt(p_access_code, gen_salt('bf'))) returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_update_participant(p_admin_secret text, p_id uuid, p_name text, p_access_code text default null)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.require_admin_secret(p_admin_secret) then return false; end if;
  if char_length(v_name) = 0 or char_length(v_name) > 80 then raise exception 'Prénom invalide' using errcode = '22023'; end if;
  if p_access_code is not null and char_length(p_access_code) < 4 then raise exception 'Code privé trop court' using errcode = '22023'; end if;
  if exists(select 1 from participants p join draw_sessions s on s.id = p.session_id where p.id = p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  if exists(select 1 from participants p where p.id <> p_id and p.session_id = (select session_id from participants where id = p_id) and lower(btrim(p.display_name)) = lower(v_name)) then raise exception 'Ce prénom existe déjà' using errcode = '23505'; end if;
  update participants set display_name = v_name, access_code_hash = case when p_access_code is null then access_code_hash else crypt(p_access_code, gen_salt('bf')) end where id = p_id;
  if not found then raise exception 'Participant introuvable' using errcode = 'P0002'; end if;
  return true;
end $$;

create or replace function public.admin_delete_participant(p_admin_secret text, p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.require_admin_secret(p_admin_secret) then return false; end if;
  if exists(select 1 from participants p join draw_sessions s on s.id = p.session_id where p.id = p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le lancement du tirage' using errcode = 'P0001'; end if;
  delete from participants where id = p_id;
  if not found then raise exception 'Participant introuvable' using errcode = 'P0002'; end if;
  return true;
end $$;

create or replace function public.admin_prepare_draw(p_admin_secret text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_session draw_sessions%rowtype; v_count integer;
begin
  if not public.require_admin_secret(p_admin_secret) then return null; end if;
  select * into v_session from draw_sessions order by created_at limit 1 for update;
  if v_session.state <> 'ready' then raise exception 'Le tirage est déjà lancé' using errcode = 'P0001'; end if;
  select count(*) into v_count from participants where session_id = v_session.id;
  if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
  update draw_sessions set prepared_at = now() where id = v_session.id;
  return jsonb_build_object('participant_count', v_count, 'state', 'ready', 'prepared_at', now());
end $$;

create or replace function public.admin_launch_draw(p_admin_secret text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_session draw_sessions%rowtype; v_count integer;
begin
  if not public.require_admin_secret(p_admin_secret) then return null; end if;
  select * into v_session from draw_sessions order by created_at limit 1 for update;
  if v_session.state <> 'ready' then raise exception 'Le tirage est déjà lancé' using errcode = 'P0001'; end if;
  select count(*) into v_count from participants where session_id = v_session.id;
  if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
  update draw_sessions set state = 'in_progress', started_at = now(), prepared_at = coalesce(prepared_at, now()) where id = v_session.id;
  return jsonb_build_object('participant_count', v_count, 'state', 'in_progress', 'started_at', now());
end $$;

create or replace function public.admin_final_assignments(p_admin_secret text)
returns table(sender_name text, recipient_name text) language plpgsql security definer set search_path = public as $$
begin
  if not public.require_admin_secret(p_admin_secret) then return; end if;
  if not exists(select 1 from draw_sessions where state = 'complete') then
    raise exception 'Les résultats ne sont disponibles qu’une fois tous les tirages effectués' using errcode = '42501';
  end if;
  return query select sender.display_name, recipient.display_name from assignments a join participants sender on sender.id = a.sender_id join participants recipient on recipient.id = a.recipient_id order by sender.display_name collate "C";
end $$;

create or replace function public.admin_reset_draw(p_admin_secret text, p_confirmation text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_session uuid;
begin
  if not public.require_admin_secret(p_admin_secret) then return false; end if;
  if p_confirmation <> 'RÉINITIALISER LE TIRAGE' then raise exception 'Confirmation de réinitialisation incorrecte' using errcode = '22023'; end if;
  select id into v_session from draw_sessions order by created_at limit 1 for update;
  delete from assignments where session_id = v_session;
  update draw_sessions set state = 'ready', started_at = null, completed_at = null, prepared_at = null where id = v_session;
  return true;
end $$;

-- Individual participants cannot draw before the administrator launches the session.
create or replace function public.claim_draw(p_participant_id uuid, p_access_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_session draw_sessions%rowtype; v_participant participants%rowtype; v_sender_ids uuid[]; v_recipient_ids uuid[];
  v_count integer; i integer; j integer; v_tmp uuid; v_recipient text; v_already boolean;
begin
  if char_length(coalesce(p_access_code, '')) < 4 then raise exception 'Code privé invalide' using errcode = '22023'; end if;
  select * into v_participant from participants where id = p_participant_id;
  if not found or crypt(p_access_code, v_participant.access_code_hash) <> v_participant.access_code_hash then raise exception 'Code privé invalide' using errcode = '28000'; end if;
  select * into v_session from draw_sessions where id = v_participant.session_id for update;
  if v_session.state = 'ready' then raise exception 'Le tirage n’a pas encore été lancé' using errcode = 'P0001'; end if;
  if v_session.state = 'complete' then raise exception 'Le tirage est terminé' using errcode = 'P0001'; end if;
  if not exists(select 1 from assignments where session_id = v_session.id) then
    select array_agg(id order by id), count(*) into v_sender_ids, v_count from participants where session_id = v_session.id;
    if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
    v_recipient_ids := v_sender_ids;
    for i in reverse v_count..2 loop j := floor(random() * (i - 1) + 1)::integer; v_tmp := v_recipient_ids[i]; v_recipient_ids[i] := v_recipient_ids[j]; v_recipient_ids[j] := v_tmp; end loop;
    for i in 1..v_count loop insert into assignments(session_id, sender_id, recipient_id) values (v_session.id, v_sender_ids[i], v_recipient_ids[i]); end loop;
  end if;
  select p.display_name, a.revealed_at is not null into v_recipient, v_already from assignments a join participants p on p.id = a.recipient_id where a.session_id = v_session.id and a.sender_id = v_participant.id;
  update assignments set revealed_at = coalesce(revealed_at, now()) where session_id = v_session.id and sender_id = v_participant.id;
  if (select count(*) from assignments where session_id = v_session.id and revealed_at is not null) = (select count(*) from participants where session_id = v_session.id) then update draw_sessions set state = 'complete', completed_at = now() where id = v_session.id; end if;
  return jsonb_build_object('recipient_name', v_recipient, 'already_revealed', v_already);
end $$;

revoke all on function public.require_admin_secret(text), public.admin_request_fingerprint() from public;
revoke all on function public.admin_dashboard(text), public.admin_participants(text, text), public.admin_add_participant(text, text, text), public.admin_update_participant(text, uuid, text, text), public.admin_delete_participant(text, uuid), public.admin_prepare_draw(text), public.admin_launch_draw(text), public.admin_final_assignments(text), public.admin_reset_draw(text, text) from public;
grant execute on function public.admin_dashboard(text), public.admin_participants(text, text), public.admin_add_participant(text, text, text), public.admin_update_participant(text, uuid, text, text), public.admin_delete_participant(text, uuid), public.admin_prepare_draw(text), public.admin_launch_draw(text), public.admin_final_assignments(text), public.admin_reset_draw(text, text) to anon, authenticated;
