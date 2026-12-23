-- Wunsch eines Trainers: beim Zusagen zum Training soll ein Spieler auch
-- Gäste mit Namen eintragen können, die dann als "+1 <Name>" in der Liste
-- der Zusagen auftauchen (z. B. ein Kind bringt einen Freund zum
-- Probetraining mit). Keine eigene Tabelle nötig — ein Textarray auf der
-- ohnehin schon pro Spieler/Termin eindeutigen training_rsvps-Zeile reicht,
-- und die bestehenden RLS-Policies aus 0005 ("player insert/update own")
-- erlauben dem Spieler bereits, eigene Spalten auf seiner eigenen Zeile zu
-- setzen — keine neue Policy nötig.
alter table public.training_rsvps
  add column guest_names text[] not null default '{}'::text[];
