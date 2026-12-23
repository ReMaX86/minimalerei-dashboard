-- Selbstanmeldung: ein Fremder lädt die App herunter, legt einen eigenen
-- Account an (echte Supabase-Auth-Anmeldung samt E-Mail-Bestätigung, nicht
-- von einem Admin angelegt) und bekommt dabei einen brandneuen Verein samt
-- erstem Vereins-Admin-Login. Technisch war die Mandantentrennung
-- (clubs/teams + RLS) dafür schon bereit (siehe Migration 0080+) — es fehlte
-- nur der Weg, überhaupt einen NEUEN Verein anzulegen (bisher gab es nur die
-- einmalige Seed-Zeile für TB Wülfrath).

-- 1) clubs: einfacher Status statt echter Zahlungsintegration (siehe
-- Chat-Entscheidung: bei wenigen Vereinen lohnt sich noch kein Stripe o. ä.,
-- nur eine Testphase + ein Schalter, den der Plattform-Betreiber manuell
-- umlegt, sobald überwiesen wurde). Bestehende Vereine (aktuell nur TB
-- Wülfrath) bleiben unbefristet 'active'.
alter table public.clubs
  add column plan_status text not null default 'active' check (plan_status in ('trial', 'active', 'suspended')),
  add column trial_ends_at timestamptz;

-- 2) trainers: Plattform-Admin-Flag — unabhängig von is_club_admin (das ist
-- je Verein, hier geht es um vereinsübergreifende Verwaltung durch den
-- Betreiber selbst). Wird nach dieser Migration einmalig manuell für den
-- Betreiber gesetzt (nicht hier, um keine konkrete E-Mail-Adresse fest in
-- die Migration zu schreiben).
alter table public.trainers add column is_platform_admin boolean not null default false;

create or replace function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select coalesce((select is_platform_admin from public.trainers where id = auth.uid()), false);
$$;

-- 3) signup_create_club(): einzige Möglichkeit, einen neuen Verein
-- anzulegen. Voraussetzung ist eine bestätigte Supabase-Auth-Sitzung ohne
-- bereits existierende Rolle (trainers/players/viewers) — verhindert, dass
-- sich ein bereits verknüpfter Nutzer (versehentlich oder absichtlich)
-- einen zweiten Verein unter derselben Identität anlegt. Startet den neuen
-- Verein mit 30 Tagen Testphase.
create or replace function public.signup_create_club(p_club_name text, p_display_name text)
returns public.clubs
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_email text;
  v_club public.clubs;
begin
  if auth.uid() is null then
    raise exception 'not_authorized';
  end if;
  if exists (select 1 from public.trainers where id = auth.uid())
    or exists (select 1 from public.player_auth_links where auth_user_id = auth.uid())
    or exists (select 1 from public.viewer_auth_links where auth_user_id = auth.uid())
  then
    raise exception 'already_provisioned';
  end if;
  if coalesce(trim(p_club_name), '') = '' or coalesce(trim(p_display_name), '') = '' then
    raise exception 'invalid_input';
  end if;

  select email into v_email from auth.users where id = auth.uid();
  if v_email is null then
    raise exception 'not_authorized';
  end if;

  insert into public.clubs (name, plan_status, trial_ends_at)
  values (trim(p_club_name), 'trial', now() + interval '30 days')
  returning * into v_club;

  insert into public.trainers (id, name, email, club_id, team_id, is_club_admin, must_change_password)
  values (auth.uid(), trim(p_display_name), v_email, v_club.id, null, true, false);

  return v_club;
end;
$$;

-- 4) Plattform-Verwaltung (nur für is_platform_admin): alle Vereine sehen
-- und ihren Status umlegen (Testphase -> aktiv, sobald bezahlt; aktiv ->
-- gesperrt, falls nicht mehr bezahlt wird).
create or replace function public.platform_list_clubs()
returns table(
  id uuid,
  name text,
  plan_status text,
  trial_ends_at timestamptz,
  created_at timestamptz,
  team_count bigint,
  trainer_count bigint
)
language sql stable security definer set search_path to 'public'
as $$
  select
    c.id, c.name, c.plan_status, c.trial_ends_at, c.created_at,
    (select count(*) from public.teams t where t.club_id = c.id) as team_count,
    (select count(*) from public.trainers tr where tr.club_id = c.id) as trainer_count
  from public.clubs c
  where public.is_platform_admin()
  order by c.created_at desc;
$$;

create or replace function public.platform_set_club_plan(p_club_id uuid, p_plan_status text, p_trial_ends_at timestamptz default null)
returns public.clubs
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_club public.clubs;
begin
  if not public.is_platform_admin() then
    raise exception 'not_authorized';
  end if;
  if p_plan_status not in ('trial', 'active', 'suspended') then
    raise exception 'invalid_status';
  end if;

  update public.clubs
  set plan_status = p_plan_status, trial_ends_at = p_trial_ends_at
  where id = p_club_id
  returning * into v_club;

  if v_club.id is null then
    raise exception 'not_found';
  end if;
  return v_club;
end;
$$;
