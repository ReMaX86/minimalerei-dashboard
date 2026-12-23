-- claim_stat_session() ließ team_id bisher auf "default current_team_id()"
-- laufen. Die löst über das Heimteam des aufrufenden Trainers auf
-- (trainers.team_id), nicht über das Team des Spiels — ein Mehr-Team-
-- Trainer/Vereins-Admin, der die Statistik einer ANDEREN Mannschaft
-- trackt, stempelte die Session dadurch fälschlich mit seinem eigenen
-- Heimteam. Die RLS-Regel "game_stat_sessions select" (can_access_team
-- (team_id)) blendet die Zeile dann für alle, die nicht zufällig auch das
-- Heimteam des Trackers sehen dürfen, komplett aus — die Mannschaft des
-- Spiels (inkl. der eigenen Spieler) sah "niemand trackt" statt des
-- Live-Tickers. team_id jetzt explizit aus dem bereits ermittelten
-- v_team_id (Team des Spiels) gesetzt statt dem Default vertraut.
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
    insert into public.game_stat_sessions as s (game_id, holder_auth_id, holder_name, started_at, last_heartbeat, team_id)
    values (p_game_id, auth.uid(), p_holder_name, now(), now(), v_team_id)
    on conflict (game_id) do update
      set holder_auth_id = excluded.holder_auth_id,
          holder_name = excluded.holder_name,
          started_at = case when s.holder_auth_id = excluded.holder_auth_id then s.started_at else excluded.started_at end,
          last_heartbeat = excluded.last_heartbeat,
          team_id = excluded.team_id;
  end if;

  return query
    select gs.holder_name, gs.started_at, gs.last_heartbeat, gs.holder_auth_id = auth.uid()
    from public.game_stat_sessions gs
    where gs.game_id = p_game_id;
end;
$$;

-- Bereits falsch gespeicherte Sessions korrigieren (Team des Spiels statt
-- Heimteam des Trackers).
update public.game_stat_sessions gs
set team_id = g.team_id
from public.games g
where gs.game_id = g.id and gs.team_id is distinct from g.team_id;
