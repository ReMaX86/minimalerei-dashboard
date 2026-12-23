-- Wunsch: Betrachter sahen bisher immer Start, Spiele, Team und
-- Kampfgericht. Das soll pro Betrachter einstellbar werden — Start und
-- Spiele bleiben fest (Spielplan/Tabelle/Training/Kader stecken ohnehin
-- unconditional in Dashboard.tsx bzw. auf der Spiele-Seite), Team- und
-- Kampfgericht-Reiter werden standardmäßig AUS und lassen sich pro Person
-- in der Admin-Oberfläche (ViewersAdmin.tsx) anschalten.
alter table public.viewers
  add column show_team boolean not null default false,
  add column show_officiating boolean not null default false;
