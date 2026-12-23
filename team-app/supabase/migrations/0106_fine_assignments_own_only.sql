-- fine_assignments (0103) erlaubte bisher "Alle sehen alles" wie bei der
-- Mannschaftskasse — für Strafen aber unerwünscht: ein Spieler soll nur
-- seine eigenen offenen/bezahlten Strafen sehen, nicht die der Teamkollegen.
-- Gleiches Muster wie bei player_absences (0015): Trainer sehen alles,
-- Spieler nur die eigene player_id. fine_catalog (reine Vorlagen, keine
-- personenbezogenen Daten) bleibt unverändert teamweit sichtbar.
drop policy if exists "fine_assignments select" on public.fine_assignments;

create policy "fine_assignments select" on public.fine_assignments for select
  using ((public.is_trainer() or player_id = public.current_player_id()) and public.can_access_team(team_id));
