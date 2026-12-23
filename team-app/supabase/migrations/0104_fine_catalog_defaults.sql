-- Default-Strafenkatalog (Migration 0104): recherchierte Liste üblicher
-- Amateur-Strafen (siehe Chat), einmal für alle bestehenden Teams
-- eingetragen und ab sofort auch beim Anlegen eines neuen Teams (unabhängig
-- vom 'fines'-Flag, wie auch Trikotsätze/Reminder-Defaults unabhängig vom
-- jeweiligen Flag gesetzt werden). Der Trainer kann im Admin-Bereich
-- (/strafen) jederzeit Einträge löschen oder eigene ergänzen — das hier ist
-- nur der Startzustand.
insert into public.fine_catalog (team_id, label, default_amount)
select t.id, v.label, v.default_amount
from public.teams t
cross join (values
  ('Zu spät zum Training/Spiel', 1.00),
  ('Unentschuldigt nicht erschienen (Training)', 5.00),
  ('Unentschuldigt nicht erschienen (Spiel)', 15.00),
  ('Zu-/Absage für Training oder Kader vergessen', 2.00),
  ('Zu spät zur Abfahrt (Auswärtsspiel)', 2.00),
  ('Trikot/Hose vergessen', 2.00),
  ('Falsches Trikot dabei', 1.00),
  ('Eigene Ausrüstung vergessen', 1.00),
  ('Trikotsatz nicht rechtzeitig gewaschen', 3.00),
  ('Handy klingelt in der Kabine', 1.00),
  ('Technisches Foul (Meckern)', 5.00),
  ('Disqualifizierendes Foul', 10.00),
  ('Respektloses Verhalten', 10.00),
  ('Kampfgericht-Dienst ohne Abmeldung verpasst', 10.00),
  ('Kampfgericht-Eintrag vergessen', 2.00),
  ('Letzter beim Laufen/Sprints', 1.00)
) as v(label, default_amount);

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

  insert into public.fine_catalog (team_id, label, default_amount)
  values
    (v_team.id, 'Zu spät zum Training/Spiel', 1.00),
    (v_team.id, 'Unentschuldigt nicht erschienen (Training)', 5.00),
    (v_team.id, 'Unentschuldigt nicht erschienen (Spiel)', 15.00),
    (v_team.id, 'Zu-/Absage für Training oder Kader vergessen', 2.00),
    (v_team.id, 'Zu spät zur Abfahrt (Auswärtsspiel)', 2.00),
    (v_team.id, 'Trikot/Hose vergessen', 2.00),
    (v_team.id, 'Falsches Trikot dabei', 1.00),
    (v_team.id, 'Eigene Ausrüstung vergessen', 1.00),
    (v_team.id, 'Trikotsatz nicht rechtzeitig gewaschen', 3.00),
    (v_team.id, 'Handy klingelt in der Kabine', 1.00),
    (v_team.id, 'Technisches Foul (Meckern)', 5.00),
    (v_team.id, 'Disqualifizierendes Foul', 10.00),
    (v_team.id, 'Respektloses Verhalten', 10.00),
    (v_team.id, 'Kampfgericht-Dienst ohne Abmeldung verpasst', 10.00),
    (v_team.id, 'Kampfgericht-Eintrag vergessen', 2.00),
    (v_team.id, 'Letzter beim Laufen/Sprints', 1.00);

  return v_team;
end;
$$;
