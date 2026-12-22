-- create_team() seedete bisher nur trikot_sets + standings_sync_status.
-- Zwei Folgen, beide erst beim Anlegen der NÄCHSTEN neuen Mannschaft nach
-- U14-1 sichtbar geworden:
--  (a) Keine feature_flags-Zeilen -> FeatureFlagsContext defaultet jeden
--      fehlenden Key auf false -> eine frisch angelegte Mannschaft hat ALLE
--      Funktionen unsichtbar, bis der Admin jede einzeln in "Funktionen"
--      einschaltet, ohne jeden Hinweis darauf.
--  (b) Keine reminder_offsets-Zeilen -> selbst mit eingeschaltetem
--      "reminders"-Flag bleiben Trainings-/Kader-Erinnerungen für diese
--      Mannschaft für immer aus, ohne Fehler.
--
-- Default-Werte für beides entsprechen dem, was Herren aktuell hat (alle
-- Flags an; Kader-Erinnerung 3/5 Tage und 1 Tag vorher, Trainings-
-- Erinnerung 2 Tage, 12 Stunden und 1 Tag vorher).
create or replace function public.create_team(p_name text)
returns teams
language plpgsql
security definer
set search_path = public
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

  insert into public.feature_flags (team_id, key, enabled)
  values
    (v_team.id, 'stats', true),
    (v_team.id, 'team_stats', true),
    (v_team.id, 'absences', true),
    (v_team.id, 'announcements', true),
    (v_team.id, 'push_notifications', true),
    (v_team.id, 'reminders', true),
    (v_team.id, 'standings', true),
    (v_team.id, 'player_profiles', true),
    (v_team.id, 'carpool', true),
    (v_team.id, 'kits', true),
    (v_team.id, 'officiating', true);

  insert into public.reminder_settings (team_id, squad_reminder_days_before, training_reminder_days_before)
  values (v_team.id, 3, 2);

  insert into public.reminder_offsets (team_id, area, minutes_before)
  values
    (v_team.id, 'squad', 4320),
    (v_team.id, 'squad', 7200),
    (v_team.id, 'squad', 1440),
    (v_team.id, 'training', 2880),
    (v_team.id, 'training', 720),
    (v_team.id, 'training', 1440);

  return v_team;
end;
$$;

-- Nachträglich füllen, was beim Kopieren der U14-1-Testdaten von Staging
-- übersehen wurde (gleiche Lücke wie oben, nur retroaktiv für dieses eine
-- Team statt für künftige).
insert into public.feature_flags (team_id, key, enabled)
values
  ('b1855948-97e5-4da8-8132-f4cd006fe59e', 'carpool', true),
  ('b1855948-97e5-4da8-8132-f4cd006fe59e', 'kits', true),
  ('b1855948-97e5-4da8-8132-f4cd006fe59e', 'officiating', true)
on conflict (team_id, key) do nothing;

insert into public.reminder_settings (team_id, squad_reminder_days_before, training_reminder_days_before)
values ('b1855948-97e5-4da8-8132-f4cd006fe59e', 3, 2)
on conflict (team_id) do nothing;

insert into public.reminder_offsets (team_id, area, minutes_before)
select 'b1855948-97e5-4da8-8132-f4cd006fe59e', area, minutes_before
from (values ('squad', 4320), ('squad', 7200), ('squad', 1440), ('training', 2880), ('training', 720), ('training', 1440)) as defaults(area, minutes_before)
where not exists (
  select 1 from public.reminder_offsets where team_id = 'b1855948-97e5-4da8-8132-f4cd006fe59e'
);
