begin;

-- 1. Préparer les codes privés et les autorisations
alter table public.participants
  alter column access_code_hash drop not null;

alter table public.participants
  add column enrollment_code_hash text,
  add column code_setup_at timestamptz;

-- Invalidation des anciens codes : chaque participant devra réactiver son accès.
update public.participants
set access_code_hash = null,
    enrollment_code_hash = null,
    code_setup_at = null;

-- 2. Créer les exclusions du tirage
alter table public.participants
  add constraint participants_id_session_unique unique (id, session_id);

create table public.draw_exclusions (
  session_id uuid not null references public.draw_sessions(id) on delete cascade,
  sender_id uuid not null,
  recipient_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (session_id, sender_id, recipient_id),
  constraint draw_exclusions_no_self check (sender_id <> recipient_id),
  constraint draw_exclusions_sender_session_fk
    foreign key (sender_id, session_id)
    references public.participants(id, session_id) on delete cascade,
  constraint draw_exclusions_recipient_session_fk
    foreign key (recipient_id, session_id)
    references public.participants(id, session_id) on delete cascade
);

revoke all on table public.draw_exclusions from public, anon, authenticated, service_role;
alter table public.draw_exclusions enable row level security;

do $$
declare
  v_session uuid;
  v_emma uuid := '833c68f9-7405-4b57-8c08-5af510ffbc10';
  v_graig uuid := '29a3c6eb-563a-43ff-963d-a350d8210ded';
begin
  select id into v_session
  from public.draw_sessions
  where id = '922f8ceb-1074-47bb-8a78-71587825d92b'
    and state = 'ready'
  for update;

  if v_session is null then
    raise exception 'Session de tirage introuvable ou non prête.';
  end if;

  if not exists (
    select 1 from public.participants
    where id = v_emma and session_id = v_session and display_name = 'Emma'
  ) then
    raise exception 'Vérification de la participante Emma impossible.';
  end if;

  if not exists (
    select 1 from public.participants
    where id = v_graig and session_id = v_session and display_name = 'Graig'
  ) then
    raise exception 'Vérification du participant Graig impossible.';
  end if;

  insert into public.draw_exclusions(session_id, sender_id, recipient_id)
  values
    (v_session, v_emma, v_graig),
    (v_session, v_graig, v_emma);
end;
$$;

-- 3. Activation du code privé par autorisation à usage unique
create or replace function public.setup_participant_code(
  p_participant_id uuid,
  p_enrollment_code text,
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
    raise exception 'Le code privé doit contenir entre 4 et 12 chiffres.'
      using errcode = '22023';
  end if;

  if char_length(coalesce(p_enrollment_code, '')) <> 43 then
    raise exception 'Autorisation invalide ou déjà utilisée.'
      using errcode = '28000';
  end if;

  select * into v_participant
  from public.participants
  where id = p_participant_id;

  if not found then
    raise exception 'Autorisation invalide ou déjà utilisée.'
      using errcode = '28000';
  end if;

  select * into v_session
  from public.draw_sessions
  where id = v_participant.session_id
  for update;

  if not found or v_session.state <> 'ready' then
    raise exception 'L’activation n’est plus autorisée.'
      using errcode = 'P0001';
  end if;

  select * into v_participant
  from public.participants
  where id = p_participant_id
  for update;

  if not found
     or v_participant.session_id <> v_session.id
     or v_participant.enrollment_code_hash is null
     or v_participant.access_code_hash is not null
     or v_participant.enrollment_code_hash <>
        encode(extensions.digest(p_enrollment_code, 'sha256'), 'hex') then
    raise exception 'Autorisation invalide ou déjà utilisée.'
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

revoke all on function public.setup_participant_code(uuid, text, text) from public;
grant execute on function public.setup_participant_code(uuid, text, text) to anon, authenticated;

-- 4. Publier le statut d'activation sans exposer les empreintes des codes
drop function public.public_participants();

create function public.public_participants()
returns table(
  id uuid,
  display_name text,
  has_drawn boolean,
  is_activated boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.display_name,
    exists (
      select 1
      from public.assignments a
      where a.session_id = p.session_id
        and a.sender_id = p.id
        and a.revealed_at is not null
    ),
    (p.access_code_hash is not null)
  from public.participants p
  join public.draw_sessions s on s.id = p.session_id
  order by p.display_name collate "C";
$$;

revoke all on function public.public_participants() from public;
grant execute on function public.public_participants() to anon, authenticated;

-- 5. Remplacer la gestion des participants côté administration
drop function public.edge_admin_participants(text);

create function public.edge_admin_participants(p_query text default null)
returns table(
  id uuid,
  display_name text,
  has_drawn boolean,
  created_at timestamptz,
  is_activated boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.display_name,
    exists (
      select 1 from public.assignments a
      where a.session_id = p.session_id
        and a.sender_id = p.id
        and a.revealed_at is not null
    ),
    p.created_at,
    (p.access_code_hash is not null)
  from public.participants p
  where p_query is null
     or p.display_name ilike '%' || p_query || '%'
  order by p.display_name collate "C";
$$;

revoke all on function public.edge_admin_participants(text) from public, anon, authenticated;
grant execute on function public.edge_admin_participants(text) to service_role;

drop function public.edge_admin_add_participant(text, text);

create function public.edge_admin_add_participant(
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

  if p_enrollment_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Autorisation invalide.';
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
  values (
    v_session.id, trim(p_name), null, p_enrollment_code_hash
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.edge_admin_add_participant(text, text) from public, anon, authenticated;
grant execute on function public.edge_admin_add_participant(text, text) to service_role;

create or replace function public.edge_admin_issue_enrollment_code(
  p_id uuid,
  p_enrollment_code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session_id uuid;
begin
  if coalesce(p_enrollment_code_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Autorisation invalide.';
  end if;

  select s.id into v_session_id
  from public.participants p
  join public.draw_sessions s on s.id = p.session_id
  where p.id = p_id
  for update of s;

  if not found then
    raise exception 'Participant introuvable.';
  end if;

  if not exists (
    select 1 from public.draw_sessions
    where id = v_session_id and state = 'ready'
  ) then
    raise exception 'La session est verrouillée.';
  end if;

  update public.participants
  set enrollment_code_hash = p_enrollment_code_hash,
      access_code_hash = null,
      code_setup_at = null
  where id = p_id and session_id = v_session_id;

  return true;
end;
$$;
revoke all on function public.edge_admin_issue_enrollment_code(uuid, text) from public, anon, authenticated;
grant execute on function public.edge_admin_issue_enrollment_code(uuid, text) to service_role;

drop function public.edge_admin_update_participant(uuid, text, text);

create function public.edge_admin_update_participant(
  p_id uuid,
  p_name text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session_id uuid;
  v_locked_id uuid;
begin
  if char_length(trim(coalesce(p_name, ''))) < 1
     or char_length(p_name) > 80 then
    raise exception 'Prénom invalide.';
  end if;

  select session_id into v_session_id
  from public.participants
  where id = p_id;

  if not found or v_session_id is null then
    raise exception 'Participant introuvable.';
  end if;

  select id into v_locked_id
  from public.draw_sessions
  where id = v_session_id and state = 'ready'
  for update;

  if not found then
    raise exception 'La liste des participants est verrouillée.';
  end if;

  if exists (
    select 1 from public.participants
    where session_id = v_session_id
      and id <> p_id
      and lower(display_name) = lower(trim(p_name))
  ) then
    raise exception 'Ce prénom existe déjà.';
  end if;

  update public.participants
  set display_name = trim(p_name)
  where id = p_id and session_id = v_session_id;

  return true;
end;
$$;
revoke all on function public.edge_admin_update_participant(uuid, text) from public, anon, authenticated;
grant execute on function public.edge_admin_update_participant(uuid, text) to service_role;

-- Renforcer la vérification des activations dans les fonctions admin
create or replace function public.edge_admin_prepare_draw()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.draw_sessions%rowtype;
  v_count integer;
  v_activated integer;
begin
  select * into v_session
  from public.draw_sessions
  order by created_at
  limit 1
  for update;

  if not found or v_session.state <> 'ready' then
    raise exception 'Le tirage est déjà lancé' using errcode = 'P0001';
  end if;

  select count(*), count(*) filter (where access_code_hash is not null)
  into v_count, v_activated
  from public.participants
  where session_id = v_session.id;

  if v_count < 2 then
    raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001';
  end if;

  if v_activated <> v_count then
    raise exception 'Tous les participants doivent activer leur code privé.' using errcode = 'P0001';
  end if;

  update public.draw_sessions
  set prepared_at = now()
  where id = v_session.id;

  return jsonb_build_object(
    'participant_count', v_count,
    'state', 'ready',
    'prepared_at', now()
  );
end;
$$;

create or replace function public.edge_admin_launch_draw()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.draw_sessions%rowtype;
  v_count integer;
  v_activated integer;
begin
  select * into v_session
  from public.draw_sessions
  order by created_at
  limit 1
  for update;

  if not found or v_session.state <> 'ready' then
    raise exception 'Le tirage est déjà lancé' using errcode = 'P0001';
  end if;

  select count(*), count(*) filter (where access_code_hash is not null)
  into v_count, v_activated
  from public.participants
  where session_id = v_session.id;

  if v_count < 2 then
    raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001';
  end if;

  if v_activated <> v_count then
    raise exception 'Tous les participants doivent activer leur code privé.' using errcode = 'P0001';
  end if;

  update public.draw_sessions
  set state = 'in_progress',
      started_at = now(),
      prepared_at = coalesce(prepared_at, now())
  where id = v_session.id;

  return jsonb_build_object(
    'participant_count', v_count,
    'state', 'in_progress',
    'started_at', now()
  );
end;
$$;

revoke all on function public.edge_admin_prepare_draw() from public, anon, authenticated;
grant execute on function public.edge_admin_prepare_draw() to service_role;

revoke all on function public.edge_admin_launch_draw() from public, anon, authenticated;
grant execute on function public.edge_admin_launch_draw() to service_role;

-- 6. Empêcher toute préparation ou tout lancement avec des accès non activés
create or replace function public.enforce_all_participants_activated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
    (new.prepared_at is distinct from old.prepared_at and new.prepared_at is not null)
    or (old.state = 'ready' and new.state = 'in_progress')
  ) and exists (
    select 1
    from public.participants p
    where p.session_id = new.id
      and p.access_code_hash is null
  ) then
    raise exception 'Tous les participants doivent activer leur code privé avant la préparation du tirage.';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_all_participants_activated_trigger
on public.draw_sessions;

create trigger enforce_all_participants_activated_trigger
before update of state, prepared_at on public.draw_sessions
for each row
execute function public.enforce_all_participants_activated();

-- 7. Tirage aléatoire respectant les exclusions et l'absence d'auto-attribution
create or replace function public.claim_draw(
  p_participant_id uuid,
  p_access_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_session public.draw_sessions%rowtype;
  v_participant public.participants%rowtype;
  v_sender_ids uuid[];
  v_recipient_ids uuid[];
  v_count integer;
  v_attempt integer;
  i integer;
  v_valid boolean;
  v_recipient text;
  v_already boolean;
begin
  if coalesce(p_access_code, '') !~ '^[0-9]{4,12}$' then
    raise exception 'Code privé invalide' using errcode = '22023';
  end if;

  select * into v_participant
  from public.participants
  where id = p_participant_id;

  if not found then
    raise exception 'Code privé invalide' using errcode = '28000';
  end if;

  select * into v_session
  from public.draw_sessions
  where id = v_participant.session_id
  for update;

  if not found then
    raise exception 'Session introuvable' using errcode = 'P0001';
  end if;

  -- Recharger le participant après le verrouillage de la session.
  select * into v_participant
  from public.participants
  where id = p_participant_id
    and session_id = v_session.id
  for update;

  if not found
     or v_participant.access_code_hash is null
     or extensions.crypt(p_access_code, v_participant.access_code_hash)
        <> v_participant.access_code_hash then
    raise exception 'Code privé invalide' using errcode = '28000';
  end if;

  if v_session.state = 'ready' then
    raise exception 'Le tirage n’a pas encore été lancé' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.assignments
    where session_id = v_session.id
  ) then
    if v_session.state = 'complete' then
      raise exception 'Tirage terminé mais associations introuvables' using errcode = 'P0001';
    end if;

    select array_agg(id order by id), count(*)
    into v_sender_ids, v_count
    from public.participants
    where session_id = v_session.id;

    if v_count < 2 then
      raise exception 'Au moins deux participants sont nécessaires' using errcode = 'P0001';
    end if;

    v_valid := false;

    for v_attempt in 1..10000 loop
      select array_agg(id order by random())
      into v_recipient_ids
      from public.participants
      where session_id = v_session.id;

      v_valid := true;

      for i in 1..v_count loop
        if v_sender_ids[i] = v_recipient_ids[i]
           or exists (
             select 1
             from public.draw_exclusions e
             where e.session_id = v_session.id
               and e.sender_id = v_sender_ids[i]
               and e.recipient_id = v_recipient_ids[i]
           ) then
          v_valid := false;
          exit;
        end if;
      end loop;

      if v_valid then
        exit;
      end if;
    end loop;

    if not v_valid then
      raise exception 'Impossible de produire un tirage respectant les exclusions.';
    end if;

    for i in 1..v_count loop
      insert into public.assignments(session_id, sender_id, recipient_id)
      values (v_session.id, v_sender_ids[i], v_recipient_ids[i]);
    end loop;
  end if;

  select p.display_name, a.revealed_at is not null
  into v_recipient, v_already
  from public.assignments a
  join public.participants p on p.id = a.recipient_id
  where a.session_id = v_session.id
    and a.sender_id = v_participant.id;

  if not found then
    raise exception 'Votre attribution est introuvable' using errcode = 'P0001';
  end if;

  update public.assignments
  set revealed_at = coalesce(revealed_at, now())
  where session_id = v_session.id
    and sender_id = v_participant.id;

  if (
    select count(*) from public.assignments
    where session_id = v_session.id and revealed_at is not null
  ) = (
    select count(*) from public.participants
    where session_id = v_session.id
  ) then
    update public.draw_sessions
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

commit;





