-- Mehr-Mannschafts-Umstellung, Teil 4/4: beim Durchgehen aller RPC-
-- Funktionen für diese Umstellung zusätzlich gefundene Berechtigungslücken.
-- Alle unten ersetzten Funktionen prüften bisher nur "ist überhaupt
-- Trainer/Spieler eingeloggt", nicht "gehört die betroffene Zeile zur
-- eigenen Mannschaft" — mit nur einer Mannschaft unsichtbar, ab einer
-- zweiten Mannschaft hätte das echten Zugriff auf fremde Spiele/Zugangscodes
-- erlaubt. Setzt Teil 1-3 (0080-0082) voraus.

create or replace function public.admin_push_subscribers()
returns table(auth_user_id uuid, name text, role text)
language plpgsql security definer set search_path to 'public'
as $$
begin
  if not public.is_trainer() then
    raise exception 'not_authorized';
  end if;

  return query
    select t.id, t.name, 'Trainer'::text
    from public.trainers t
    where (t.team_id is not null and public.can_access_team(t.team_id))
       or (t.is_club_admin and public.can_access_club(t.club_id))
    union all
    select pal.auth_user_id, p.name, 'Spieler'::text
    from public.player_auth_links pal
    join public.players p on p.id = pal.player_id
    where public.can_access_team(p.team_id)
    union all
    select val.auth_user_id, v.name, 'Betrachter'::text
    from public.viewer_auth_links val
    join public.viewers v on v.id = val.viewer_id
    where public.can_access_team(v.team_id);
end;
$$;

create or replace function public.list_player_access_codes()
returns table(player_id uuid, access_code text, created_at timestamptz)
language sql stable security definer set search_path to 'public'
as $$
  select pac.player_id, pac.access_code, pac.created_at
  from public.player_access_codes pac
  join public.players p on p.id = pac.player_id
  where public.is_trainer() and public.can_access_team(p.team_id);
$$;

create or replace function public.list_viewer_access_codes()
returns table(viewer_id uuid, access_code text, created_at timestamptz)
language sql stable security definer set search_path to 'public'
as $$
  select vac.viewer_id, vac.access_code, vac.created_at
  from public.viewer_access_codes vac
  join public.viewers v on v.id = vac.viewer_id
  where public.is_trainer() and public.can_access_team(v.team_id);
$$;

create or replace function public.announce_quarter_score(p_game_id uuid, p_quarter smallint)
returns boolean
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid;
begin
  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;
  if not (public.is_trainer() or public.current_player_id() is not null) then
    raise exception 'not_authorized';
  end if;

  update public.games
    set last_announced_quarter = p_quarter
    where id = p_game_id
      and p_quarter > last_announced_quarter
      and final_score_us is not null;

  return found;
end;
$$;

create or replace function public.set_game_quarter(p_game_id uuid, p_quarter smallint)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid;
begin
  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;
  if not (public.is_trainer() or public.current_player_id() is not null) then
    raise exception 'not_authorized';
  end if;
  update public.games set current_quarter = p_quarter where id = p_game_id;
end;
$$;

create or replace function public.claim_stat_session(p_game_id uuid, p_holder_name text, p_force boolean default false)
returns table(holder_name text, started_at timestamptz, last_heartbeat timestamptz, is_me boolean)
language plpgsql security definer set search_path to 'public'
as $$
declare
  existing public.game_stat_sessions;
  v_team_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;

  select * into existing from public.game_stat_sessions gs where gs.game_id = p_game_id;

  if existing.game_id is null
     or existing.holder_auth_id = auth.uid()
     or existing.last_heartbeat < now() - interval '30 seconds'
     or p_force then
    insert into public.game_stat_sessions as s (game_id, holder_auth_id, holder_name, started_at, last_heartbeat)
    values (p_game_id, auth.uid(), p_holder_name, now(), now())
    on conflict (game_id) do update
      set holder_auth_id = excluded.holder_auth_id,
          holder_name = excluded.holder_name,
          started_at = case when s.holder_auth_id = excluded.holder_auth_id then s.started_at else excluded.started_at end,
          last_heartbeat = excluded.last_heartbeat;
  end if;

  return query
    select gs.holder_name, gs.started_at, gs.last_heartbeat, gs.holder_auth_id = auth.uid()
    from public.game_stat_sessions gs
    where gs.game_id = p_game_id;
end;
$$;

create or replace function public.finalize_game_stats(p_game_id uuid)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid;
begin
  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;
  if not (public.is_trainer() or public.current_player_id() is not null or public.current_viewer_id() is not null) then
    raise exception 'not_authorized';
  end if;

  update public.games set stats_finalized_at = now() where id = p_game_id;
  delete from public.game_stat_sessions where game_id = p_game_id;
end;
$$;

create or replace function public.reopen_game_stats(p_game_id uuid)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid;
begin
  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;
  if not public.is_trainer() then
    raise exception 'not_authorized';
  end if;
  update public.games set stats_finalized_at = null where id = p_game_id;
end;
$$;

create or replace function public.reset_game_stats(p_game_id uuid)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_team_id uuid;
begin
  select team_id into v_team_id from public.games where id = p_game_id;
  if v_team_id is null or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;
  if not public.is_trainer() then
    raise exception 'not_authorized';
  end if;

  delete from public.game_stat_events where game_id = p_game_id;
  delete from public.game_court_state where game_id = p_game_id;
  delete from public.game_stat_sessions where game_id = p_game_id;

  update public.games
    set stats_finalized_at = null,
        last_announced_quarter = 0,
        current_quarter = 1
    where id = p_game_id;
end;
$$;

-- admin_assign_officiating_task/claim_officiating_task/release_officiating_task:
-- zusätzlich zur fehlenden club_id-Prüfung ein Regressionsfix. Beide lasen
-- bisher "officiating_signup_deadline from reminder_settings where id = 1" —
-- diese Spalte/Zeile gibt es seit der reminder_settings-Umstellung (0081,
-- PK jetzt team_id statt id) nicht mehr; der Wert steht jetzt in der neuen
-- club-gebundenen officiating_settings-Tabelle.
create or replace function public.admin_assign_officiating_task(p_task_id uuid, p_player_id uuid)
returns officiating_tasks
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_from_player_id uuid;
  v_club_id uuid;
  v_task public.officiating_tasks;
begin
  select club_id into v_club_id from public.officiating_tasks where id = p_task_id;
  if v_club_id is null then
    raise exception 'task_not_found';
  end if;

  if not ((public.is_trainer() or public.is_captain_or_co_captain()) and public.can_access_club(v_club_id)) then
    raise exception 'not_authorized';
  end if;

  select assigned_player_id into v_from_player_id
  from public.officiating_tasks
  where id = p_task_id;

  update public.officiating_tasks
  set assigned_player_id = p_player_id
  where id = p_task_id
  returning * into v_task;

  if v_task.id is null then
    raise exception 'task_not_found';
  end if;

  insert into public.officiating_assignment_log (officiating_task_id, from_player_id, to_player_id, changed_by_label, club_id)
  values (p_task_id, v_from_player_id, p_player_id, public.current_actor_label(), v_club_id);

  return v_task;
end;
$$;

create or replace function public.claim_officiating_task(p_task_id uuid)
returns officiating_tasks
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_player_id uuid;
  v_task public.officiating_tasks;
  v_deadline date;
  v_club_id uuid;
begin
  v_player_id := public.current_player_id();
  if v_player_id is null then
    raise exception 'not_a_player';
  end if;

  select club_id into v_club_id from public.officiating_tasks where id = p_task_id;
  if v_club_id is null or not public.can_access_club(v_club_id) then
    raise exception 'not_authorized';
  end if;

  select officiating_signup_deadline into v_deadline from public.officiating_settings where club_id = v_club_id;
  if v_deadline is not null and current_date > v_deadline then
    raise exception 'deadline_passed';
  end if;

  update public.officiating_tasks
  set assigned_player_id = v_player_id
  where id = p_task_id and assigned_player_id is null
  returning * into v_task;

  if v_task.id is null then
    raise exception 'slot_taken';
  end if;

  insert into public.officiating_assignment_log (officiating_task_id, from_player_id, to_player_id, changed_by_label, club_id)
  values (p_task_id, null, v_player_id, public.current_actor_label(), v_club_id);

  return v_task;
end;
$$;

create or replace function public.release_officiating_task(p_task_id uuid)
returns officiating_tasks
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_player_id uuid;
  v_task public.officiating_tasks;
  v_deadline date;
  v_club_id uuid;
begin
  v_player_id := public.current_player_id();
  if v_player_id is null then
    raise exception 'not_a_player';
  end if;

  select club_id into v_club_id from public.officiating_tasks where id = p_task_id;
  if v_club_id is null or not public.can_access_club(v_club_id) then
    raise exception 'not_authorized';
  end if;

  select officiating_signup_deadline into v_deadline from public.officiating_settings where club_id = v_club_id;
  if v_deadline is not null and current_date > v_deadline then
    raise exception 'deadline_passed';
  end if;

  update public.officiating_tasks
  set assigned_player_id = null
  where id = p_task_id and assigned_player_id = v_player_id
  returning * into v_task;

  if v_task.id is null then
    raise exception 'not_your_task';
  end if;

  insert into public.officiating_assignment_log (officiating_task_id, from_player_id, to_player_id, changed_by_label, club_id)
  values (p_task_id, v_player_id, null, public.current_actor_label(), v_club_id);

  return v_task;
end;
$$;
