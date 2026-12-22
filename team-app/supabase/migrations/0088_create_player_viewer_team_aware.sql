-- create_player()/create_viewer() wurden bei der Mehr-Mannschafts-Umstellung
-- (0080-0087) übersehen: beide hatten weiterhin nur die alte Signatur
-- (p_name) ohne p_team_id und setzten beim Insert keine team_id — lief für
-- einen Trainer mit nur einer Mannschaft unbemerkt über den Spalten-Default
-- (current_team_id(), Migration 0084), bricht aber für einen Mehrfach-Team-
-- Trainer, sobald er gerade eine NICHT-Heimat-Mannschaft aktiv hat (legt dort
-- sonst in die falsche Mannschaft an, hier aber zuerst aufgefallen, weil das
-- Frontend (PlayersAdmin.tsx/ViewersAdmin.tsx) schon länger explizit
-- p_team_id mitschickt — ohne passende Funktionssignatur meldet Postgres
-- "function does not exist", sichtbar als "Spieler konnte nicht angelegt
-- werden.").
--
-- Explizites DROP der alten 1-Parameter-Signatur statt nur CREATE OR REPLACE:
-- ein hinzugefügter Parameter erzeugt sonst einen zusätzlichen Overload statt
-- ihn zu ersetzen (siehe 0076 zu genau dieser Overload-Falle).
drop function if exists public.create_player(text);
drop function if exists public.create_viewer(text);

create function public.create_player(p_name text, p_team_id uuid default null)
returns table (player public.players, access_code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player public.players;
  v_code text;
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not (public.is_trainer() and public.can_access_team(v_team_id)) then
    raise exception 'not_authorized';
  end if;

  v_code := public.generate_access_code(p_name);

  insert into public.players (name, team_id)
  values (trim(p_name), v_team_id)
  returning * into v_player;

  insert into public.player_access_codes (player_id, access_code) values (v_player.id, v_code);

  player := v_player;
  access_code := v_code;
  return next;
end;
$$;

create function public.create_viewer(p_name text, p_team_id uuid default null)
returns table (viewer public.viewers, access_code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_viewer public.viewers;
  v_code text;
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not (public.is_trainer() and public.can_access_team(v_team_id)) then
    raise exception 'not_authorized';
  end if;

  v_code := public.generate_access_code(p_name);

  insert into public.viewers (name, team_id)
  values (trim(p_name), v_team_id)
  returning * into v_viewer;

  insert into public.viewer_access_codes (viewer_id, access_code) values (v_viewer.id, v_code);

  viewer := v_viewer;
  access_code := v_code;
  return next;
end;
$$;
