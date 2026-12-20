-- Mehr-Mannschafts-Umstellung, Teil 2/4: team_id/club_id auf jeder
-- bestehenden Tabelle nachziehen. Jede bisherige Zeile gehört zur einzigen
-- bisherigen Mannschaft (Herren) bzw. zum einzigen bisherigen Verein
-- (TB Wülfrath, siehe 0080) — das Backfill setzt deshalb überall genau
-- diese feste ID, nie NULL.
--
-- Setzt 0080 sowie alle bis inkl. 0079 bereits angewendeten Migrationen
-- voraus (insbesondere 0071 "announcement_reads", 0073 "reminder_offsets",
-- 0078 "carpool_offer_cancellations"/"carpool_seekers" — ohne die fehlen
-- einige der hier geänderten Tabellen noch komplett).

-- Mannschaftsgebundene Tabellen: einfache Spalte + Backfill + FK, keine
-- Primärschlüssel-Änderung nötig.
do $$
declare
  t text;
  herren uuid := '00000000-0000-0000-0000-000000000002';
begin
  foreach t in array array[
    'announcement_reads', 'announcements', 'carpool_claims', 'carpool_offer_cancellations',
    'carpool_offers', 'carpool_seekers', 'game_court_state', 'game_lineup_log',
    'game_player_numbers', 'game_squad', 'game_stat_events', 'game_stat_sessions', 'games',
    'league_standings', 'player_absences', 'players', 'squad_reminder_log',
    'training_overrides', 'training_reminder_log', 'training_rsvps', 'trainings',
    'trikot_wash_adjustment_log', 'viewers'
  ] loop
    execute format('alter table public.%I add column team_id uuid', t);
    execute format('update public.%I set team_id = %L', t, herren);
    execute format('alter table public.%I alter column team_id set not null', t);
    execute format('alter table public.%I add constraint %I foreign key (team_id) references public.teams (id)', t, t || '_team_id_fkey');
  end loop;
end $$;

-- Vereinsgebundene Tabellen (Kampfgericht ist vereinsweit, nicht pro
-- Mannschaft): dieselbe Behandlung, nur mit club_id statt team_id.
do $$
declare
  t text;
  tbw uuid := '00000000-0000-0000-0000-000000000001';
begin
  foreach t in array array[
    'officiating_assignment_log', 'officiating_games', 'officiating_reminder_log',
    'officiating_tasks', 'officiating_teams'
  ] loop
    execute format('alter table public.%I add column club_id uuid', t);
    execute format('update public.%I set club_id = %L', t, tbw);
    execute format('alter table public.%I alter column club_id set not null', t);
    execute format('alter table public.%I add constraint %I foreign key (club_id) references public.clubs (id)', t, t || '_club_id_fkey');
  end loop;
end $$;

-- feature_flags: bisher eine Zeile pro Schlüssel fürs ganze System, jetzt
-- eine Zeile pro Mannschaft+Schlüssel (jede Mannschaft schaltet Kampfgericht/
-- Trikots/Erinnerungen/Teamstatistik unabhängig an/aus).
alter table public.feature_flags add column team_id uuid;
update public.feature_flags set team_id = '00000000-0000-0000-0000-000000000002';
alter table public.feature_flags alter column team_id set not null;
alter table public.feature_flags add constraint feature_flags_team_id_fkey foreign key (team_id) references public.teams (id);
alter table public.feature_flags drop constraint feature_flags_pkey;
alter table public.feature_flags add constraint feature_flags_pkey primary key (team_id, key);

-- standings_sync_status: war ein Singleton (id immer 1), jetzt eine Zeile
-- pro Mannschaft, über team_id identifiziert statt über die feste id.
alter table public.standings_sync_status add column team_id uuid;
update public.standings_sync_status set team_id = '00000000-0000-0000-0000-000000000002';
alter table public.standings_sync_status alter column team_id set not null;
alter table public.standings_sync_status add constraint standings_sync_status_team_id_fkey foreign key (team_id) references public.teams (id);
alter table public.standings_sync_status drop constraint standings_sync_status_pkey;
alter table public.standings_sync_status drop constraint standings_sync_status_id_check;
alter table public.standings_sync_status drop column id;
alter table public.standings_sync_status add constraint standings_sync_status_pkey primary key (team_id);

-- officiating_settings: Kampfgericht-Einstellungen (bisher zwei Spalten
-- mitten in reminder_settings) sind vereinsweit, nicht pro Mannschaft —
-- eigene, club-gebundene Tabelle statt weiter in der mannschaftsgebundenen
-- reminder_settings mitzuschleppen.
create table public.officiating_settings (
  club_id uuid primary key references public.clubs (id),
  officiating_season_min integer not null,
  officiating_signup_deadline date
);
alter table public.officiating_settings enable row level security;

insert into public.officiating_settings (club_id, officiating_season_min, officiating_signup_deadline)
  select '00000000-0000-0000-0000-000000000001', officiating_season_min, officiating_signup_deadline
  from public.reminder_settings
  where id = 1;

-- reminder_settings: Singleton (id immer 1) -> eine Zeile pro Mannschaft
-- über team_id; die beiden jetzt in officiating_settings geführten Spalten
-- entfallen hier.
alter table public.reminder_settings add column team_id uuid;
update public.reminder_settings set team_id = '00000000-0000-0000-0000-000000000002';
alter table public.reminder_settings alter column team_id set not null;
alter table public.reminder_settings add constraint reminder_settings_team_id_fkey foreign key (team_id) references public.teams (id);
alter table public.reminder_settings drop constraint reminder_settings_pkey;
alter table public.reminder_settings drop column id;
alter table public.reminder_settings drop column officiating_season_min;
alter table public.reminder_settings drop column officiating_signup_deadline;
alter table public.reminder_settings add constraint reminder_settings_pkey primary key (team_id);

-- reminder_offsets (Migration 0073): bisher weder team_id noch club_id
-- (lief "für das eine Team"). Training/Kader sind mannschaftsgebunden,
-- Kampfgericht vereinsweit -> genau eine der beiden Spalten ist gesetzt,
-- nie beide (reminder_offsets_scope_check).
alter table public.reminder_offsets add column team_id uuid;
alter table public.reminder_offsets add column club_id uuid;
update public.reminder_offsets set team_id = '00000000-0000-0000-0000-000000000002' where area in ('training', 'squad');
update public.reminder_offsets set club_id = '00000000-0000-0000-0000-000000000001' where area = 'officiating';
alter table public.reminder_offsets add constraint reminder_offsets_team_id_fkey foreign key (team_id) references public.teams (id);
alter table public.reminder_offsets add constraint reminder_offsets_club_id_fkey foreign key (club_id) references public.clubs (id);
alter table public.reminder_offsets add constraint reminder_offsets_scope_check check (
  (area = 'officiating' and club_id is not null and team_id is null)
  or (area in ('training', 'squad') and team_id is not null and club_id is null)
);

-- trikot_sets: id ist nur "weiss"/"schwarz" (Migration 0022/0024) — pro
-- Mannschaft gibt es jetzt wieder ein eigenes "weiss"/"schwarz", daher
-- zusammengesetzter Primärschlüssel (team_id, id) statt nur (id). Die vier
-- abhängigen Protokoll-Tabellen referenzieren danach (team_id, set_id)
-- statt nur set_id.
alter table public.trikot_sets add column team_id uuid;
update public.trikot_sets set team_id = '00000000-0000-0000-0000-000000000002';
alter table public.trikot_sets alter column team_id set not null;
alter table public.trikot_sets add constraint trikot_sets_team_id_fkey foreign key (team_id) references public.teams (id);
alter table public.trikot_sets drop constraint trikot_sets_pkey;
alter table public.trikot_sets add constraint trikot_sets_pkey primary key (team_id, id);

do $$
declare
  t text;
  herren uuid := '00000000-0000-0000-0000-000000000002';
begin
  foreach t in array array['trikot_ask_resolutions', 'trikot_handover_log', 'trikot_transfer_log', 'trikot_wash_log'] loop
    execute format('alter table public.%I add column team_id uuid', t);
    execute format('update public.%I set team_id = %L', t, herren);
    execute format('alter table public.%I alter column team_id set not null', t);
    execute format('alter table public.%I add constraint %I foreign key (team_id) references public.teams (id)', t, t || '_team_id_fkey');
    execute format('alter table public.%I drop constraint %I', t, t || '_set_id_fkey');
    execute format('alter table public.%I add constraint %I foreign key (team_id, set_id) references public.trikot_sets (team_id, id)', t, t || '_set_fkey');
  end loop;
end $$;
