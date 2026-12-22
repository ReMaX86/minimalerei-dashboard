-- Ergänzt confirm_trikot_handover() und resolve_trikot_ask_no() um ein
-- optionales p_team_id — bisher griffen beide ausschließlich auf
-- current_team_id() (die "Heim"-Mannschaft der Session) zurück, während
-- transfer_trikot_set()/reset_trikots() dieses Überschreiben schon aus
-- Migration 0084 kennen. Ohne diese Ergänzung würde ein Mehrfach-Team-
-- Trainer (Club-Admin) beim Bestätigen einer Trikot-Übergabe oder beim
-- Auflösen einer "Trikot gesucht"-Anfrage immer in seiner Heim-Mannschaft
-- schreiben, selbst wenn im Frontend gerade eine andere Mannschaft aktiv ist.

create or replace function public.confirm_trikot_handover(
  p_set_id text,
  p_player_id uuid,
  p_game_id uuid default null,
  p_suggested_player_id uuid default null,
  p_team_id uuid default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not (
    public.is_trainer()
    or public.current_player_id() = p_player_id
    or public.is_captain_or_co_captain()
  ) or not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;

  insert into public.trikot_wash_log (team_id, set_id, player_id, game_id)
  values (v_team_id, p_set_id, p_player_id, p_game_id);

  update public.trikot_sets
  set current_holder_id = p_player_id, since = current_date
  where team_id = v_team_id and id = p_set_id;

  if p_game_id is not null then
    insert into public.trikot_handover_log (team_id, game_id, set_id, suggested_player_id, confirmed_player_id, changed_by_label)
    values (v_team_id, p_game_id, p_set_id, p_suggested_player_id, p_player_id, public.current_actor_label());
  end if;
end;
$$;

create or replace function public.resolve_trikot_ask_no(
  p_game_id uuid,
  p_set_id text,
  p_to_player_id uuid,
  p_team_id uuid default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_from_player_id uuid;
  v_team_id uuid := coalesce(p_team_id, public.current_team_id());
begin
  if not public.can_access_team(v_team_id) then
    raise exception 'not_authorized';
  end if;

  select current_holder_id into v_from_player_id
  from public.trikot_sets
  where team_id = v_team_id and id = p_set_id;

  if not (
    public.is_trainer()
    or (v_from_player_id is not null and public.current_player_id() = v_from_player_id)
    or public.is_captain_or_co_captain()
    or (v_from_player_id is null and public.current_player_id() is not null)
  ) then
    raise exception 'not_authorized';
  end if;

  insert into public.trikot_transfer_log (team_id, set_id, from_player_id, to_player_id)
  values (v_team_id, p_set_id, v_from_player_id, p_to_player_id);

  update public.trikot_sets
  set current_holder_id = p_to_player_id, since = current_date
  where team_id = v_team_id and id = p_set_id;

  insert into public.trikot_ask_resolutions (team_id, game_id, set_id)
  values (v_team_id, p_game_id, p_set_id)
  on conflict (game_id, set_id) do nothing;
end;
$$;
