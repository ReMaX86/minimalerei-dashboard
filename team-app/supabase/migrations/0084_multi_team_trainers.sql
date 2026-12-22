-- Mehrfach-Team-Trainer: eine E-Mail/ein Login, mehrere Mannschaften.
-- Hintergrund: beim Anlegen einer zweiten Mannschaft (z. B. U14-1) wollte der
-- Vereins-Admin sich selbst als Co-Trainer eintragen, scheiterte aber an der
-- 1-Login-1-Mannschaft-Regel (E-Mail bereits vergeben). Viele Vereine haben
-- Personen, die Trainer/Co-Trainer in mehreren Mannschaften sind — die
-- sollen dieselbe E-Mail überall nutzen können.
--
-- Lösung: trainers.team_id bleibt die "Heimat-Mannschaft" (Default für
-- Inserts, siehe current_team_id()). Zusätzlich kann ein Trainer über die
-- neue Tabelle trainer_team_memberships weitere Mannschaften zugeteilt
-- bekommen (ohne zweiten Login). Club-Admins hatten über can_access_team()
-- ohnehin schon Zugriff auf alle Mannschaften ihres Vereins — das bleibt so.
--
-- Das Frontend verwaltet dazu einen expliziten "aktive Mannschaft"-Zustand
-- (AuthContext: myTeams/activeTeamId) und filtert/setzt team_id auf jeder
-- Admin-Seite explizit, statt sich nur auf implizites RLS-Scoping zu
-- verlassen (das bei >1 zugänglicher Mannschaft sonst Zeilen aller
-- Mannschaften ungefiltert mischen würde).
--
-- Nebenbefund beim Testen: viele team-/club-bezogene Spalten aus Migration
-- 0081 hatten keinen DEFAULT, während die Admin-Oberflächen Zeilen per
-- einfachem .insert(payload) ohne team_id anlegen — das schlug schon vor
-- dieser Umstellung fehl, sobald es mehr als eine Mannschaft gibt (RLS
-- WITH CHECK auf eine NULL-Spalte ist nie wahr). Das wird hier mit
-- behoben, ebenso wie trikot_sets/standings_sync_status für neue
-- Mannschaften jetzt automatisch mit angelegt werden (vorher unmöglich,
-- da keine INSERT-Policy für Endnutzer auf diesen Tabellen existiert).

-- 1) DEFAULTs für team_id/club_id, damit ein einfaches insert(payload) ohne
--    explizite team_id/club_id (Fallback: eigene Heimat-Mannschaft/-Verein)
--    nicht mehr an RLS scheitert.
do $$
declare
  t text;
  team_scoped_tables text[] := array[
    'announcement_reads','announcements','carpool_claims','carpool_offer_cancellations',
    'carpool_offers','carpool_seekers','game_court_state','game_lineup_log',
    'game_player_numbers','game_squad','game_stat_events','game_stat_sessions','games',
    'league_standings','player_absences','players','squad_reminder_log',
    'training_overrides','training_reminder_log','training_rsvps','trainings',
    'trikot_wash_adjustment_log','viewers','feature_flags','standings_sync_status','trikot_sets'
  ];
  club_scoped_tables text[] := array[
    'officiating_assignment_log','officiating_games','officiating_reminder_log',
    'officiating_tasks','officiating_teams'
  ];
begin
  foreach t in array team_scoped_tables loop
    execute format('alter table public.%I alter column team_id set default public.current_team_id()', t);
  end loop;
  foreach t in array club_scoped_tables loop
    execute format('alter table public.%I alter column club_id set default public.current_club_id()', t);
  end loop;
end;
$$;

-- reminder_offsets ist ein Sonderfall: genau eine von team_id/club_id ist
-- je nach area gesetzt (CHECK-Constraint), ein einzelner Spalten-DEFAULT
-- passt hier nicht. Stattdessen ein Trigger, der nur die jeweils fehlende
-- Spalte füllt (Frontend kann team_id für 'training'/'squad' weiterhin
-- explizit auf die aktive Mannschaft setzen; für 'officiating' bleibt es
-- beim Verein über current_club_id()).
create or replace function public._reminder_offsets_fill_scope()
returns trigger
language plpgsql security definer set search_path to 'public'
as $$
begin
  if new.area in ('training','squad') then
    if new.team_id is null then new.team_id := public.current_team_id(); end if;
  else
    if new.club_id is null then new.club_id := public.current_club_id(); end if;
  end if;
  return new;
end;
$$;

create trigger reminder_offsets_fill_scope
before insert on public.reminder_offsets
for each row execute function public._reminder_offsets_fill_scope();

-- 2) Mitgliedschaftstabelle: zusätzliche Mannschaften für einen Trainer,
--    ohne zweiten Login. Schreibzugriff nur über die SECURITY DEFINER-RPC
--    unten, daher keine eigenen INSERT/UPDATE/DELETE-Policies nötig.
create table public.trainer_team_memberships (
  trainer_id uuid not null references public.trainers (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trainer_id, team_id)
);

alter table public.trainer_team_memberships enable row level security;

create policy "trainer_team_memberships select own" on public.trainer_team_memberships
  for select using (trainer_id = auth.uid());

-- 3) can_access_team(): zusätzlich zur Heimat-Mannschaft und zum
--    Club-Admin-Zugriff jetzt auch über eine Mitgliedschaft gültig.
create or replace function public.can_access_team(p_team_id uuid)
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select p_team_id is not null and (
    p_team_id = public.current_team_id()
    or (public.is_club_admin() and exists (
      select 1 from public.teams t where t.id = p_team_id and t.club_id = public.current_club_id()
    ))
    or exists (
      select 1 from public.trainer_team_memberships m
      where m.trainer_id = auth.uid() and m.team_id = p_team_id
    )
  );
$$;

-- 4) list_my_teams(): alle Mannschaften, auf die der aktuelle Trainer
--    zugreifen darf (eigene, als Club-Admin alle im Verein, oder über
--    Mitgliedschaft) — Grundlage für den Mannschafts-Umschalter im
--    Frontend (AuthContext.myTeams/activeTeamId).
create or replace function public.list_my_teams()
returns table(team_id uuid, team_name text, is_primary boolean)
language sql stable security definer set search_path to 'public'
as $$
  select t.id, t.name, (t.id = public.current_team_id())
  from public.teams t
  where public.is_club_admin() and t.club_id = public.current_club_id()
  union
  select t.id, t.name, (t.id = public.current_team_id())
  from public.teams t
  where t.id = public.current_team_id()
  union
  select t.id, t.name, false
  from public.trainer_team_memberships m
  join public.teams t on t.id = m.team_id
  where m.trainer_id = auth.uid();
$$;

-- 5) club_admin_attach_trainer_to_team(): Club-Admin verknüpft einen
--    bereits existierenden Trainer-Login (per E-Mail, eigener Verein) mit
--    einer weiteren Mannschaft, statt einen zweiten Login anzulegen.
--    Frontend (ClubAdmin.tsx) ruft dies zuerst auf; nur bei
--    'trainer_not_found' wird wie bisher ein neuer Login angelegt.
create or replace function public.club_admin_attach_trainer_to_team(p_email text, p_team_id uuid)
returns table(trainer_name text)
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_trainer_id uuid;
  v_trainer_name text;
begin
  if not public.is_club_admin() then
    raise exception 'not_authorized';
  end if;
  if not exists (select 1 from public.teams t where t.id = p_team_id and t.club_id = public.current_club_id()) then
    raise exception 'not_authorized';
  end if;

  select id, name into v_trainer_id, v_trainer_name
  from public.trainers
  where email = p_email and club_id = public.current_club_id();

  if v_trainer_id is null then
    raise exception 'trainer_not_found';
  end if;

  insert into public.trainer_team_memberships (trainer_id, team_id)
  values (v_trainer_id, p_team_id)
  on conflict do nothing;

  trainer_name := v_trainer_name;
  return next;
end;
$$;

-- 6) reset_trikots()/transfer_trikot_set(): hatten die betroffene
--    Mannschaft bisher fest über current_team_id() ermittelt — für einen
--    Mehrfach-Team-Trainer, der gerade in einer anderen als seiner
--    Heimat-Mannschaft arbeitet, wäre das die falsche Mannschaft gewesen.
--    Jetzt mit optionalem p_team_id-Parameter (Default: weiterhin die
--    eigene Heimat-Mannschaft, also keine Verhaltensänderung für den
--    Normalfall mit nur einer Mannschaft).
create or replace function public.reset_trikots(p_team_id uuid default null)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not (public.is_trainer() and public.can_access_team(v_team_id)) then
    raise exception 'not_authorized';
  end if;

  perform public._reset_trikots_wash_log(v_team_id);
  perform public._reset_trikots_transfer_log(v_team_id);
  perform public._reset_trikots_ask_resolutions(v_team_id);
  perform public._reset_trikots_wash_adjustment_log(v_team_id);
  update public.trikot_sets set current_holder_id = null, since = null where team_id = v_team_id;
end;
$$;

create or replace function public.transfer_trikot_set(p_set_id text, p_to_player_id uuid, p_team_id uuid default null)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_from_player_id uuid;
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;

  select current_holder_id into v_from_player_id
  from public.trikot_sets
  where team_id = v_team_id and id = p_set_id;

  if not found then
    raise exception 'set_not_found';
  end if;

  if not (
    public.is_trainer()
    or (v_from_player_id is not null and public.current_player_id() = v_from_player_id)
    or public.is_captain_or_co_captain()
    or (v_from_player_id is null and public.current_player_id() is not null)
  ) then
    raise exception 'not_authorized';
  end if;

  insert into public.trikot_transfer_log (team_id, set_id, from_player_id, to_player_id)
  values (v_team_id, p_set_id, v_from_player_id, p_to_player_id);

  update public.trikot_sets
  set current_holder_id = p_to_player_id, since = current_date
  where team_id = v_team_id and id = p_set_id;
end;
$$;

-- 7) create_team(): legt jetzt auch die zwei Trikotsätze (weiß/schwarz)
--    und eine Liga-Sync-Zeile für die neue Mannschaft an. Beides war bisher
--    nur per Erst-Migration für Herren vorhanden; ohne diese Zeilen liefen
--    Trikots-Verwaltung und "Liga-ID speichern" für jede neu angelegte
--    Mannschaft ins Leere (keine INSERT-Policy für Endnutzer auf diesen
--    Tabellen).
create or replace function public.create_team(p_name text)
returns teams
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_club_id uuid := public.current_club_id();
  v_team public.teams;
begin
  if not (public.is_trainer() and public.is_club_admin() and v_club_id is not null) then
    raise exception 'not_authorized';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'invalid_name';
  end if;

  insert into public.teams (club_id, name)
  values (v_club_id, trim(p_name))
  returning * into v_team;

  insert into public.trikot_sets (team_id, id, label)
  values (v_team.id, 'weiss', 'Weiß · Heim'), (v_team.id, 'schwarz', 'Schwarz · Auswärts');
  insert into public.standings_sync_status (team_id) values (v_team.id);

  return v_team;
end;
$$;

-- 8) Bestandsmannschaften, die vor diesem Fix angelegt wurden (z. B. die
--    während der Tests bereits angelegte U14-1), bekommen ihre fehlenden
--    trikot_sets/standings_sync_status-Zeilen nachträglich.
insert into public.trikot_sets (team_id, id, label)
select t.id, s.id, s.label from public.teams t
cross join (values ('weiss','Weiß · Heim'),('schwarz','Schwarz · Auswärts')) as s(id, label)
where not exists (select 1 from public.trikot_sets ts where ts.team_id = t.id and ts.id = s.id);

insert into public.standings_sync_status (team_id)
select t.id from public.teams t
where not exists (select 1 from public.standings_sync_status s where s.team_id = t.id);
