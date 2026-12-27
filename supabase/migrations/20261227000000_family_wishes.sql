-- Family Wishes 2027: apply with `supabase db push` or Supabase SQL Editor.
-- All write paths are SECURITY DEFINER functions. The browser never receives a service-role key.
create extension if not exists pgcrypto;

create type public.draw_state as enum ('ready', 'in_progress', 'complete');

create table public.draw_sessions (
  id uuid primary key default gen_random_uuid(),
  label text not null default 'Vœux 2027',
  state public.draw_state not null default 'ready',
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint completed_after_started check (completed_at is null or started_at is not null)
);

-- Exactly one active session is intentionally seeded below.
create table public.participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.draw_sessions(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  access_code_hash text not null,
  created_at timestamptz not null default now(),
  unique (session_id, display_name)
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.draw_sessions(id) on delete cascade,
  sender_id uuid not null references public.participants(id) on delete restrict,
  recipient_id uuid not null references public.participants(id) on delete restrict,
  revealed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, sender_id),
  unique (session_id, recipient_id),
  check (sender_id <> recipient_id)
);

create index assignments_session_revealed_idx on public.assignments(session_id, revealed_at);
insert into public.draw_sessions (label) values ('Vœux 2027');

-- Custom claim is set only by a service-role administrative process.
create or replace function public.is_admin() returns boolean language sql stable as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'family_wishes_admin')::boolean, false)
$$;

-- Do not grant table access to anonymous users. Public functions return deliberately narrow JSON.
alter table public.draw_sessions enable row level security;
alter table public.participants enable row level security;
alter table public.assignments enable row level security;
revoke all on public.draw_sessions, public.participants, public.assignments from anon, authenticated;

create policy "admin manages sessions" on public.draw_sessions for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin manages participants" on public.participants for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin reads assignments" on public.assignments for select to authenticated using (public.is_admin());

create or replace function public.public_draw_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'participant_count', (select count(*) from participants p where p.session_id = s.id),
    'revealed_count', (select count(*) from assignments a where a.session_id = s.id and a.revealed_at is not null),
    'is_complete', s.state = 'complete',
    'has_started', s.state <> 'ready'
  ) from draw_sessions s order by s.created_at limit 1
$$;

create or replace function public.public_participants()
returns table(id uuid, display_name text, has_drawn boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, exists(select 1 from assignments a where a.session_id = p.session_id and a.sender_id = p.id and a.revealed_at is not null)
  from participants p join draw_sessions s on s.id = p.session_id order by p.display_name collate "C"
$$;

-- Atomic draw: locks the session, constructs a Sattolo derangement of all participants,
-- inserts the full bijection, and then reveals only the authenticated-by-code sender's row.
create or replace function public.claim_draw(p_participant_id uuid, p_access_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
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
  if char_length(coalesce(p_access_code, '')) < 4 then raise exception 'Code privé invalide' using errcode = '22023'; end if;
  select * into v_participant from participants where id = p_participant_id;
  if not found or crypt(p_access_code, v_participant.access_code_hash) <> v_participant.access_code_hash then
    raise exception 'Code privé invalide' using errcode = '28000';
  end if;
  select * into v_session from draw_sessions where id = v_participant.session_id for update;
  if v_session.state = 'complete' then raise exception 'Le tirage est terminé' using errcode = 'P0001'; end if;
  if not exists(select 1 from assignments where session_id = v_session.id) then
    select array_agg(id order by id), count(*) into v_sender_ids, v_count from participants where session_id = v_session.id;
    if v_count < 2 then raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001'; end if;
    v_recipient_ids := v_sender_ids;
    -- Sattolo: j is strictly less than i, so every element moves.
    for i in reverse v_count..2 loop
      j := floor(random() * (i - 1) + 1)::integer;
      v_tmp := v_recipient_ids[i]; v_recipient_ids[i] := v_recipient_ids[j]; v_recipient_ids[j] := v_tmp;
    end loop;
    for i in 1..v_count loop
      insert into assignments(session_id, sender_id, recipient_id) values (v_session.id, v_sender_ids[i], v_recipient_ids[i]);
    end loop;
    update draw_sessions set state = 'in_progress', started_at = now() where id = v_session.id;
  end if;
  select p.display_name, a.revealed_at is not null into v_recipient, v_already from assignments a join participants p on p.id = a.recipient_id where a.session_id = v_session.id and a.sender_id = v_participant.id;
  update assignments set revealed_at = coalesce(revealed_at, now()) where session_id = v_session.id and sender_id = v_participant.id;
  if (select count(*) from assignments where session_id = v_session.id and revealed_at is not null) = (select count(*) from participants where session_id = v_session.id) then
    update draw_sessions set state = 'complete', completed_at = now() where id = v_session.id;
  end if;
  return jsonb_build_object('recipient_name', v_recipient, 'already_revealed', v_already);
end $$;

create or replace function public.public_final_assignments()
returns table(sender_name text, recipient_name text) language plpgsql stable security definer set search_path = public as $$
begin
  if not exists(select 1 from draw_sessions where state = 'complete') then return; end if;
  return query select sender.display_name, recipient.display_name from assignments a join participants sender on sender.id = a.sender_id join participants recipient on recipient.id = a.recipient_id order by sender.display_name collate "C";
end $$;

-- Administrative mutation functions; no client may write base tables directly.
create or replace function public.admin_add_participant(p_name text, p_access_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_session uuid; v_id uuid;
begin
  if not public.is_admin() then raise exception 'Non autorisé' using errcode = '42501'; end if;
  select id into v_session from draw_sessions order by created_at limit 1 for update;
  if exists(select 1 from draw_sessions where id = v_session and state <> 'ready') then raise exception 'Liste verrouillée dès le début du tirage' using errcode = 'P0001'; end if;
  if char_length(coalesce(p_access_code, '')) < 4 then raise exception 'Code privé trop court' using errcode = '22023'; end if;
  insert into participants(session_id, display_name, access_code_hash) values(v_session, trim(p_name), crypt(p_access_code, gen_salt('bf'))) returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_update_participant(p_id uuid, p_name text, p_access_code text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Non autorisé' using errcode = '42501'; end if;
  if exists(select 1 from participants p join draw_sessions s on s.id=p.session_id where p.id=p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le début du tirage' using errcode = 'P0001'; end if;
  update participants set display_name=trim(p_name), access_code_hash=case when p_access_code is null then access_code_hash else crypt(p_access_code, gen_salt('bf')) end where id=p_id;
end $$;

create or replace function public.admin_delete_participant(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Non autorisé' using errcode = '42501'; end if;
  if exists(select 1 from participants p join draw_sessions s on s.id=p.session_id where p.id=p_id and s.state <> 'ready') then raise exception 'Liste verrouillée dès le début du tirage' using errcode = 'P0001'; end if;
  delete from participants where id=p_id;
end $$;

revoke all on function public.public_draw_status(), public.public_participants(), public.claim_draw(uuid, text), public.public_final_assignments(), public.admin_add_participant(text, text), public.admin_update_participant(uuid, text, text), public.admin_delete_participant(uuid) from public;
grant execute on function public.public_draw_status(), public.public_participants(), public.claim_draw(uuid, text), public.public_final_assignments() to anon, authenticated;
grant execute on function public.admin_add_participant(text, text), public.admin_update_participant(uuid, text, text), public.admin_delete_participant(uuid) to authenticated;
