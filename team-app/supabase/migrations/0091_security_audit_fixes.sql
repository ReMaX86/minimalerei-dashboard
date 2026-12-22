-- Befunde aus einer gezielten Sicherheits-/Korrektheitsprüfung nach der
-- Mehr-Mannschafts-Umstellung (siehe Session-Notizen). Drei Teile:

-- 1) regenerate_access_code()/regenerate_viewer_access_code() prüften bisher
-- nur is_trainer(), nicht can_access_team() — jeder Trainer (egal welcher
-- Mannschaft/welches Verein) konnte mit einer beliebigen player_id/viewer_id
-- eines FREMDEN Teams dessen Zugangscode neu erzeugen und das verknüpfte
-- Gerät ausloggen. list_player_access_codes()/list_viewer_access_codes()
-- wurden in 0083 korrekt nachgezogen, diese beiden wurden dabei übersehen.
create or replace function public.regenerate_access_code(p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_name text;
  v_team_id uuid;
begin
  select name, team_id into v_name, v_team_id from public.players where id = p_player_id;
  if v_name is null then
    raise exception 'player_not_found';
  end if;

  if not (public.is_trainer() and public.can_access_team(v_team_id)) then
    raise exception 'not_authorized';
  end if;

  v_code := public.generate_access_code(v_name);

  update public.player_access_codes set access_code = v_code, created_at = now() where player_id = p_player_id;
  update public.players set auth_user_id = null where id = p_player_id;

  delete from public.player_auth_links where player_id = p_player_id;

  return v_code;
end;
$$;

create or replace function public.regenerate_viewer_access_code(p_viewer_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_name text;
  v_team_id uuid;
begin
  select name, team_id into v_name, v_team_id from public.viewers where id = p_viewer_id;
  if v_name is null then
    raise exception 'viewer_not_found';
  end if;

  if not (public.is_trainer() and public.can_access_team(v_team_id)) then
    raise exception 'not_authorized';
  end if;

  v_code := public.generate_access_code(v_name);

  update public.viewer_access_codes set access_code = v_code, created_at = now() where viewer_id = p_viewer_id;
  delete from public.viewer_auth_links where viewer_id = p_viewer_id;

  return v_code;
end;
$$;

-- 2) Beim Nachrüsten von p_team_id (0084/0086) wurde "create or replace"
-- mit geänderter Parameterliste benutzt statt vorher explizit zu droppen
-- (wie beim create_player/create_viewer-Fix in 0088) — das erzeugt einen
-- ZUSÄTZLICHEN Overload statt eines Ersatzes. Die alten, team-unbewussten
-- Signaturen blieben direkt aufrufbar und umgehen can_access_team()
-- vollständig (wirken dann lautlos auf current_team_id(), das Heimat-Team
-- des Trainers, statt einen Fehler zu werfen). Aktuell vom Frontend aus
-- nicht erreichbar, aber als RPC weiterhin direkt aufrufbar — explizit
-- droppen.
drop function if exists public.confirm_trikot_handover(text, uuid, uuid);
drop function if exists public.confirm_trikot_handover(text, uuid, uuid, uuid);
drop function if exists public.reset_trikots();
drop function if exists public.transfer_trikot_set(text, uuid);
drop function if exists public.resolve_trikot_ask_no(uuid, text, uuid);

-- 3) notify_squad_decline() fehlte als einzige der 13 notify_*-Trigger-
-- Funktionen "set search_path" — aktuell folgenlos (kein unqualifizierter
-- Bezug im Funktionskörper), aber inkonsistent zum sonstigen Muster und
-- damit ein Risiko für künftige Änderungen an dieser Funktion. Nur die
-- Konfiguration ändern (statt die Funktion komplett neu zu schreiben),
-- damit das enthaltene Webhook-Secret nicht nochmal unverändert in einer
-- weiteren Migrationsdatei landet.
alter function public.notify_squad_decline() set search_path = public;
