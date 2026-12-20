-- Mehr-Mannschafts-Umstellung (Verein -> mehrere Mannschaften), Teil 1/4:
-- Grundgerüst. Bisher kannte die App genau eine Mannschaft (TB Wülfrath
-- Herren) implizit über "ist eingeloggt" — jetzt gibt es eine echte
-- Verein-/Mannschafts-Hierarchie, damit ein zweites Team (z. B. U14) im
-- selben Verein unabhängig voneinander laufen kann.
--
-- Reihenfolge wichtig: dieses Grundgerüst zuerst, danach Teil 2 (team_id/
-- club_id auf jeder bestehenden Tabelle), Teil 3 (RLS-Policies, die das
-- auch tatsächlich durchsetzen) und Teil 4 (RPC-Sicherheitsfixes, die beim
-- Durchgehen aller Funktionen für diese Umstellung zusätzlich gefunden
-- wurden). Setzt voraus, dass alle Migrationen bis inkl. 0079 bereits
-- angewendet sind.

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

alter table public.clubs enable row level security;
alter table public.teams enable row level security;

-- Feste Seed-IDs, damit bestehende Daten (siehe Teil 2) ohne Rätselraten auf
-- genau diese beiden Zeilen zeigen können.
insert into public.clubs (id, name) values
  ('00000000-0000-0000-0000-000000000001', 'TB Wülfrath');

insert into public.teams (id, club_id, name) values
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Herren');

-- trainers: bisher immer "die eine Mannschaft" implizit. Jetzt entweder
-- einer konkreten Mannschaft zugeordnet (team_id) und/oder Vereins-Admin
-- (is_club_admin) — ein Vereins-Admin kann zusätzlich weiterhin eine eigene
-- Mannschaft trainieren (team_id bleibt dann gesetzt), siehe Admin.tsx.
alter table public.trainers
  add column club_id uuid,
  add column team_id uuid,
  add column is_club_admin boolean not null default false;

update public.trainers set club_id = '00000000-0000-0000-0000-000000000001', team_id = '00000000-0000-0000-0000-000000000002';

alter table public.trainers
  alter column club_id set not null;

alter table public.trainers
  add constraint trainers_club_id_fkey foreign key (club_id) references public.clubs (id),
  add constraint trainers_team_id_fkey foreign key (team_id) references public.teams (id),
  add constraint trainers_team_or_club_admin check (team_id is not null or is_club_admin);

-- Mannschafts-/Vereinskontext anhand der eingeloggten Person auflösen.
-- current_team_id() für mannschaftsgebundene Daten, current_club_id() für
-- vereinsweite Daten (z. B. Kampfgericht). SECURITY DEFINER + fester
-- search_path, damit sie innerhalb von RLS-Policies sicher nutzbar sind
-- (gleiches Muster wie is_trainer()/current_player_id()).
create or replace function public.current_team_id()
returns uuid
language sql stable security definer set search_path to 'public'
as $$
  select coalesce(
    (select team_id from public.trainers where id = auth.uid()),
    (select p.team_id from public.player_auth_links pal join public.players p on p.id = pal.player_id where pal.auth_user_id = auth.uid()),
    (select v.team_id from public.viewer_auth_links val join public.viewers v on v.id = val.viewer_id where val.auth_user_id = auth.uid())
  );
$$;

create or replace function public.current_club_id()
returns uuid
language sql stable security definer set search_path to 'public'
as $$
  select coalesce(
    (select club_id from public.trainers where id = auth.uid()),
    (select t.club_id from public.teams t where t.id = public.current_team_id())
  );
$$;

create or replace function public.is_club_admin()
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select coalesce((select is_club_admin from public.trainers where id = auth.uid()), false);
$$;

-- can_access_team/can_access_club: der eigentliche Isolations-Check, den
-- jede RLS-Policy (Teil 3) zusätzlich zu ihrer bisherigen Bedingung
-- verlangt. Ein Vereins-Admin darf zusätzlich jede Mannschaft/jeden Verein
-- lesen, zu dem seine eigene club_id passt (z. B. um im neuen "Verein"-
-- Reiter alle Mannschaften aufzulisten) — nicht aber eine fremde.
create or replace function public.can_access_team(p_team_id uuid)
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select p_team_id is not null and (
    p_team_id = public.current_team_id()
    or (public.is_club_admin() and exists (select 1 from public.teams t where t.id = p_team_id and t.club_id = public.current_club_id()))
  );
$$;

create or replace function public.can_access_club(p_club_id uuid)
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select p_club_id is not null and p_club_id = public.current_club_id();
$$;

-- Einzige Möglichkeit, eine weitere Mannschaft anzulegen: ausschließlich
-- durch einen Vereins-Admin, immer im eigenen Verein. Der erste Trainer-
-- Login dafür entsteht separat über die neue Serverless-Function
-- api/admin-create-trainer.ts (braucht den Supabase-Service-Role-Key, der
-- hier in SQL nicht verfügbar ist).
create or replace function public.create_team(p_name text)
returns public.teams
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

  return v_team;
end;
$$;

create policy "clubs select" on public.clubs for select
  using (id = public.current_club_id());
create policy "clubs no direct write" on public.clubs for all
  using (false) with check (false);

create policy "teams select" on public.teams for select
  using (public.can_access_club(club_id));
create policy "teams no direct write" on public.teams for all
  using (false) with check (false);

-- trainers hatte vor dieser Umstellung eigene, auf das alte (team-lose)
-- Schema zugeschnittene Policies ("select own row" o. ä.) — statt die hier
-- zu erraten, ersetzt Teil 3 (0082) sie zusammen mit allen anderen
-- Policies per DROP POLICY IF EXISTS + CREATE POLICY, exakt wie sie auf
-- Staging heute lauten.
