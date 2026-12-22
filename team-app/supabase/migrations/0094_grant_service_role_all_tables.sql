-- Systemischer Fund beim Nachfassen des "Trainer-Eintrag konnte nicht
-- angelegt werden"-Fehlers: nicht nur clubs/teams/viewers/carpool_* fehlten
-- der service_role die GRANTs (0090/0092) — ein Vergleich ALLER public-
-- Tabellen zwischen Produktion und Staging zeigt, dass praktisch JEDE
-- Tabelle außer push_subscriptions auf Produktion unvollständige
-- service_role-Rechte hat (meist nur REFERENCES/TRIGGER/TRUNCATE, teils
-- ohne SELECT). Staging hat auf jeder Tabelle volles CRUD für service_role.
--
-- Das betraf konkret gerade eben: trainers fehlte INSERT ->
-- api/admin-create-trainer.ts konnte den Trainer-Eintrag nach dem Anlegen
-- des Auth-Users nicht mehr schreiben. Da jede neue Server-Funktion, die
-- direkt (nicht über eine SECURITY DEFINER-RPC) auf eine Tabelle zugreift,
-- die gleiche Klasse von Fehler auslösen kann, wird hier einmalig für ALLE
-- betroffenen Tabellen auf den Staging-Stand nachgezogen (volles CRUD für
-- service_role) — außer den party_*-Tabellen, die zur separaten, fremden
-- App auf derselben Datenbank gehören und bewusst unberührt bleiben.
grant select, insert, update, delete on
  public.announcement_reads,
  public.announcements,
  public.carpool_claims,
  public.carpool_offer_cancellations,
  public.carpool_offers,
  public.carpool_seekers,
  public.clubs,
  public.feature_flags,
  public.game_court_state,
  public.game_lineup_log,
  public.game_player_numbers,
  public.game_squad,
  public.game_stat_events,
  public.game_stat_sessions,
  public.games,
  public.league_standings,
  public.officiating_assignment_log,
  public.officiating_games,
  public.officiating_reminder_log,
  public.officiating_settings,
  public.officiating_tasks,
  public.officiating_teams,
  public.player_absences,
  public.player_access_codes,
  public.player_auth_links,
  public.players,
  public.push_subscriptions,
  public.reminder_offsets,
  public.reminder_settings,
  public.squad_reminder_log,
  public.standings_sync_status,
  public.teams,
  public.trainer_team_memberships,
  public.trainers,
  public.training_overrides,
  public.training_reminder_log,
  public.training_rsvps,
  public.trainings,
  public.trikot_ask_resolutions,
  public.trikot_handover_log,
  public.trikot_sets,
  public.trikot_transfer_log,
  public.trikot_wash_adjustment_log,
  public.trikot_wash_log,
  public.viewer_access_codes,
  public.viewer_auth_links,
  public.viewers
to service_role;
