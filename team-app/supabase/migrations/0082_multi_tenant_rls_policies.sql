-- Mehr-Mannschafts-Umstellung, Teil 3/4: RLS-Policies, die team_id/club_id
-- (Teil 2) auch tatsächlich durchsetzen. Jede bestehende Policy wird durch
-- dieselbe Bedingung plus can_access_team()/can_access_club() ersetzt — ohne
-- das würde jede Mannschaft weiterhin alle Daten aller anderen Mannschaften
-- sehen/schreiben können, trotz der neuen Spalten.
--
-- Erzeugt aus dem exakten, aktuellen Stand auf Staging (pg_policies), nicht
-- von Hand nachgebaut, damit kein Policy-Detail beim Abtippen verloren geht.
-- Setzt Teil 1+2 (0080/0081) voraus.

DROP POLICY IF EXISTS "announcement_reads select" ON public.announcement_reads;
CREATE POLICY "announcement_reads select" ON public.announcement_reads AS PERMISSIVE FOR SELECT TO public
  USING (((is_trainer() OR (player_id = current_player_id())) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "announcements select" ON public.announcements;
CREATE POLICY "announcements select" ON public.announcements AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "announcements write trainer" ON public.announcements;
CREATE POLICY "announcements write trainer" ON public.announcements AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "carpool_claims select" ON public.carpool_claims;
CREATE POLICY "carpool_claims select" ON public.carpool_claims AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "carpool_claims write own" ON public.carpool_claims;
CREATE POLICY "carpool_claims write own" ON public.carpool_claims AS PERMISSIVE FOR ALL TO public
  USING ((((player_id = current_player_id()) OR is_trainer() OR (EXISTS ( SELECT 1
   FROM carpool_offers o
  WHERE ((o.id = carpool_claims.offer_id) AND (o.driver_player_id = current_player_id()))))) AND can_access_team(team_id)))
  WITH CHECK ((((player_id = current_player_id()) OR is_trainer() OR (EXISTS ( SELECT 1
   FROM carpool_offers o
  WHERE ((o.id = carpool_claims.offer_id) AND (o.driver_player_id = current_player_id()))))) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "carpool_offer_cancellations insert own" ON public.carpool_offer_cancellations;
CREATE POLICY "carpool_offer_cancellations insert own" ON public.carpool_offer_cancellations AS PERMISSIVE FOR INSERT TO public
  WITH CHECK ((((driver_player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "carpool_offer_cancellations select" ON public.carpool_offer_cancellations;
CREATE POLICY "carpool_offer_cancellations select" ON public.carpool_offer_cancellations AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "carpool_offers select" ON public.carpool_offers;
CREATE POLICY "carpool_offers select" ON public.carpool_offers AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "carpool_offers write own" ON public.carpool_offers;
CREATE POLICY "carpool_offers write own" ON public.carpool_offers AS PERMISSIVE FOR ALL TO public
  USING ((((driver_player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)))
  WITH CHECK ((((driver_player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "carpool_seekers select" ON public.carpool_seekers;
CREATE POLICY "carpool_seekers select" ON public.carpool_seekers AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "carpool_seekers write own" ON public.carpool_seekers;
CREATE POLICY "carpool_seekers write own" ON public.carpool_seekers AS PERMISSIVE FOR ALL TO public
  USING ((((player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)))
  WITH CHECK ((((player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "feature_flags select" ON public.feature_flags;
CREATE POLICY "feature_flags select" ON public.feature_flags AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "feature_flags write trainer" ON public.feature_flags;
CREATE POLICY "feature_flags write trainer" ON public.feature_flags AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_court_state select" ON public.game_court_state;
CREATE POLICY "game_court_state select" ON public.game_court_state AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "game_court_state write" ON public.game_court_state;
CREATE POLICY "game_court_state write" ON public.game_court_state AS PERMISSIVE FOR ALL TO public
  USING (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)))
  WITH CHECK (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_lineup_log select" ON public.game_lineup_log;
CREATE POLICY "game_lineup_log select" ON public.game_lineup_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "game_lineup_log write" ON public.game_lineup_log;
CREATE POLICY "game_lineup_log write" ON public.game_lineup_log AS PERMISSIVE FOR ALL TO public
  USING (((is_trainer() OR (current_player_id() IS NOT NULL)) AND can_access_team(team_id)))
  WITH CHECK (((is_trainer() OR (current_player_id() IS NOT NULL)) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_player_numbers select" ON public.game_player_numbers;
CREATE POLICY "game_player_numbers select" ON public.game_player_numbers AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "game_player_numbers write" ON public.game_player_numbers;
CREATE POLICY "game_player_numbers write" ON public.game_player_numbers AS PERMISSIVE FOR ALL TO public
  USING (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)))
  WITH CHECK (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_squad select" ON public.game_squad;
CREATE POLICY "game_squad select" ON public.game_squad AS PERMISSIVE FOR SELECT TO public
  USING (((is_trainer() OR (EXISTS ( SELECT 1
   FROM games g
  WHERE ((g.id = game_squad.game_id) AND g.squad_published)))) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_squad write trainer" ON public.game_squad;
CREATE POLICY "game_squad write trainer" ON public.game_squad AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_stat_events select" ON public.game_stat_events;
CREATE POLICY "game_stat_events select" ON public.game_stat_events AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "game_stat_events write" ON public.game_stat_events;
CREATE POLICY "game_stat_events write" ON public.game_stat_events AS PERMISSIVE FOR ALL TO public
  USING (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)))
  WITH CHECK (((is_trainer() OR (current_player_id() IS NOT NULL) OR (current_viewer_id() IS NOT NULL)) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "game_stat_sessions no direct write" ON public.game_stat_sessions;
CREATE POLICY "game_stat_sessions no direct write" ON public.game_stat_sessions AS PERMISSIVE FOR ALL TO public
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "game_stat_sessions select" ON public.game_stat_sessions;
CREATE POLICY "game_stat_sessions select" ON public.game_stat_sessions AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "games select" ON public.games;
CREATE POLICY "games select" ON public.games AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "games write trainer" ON public.games;
CREATE POLICY "games write trainer" ON public.games AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "league_standings select" ON public.league_standings;
CREATE POLICY "league_standings select" ON public.league_standings AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "officiating_assignment_log select" ON public.officiating_assignment_log;
CREATE POLICY "officiating_assignment_log select" ON public.officiating_assignment_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "officiating_games select" ON public.officiating_games;
CREATE POLICY "officiating_games select" ON public.officiating_games AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "officiating_games write trainer" ON public.officiating_games;
CREATE POLICY "officiating_games write trainer" ON public.officiating_games AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_club(club_id)))
  WITH CHECK ((is_trainer() AND can_access_club(club_id)));

DROP POLICY IF EXISTS "officiating_settings no direct write" ON public.officiating_settings;
CREATE POLICY "officiating_settings no direct write" ON public.officiating_settings AS PERMISSIVE FOR ALL TO public
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "officiating_settings select" ON public.officiating_settings;
CREATE POLICY "officiating_settings select" ON public.officiating_settings AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "officiating_tasks select" ON public.officiating_tasks;
CREATE POLICY "officiating_tasks select" ON public.officiating_tasks AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "officiating_tasks write trainer" ON public.officiating_tasks;
CREATE POLICY "officiating_tasks write trainer" ON public.officiating_tasks AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_club(club_id)))
  WITH CHECK ((is_trainer() AND can_access_club(club_id)));

DROP POLICY IF EXISTS "officiating_teams select" ON public.officiating_teams;
CREATE POLICY "officiating_teams select" ON public.officiating_teams AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "officiating_teams write trainer" ON public.officiating_teams;
CREATE POLICY "officiating_teams write trainer" ON public.officiating_teams AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_club(club_id)))
  WITH CHECK ((is_trainer() AND can_access_club(club_id)));

DROP POLICY IF EXISTS "player_absences select" ON public.player_absences;
CREATE POLICY "player_absences select" ON public.player_absences AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "player_absences write own" ON public.player_absences;
CREATE POLICY "player_absences write own" ON public.player_absences AS PERMISSIVE FOR ALL TO public
  USING ((((player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)))
  WITH CHECK ((((player_id = current_player_id()) OR is_trainer()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "players delete trainer" ON public.players;
CREATE POLICY "players delete trainer" ON public.players AS PERMISSIVE FOR DELETE TO public
  USING ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "players insert trainer" ON public.players;
CREATE POLICY "players insert trainer" ON public.players AS PERMISSIVE FOR INSERT TO public
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "players select" ON public.players;
CREATE POLICY "players select" ON public.players AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "players update trainer" ON public.players;
CREATE POLICY "players update trainer" ON public.players AS PERMISSIVE FOR UPDATE TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "push_subscriptions own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions own" ON public.push_subscriptions AS PERMISSIVE FOR ALL TO public
  USING ((user_id = auth.uid()))
  WITH CHECK ((user_id = auth.uid()));

DROP POLICY IF EXISTS "push_subscriptions trainer read" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions trainer read" ON public.push_subscriptions AS PERMISSIVE FOR SELECT TO public
  USING ((is_trainer() AND ((EXISTS ( SELECT 1
   FROM (player_auth_links pal
     JOIN players p ON ((p.id = pal.player_id)))
  WHERE ((pal.auth_user_id = push_subscriptions.user_id) AND can_access_team(p.team_id)))) OR (EXISTS ( SELECT 1
   FROM (viewer_auth_links val
     JOIN viewers v ON ((v.id = val.viewer_id)))
  WHERE ((val.auth_user_id = push_subscriptions.user_id) AND can_access_team(v.team_id)))))));

DROP POLICY IF EXISTS "reminder_offsets select" ON public.reminder_offsets;
CREATE POLICY "reminder_offsets select" ON public.reminder_offsets AS PERMISSIVE FOR SELECT TO public
  USING ((can_access_team(team_id) OR can_access_club(club_id)));

DROP POLICY IF EXISTS "reminder_offsets write trainer" ON public.reminder_offsets;
CREATE POLICY "reminder_offsets write trainer" ON public.reminder_offsets AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND (can_access_team(team_id) OR can_access_club(club_id))))
  WITH CHECK ((is_trainer() AND (can_access_team(team_id) OR can_access_club(club_id))));

DROP POLICY IF EXISTS "reminder_settings select" ON public.reminder_settings;
CREATE POLICY "reminder_settings select" ON public.reminder_settings AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "reminder_settings write trainer" ON public.reminder_settings;
CREATE POLICY "reminder_settings write trainer" ON public.reminder_settings AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "standings_sync_status select" ON public.standings_sync_status;
CREATE POLICY "standings_sync_status select" ON public.standings_sync_status AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "standings_sync_status write trainer" ON public.standings_sync_status;
CREATE POLICY "standings_sync_status write trainer" ON public.standings_sync_status AS PERMISSIVE FOR UPDATE TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trainers insert self" ON public.trainers;
CREATE POLICY "trainers insert self" ON public.trainers AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((id = auth.uid()) AND (is_club_admin = false)));

DROP POLICY IF EXISTS "trainers select" ON public.trainers;
CREATE POLICY "trainers select" ON public.trainers AS PERMISSIVE FOR SELECT TO public
  USING (can_access_club(club_id));

DROP POLICY IF EXISTS "trainers update self" ON public.trainers;
CREATE POLICY "trainers update self" ON public.trainers AS PERMISSIVE FOR UPDATE TO public
  USING ((id = auth.uid()))
  WITH CHECK (((id = auth.uid()) AND (is_club_admin = ( SELECT t.is_club_admin
   FROM trainers t
  WHERE (t.id = auth.uid()))) AND (NOT (team_id IS DISTINCT FROM ( SELECT t.team_id
   FROM trainers t
  WHERE (t.id = auth.uid())))) AND (club_id = ( SELECT t.club_id
   FROM trainers t
  WHERE (t.id = auth.uid())))));

DROP POLICY IF EXISTS "training_overrides select" ON public.training_overrides;
CREATE POLICY "training_overrides select" ON public.training_overrides AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "training_overrides write trainer" ON public.training_overrides;
CREATE POLICY "training_overrides write trainer" ON public.training_overrides AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "training_rsvps player delete own" ON public.training_rsvps;
CREATE POLICY "training_rsvps player delete own" ON public.training_rsvps AS PERMISSIVE FOR DELETE TO public
  USING (((player_id = current_player_id()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "training_rsvps player insert own" ON public.training_rsvps;
CREATE POLICY "training_rsvps player insert own" ON public.training_rsvps AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((player_id = current_player_id()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "training_rsvps player update own" ON public.training_rsvps;
CREATE POLICY "training_rsvps player update own" ON public.training_rsvps AS PERMISSIVE FOR UPDATE TO public
  USING (((player_id = current_player_id()) AND can_access_team(team_id)))
  WITH CHECK (((player_id = current_player_id()) AND can_access_team(team_id)));

DROP POLICY IF EXISTS "training_rsvps select" ON public.training_rsvps;
CREATE POLICY "training_rsvps select" ON public.training_rsvps AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "training_rsvps write trainer" ON public.training_rsvps;
CREATE POLICY "training_rsvps write trainer" ON public.training_rsvps AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trainings select" ON public.trainings;
CREATE POLICY "trainings select" ON public.trainings AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trainings write trainer" ON public.trainings;
CREATE POLICY "trainings write trainer" ON public.trainings AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trikot_ask_resolutions select" ON public.trikot_ask_resolutions;
CREATE POLICY "trikot_ask_resolutions select" ON public.trikot_ask_resolutions AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_handover_log select" ON public.trikot_handover_log;
CREATE POLICY "trikot_handover_log select" ON public.trikot_handover_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_sets select" ON public.trikot_sets;
CREATE POLICY "trikot_sets select" ON public.trikot_sets AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_sets write trainer" ON public.trikot_sets;
CREATE POLICY "trikot_sets write trainer" ON public.trikot_sets AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trikot_transfer_log select" ON public.trikot_transfer_log;
CREATE POLICY "trikot_transfer_log select" ON public.trikot_transfer_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_transfer_log write trainer" ON public.trikot_transfer_log;
CREATE POLICY "trikot_transfer_log write trainer" ON public.trikot_transfer_log AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trikot_wash_adjustment_log select" ON public.trikot_wash_adjustment_log;
CREATE POLICY "trikot_wash_adjustment_log select" ON public.trikot_wash_adjustment_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_wash_adjustment_log write trainer" ON public.trikot_wash_adjustment_log;
CREATE POLICY "trikot_wash_adjustment_log write trainer" ON public.trikot_wash_adjustment_log AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "trikot_wash_log select" ON public.trikot_wash_log;
CREATE POLICY "trikot_wash_log select" ON public.trikot_wash_log AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "trikot_wash_log write trainer" ON public.trikot_wash_log;
CREATE POLICY "trikot_wash_log write trainer" ON public.trikot_wash_log AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));

DROP POLICY IF EXISTS "viewers select" ON public.viewers;
CREATE POLICY "viewers select" ON public.viewers AS PERMISSIVE FOR SELECT TO public
  USING (can_access_team(team_id));

DROP POLICY IF EXISTS "viewers write trainer" ON public.viewers;
CREATE POLICY "viewers write trainer" ON public.viewers AS PERMISSIVE FOR ALL TO public
  USING ((is_trainer() AND can_access_team(team_id)))
  WITH CHECK ((is_trainer() AND can_access_team(team_id)));
