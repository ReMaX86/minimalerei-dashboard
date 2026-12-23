import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorNote } from '../components/ErrorNote';
import { computeBoxScore, computeQuarterScores, computeTeamScore, computeTeamTotals, fgPct, quarterLabel } from '../lib/gameStats';
import { fmtDate, fmtTime } from '../lib/format';
import { STAT_POINT_VALUES, type Game, type GameStatEvent, type Player, type StatType } from '../types/database';

// Reine Lese-Ansicht für Zuschauer — Gegenstück zu GameStatsTracker.tsx,
// das für ein laufendes Spiel immer versucht, die Tracking-Session zu
// übernehmen/anzufragen. Diese Seite ruft nie claim_stat_session() auf,
// zeigt nur den aktuellen Datenstand (Score, Viertel, Box-Score) — verlinkt
// von NextGameCard.tsx ("Details"-Link neben "Tracking übernehmen").
const SCORING_TYPES: StatType[] = ['fg2_made', 'fg3_made', 'ft_made'];
const POLL_MS = 15_000;

function teamAbbrev(name: string): string {
  const letters = name.replace(/[^a-zA-ZÀ-ÿ]/g, '').toUpperCase();
  return letters.slice(0, 3) || '?';
}

function BackChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#7C8594" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8.6" r="3.7" />
      <path d="M4.8 20.2a7.6 7.6 0 0 1 14.4 0" />
    </svg>
  );
}

function Photo({ player, size }: { player: Player; size: number }) {
  const initials = player.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-to-border bg-to-surface2"
      style={{ width: size, height: size }}
    >
      {player.photo_url ? (
        <img src={player.photo_url} alt="" className="h-full w-full object-cover" />
      ) : player.photo_url === null ? (
        <PersonIcon />
      ) : null}
      {!player.photo_url && <span className="text-xs font-semibold text-to-text3">{initials}</span>}
    </span>
  );
}

export function LiveGame() {
  const { gameId } = useParams<{ gameId: string }>();
  const navigate = useNavigate();
  const [game, setGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [events, setEvents] = useState<GameStatEvent[]>([]);
  const [holderName, setHolderName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!gameId) return;
    const { data: gameRow, error: gameError } = await supabase.from('games').select('*').eq('id', gameId).maybeSingle();
    if (gameError) throw gameError;
    if (!gameRow) {
      setError('Spiel nicht gefunden.');
      return;
    }
    const g = gameRow as Game;
    setGame(g);

    const [sessionRes, playersRes, eventsRes] = await Promise.all([
      supabase.from('game_stat_sessions').select('holder_name, last_heartbeat').eq('game_id', gameId).maybeSingle(),
      supabase.from('players').select('*').eq('team_id', g.team_id).eq('is_active', true).order('name'),
      supabase.from('game_stat_events').select('*').eq('game_id', gameId).order('created_at')
    ]);
    setHolderName(
      sessionRes.data && Date.now() - new Date(sessionRes.data.last_heartbeat).getTime() < 30_000 ? sessionRes.data.holder_name : null
    );
    setPlayers((playersRes.data as Player[]) ?? []);
    setEvents((eventsRes.data as GameStatEvent[]) ?? []);
  }, [gameId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .catch(() => !cancelled && setError('Fehler beim Laden.'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    const interval = setInterval(() => load().catch(() => {}), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    try {
      await load();
    } catch {
      // einzelner fehlgeschlagener Refresh ist kein Beinbruch — Button wird
      // im finally wieder nutzbar, nächster Poll versucht es ohnehin erneut.
    } finally {
      setRefreshing(false);
    }
  }

  const playersById = new Map(players.map((p) => [p.id, p]));
  const score = computeTeamScore(events);
  const quarterScores = computeQuarterScores(events);
  const boxScore = computeBoxScore(events);
  const totals = computeTeamTotals(boxScore);
  const quarter = game?.current_quarter ?? 1;
  const lastScoreEvent = [...events].reverse().find((e) => SCORING_TYPES.includes(e.stat_type));

  return (
    <div className="min-h-screen bg-to-bg pb-10">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-to-divider bg-to-surface px-4 py-3">
        <button type="button" onClick={() => navigate(-1)} className="flex shrink-0 items-center gap-1 text-sm font-semibold text-to-text2">
          <BackChevronIcon />
          Zurück
        </button>
        <p className="min-w-0 flex-1 truncate text-right text-sm font-bold text-to-text">{game ? `vs. ${game.opponent}` : 'Live-Spiel'}</p>
      </div>
      {game && (
        <p className="pt-2 text-center text-xs text-to-text3">
          {fmtDate(game.game_date)} · {fmtTime(game.game_time)} Uhr
        </p>
      )}

      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-4">
        {error && <ErrorNote message={error} />}
        {loading && <LoadingSpinner label />}

        {!loading && game && (
          <>
            {holderName && (
              <p className="text-center text-[13px] text-to-text2">
                <span className="font-semibold text-to-text">{holderName}</span> trackt gerade
              </p>
            )}

            <div className="flex items-center justify-between gap-3 rounded-to-lg border border-to-border bg-to-surface px-4 py-3.5">
              <span className="flex flex-col gap-1">
                <span className="to-label">TBW</span>
                <span className="to-data text-[34px] font-semibold leading-none text-to-accent">{score.us}</span>
              </span>
              <span className="flex flex-col items-center gap-1">
                {!game.stats_finalized_at && (
                  <span className="to-data inline-flex items-center gap-1.5 text-[11px] tracking-wide text-to-dangerText">
                    <span className="h-1.5 w-1.5 rounded-full bg-to-danger" />
                    LIVE
                  </span>
                )}
                <span className="to-data text-[13px] text-to-text2">{game.stats_finalized_at ? 'ENDSTAND' : quarterLabel(quarter)}</span>
              </span>
              <span className="flex flex-col items-end gap-1">
                <span className="to-label">{teamAbbrev(game.opponent)}</span>
                <span className="to-data text-[34px] font-semibold leading-none text-to-text">{score.opponent}</span>
              </span>
            </div>

            {lastScoreEvent && (
              <p className="text-center text-[12px] text-to-text3">
                Zuletzt:{' '}
                <span className="font-semibold text-to-text">
                  {lastScoreEvent.team === 'us' ? (playersById.get(lastScoreEvent.player_id ?? '')?.name ?? 'TBW') : teamAbbrev(game.opponent)}
                </span>{' '}
                +{STAT_POINT_VALUES[lastScoreEvent.stat_type] ?? 0}
              </p>
            )}

            <button
              type="button"
              disabled={refreshing}
              onClick={refresh}
              className="self-center text-[11px] font-semibold uppercase tracking-wide text-to-text3 disabled:opacity-40"
            >
              {refreshing ? 'Aktualisiert…' : 'Aktualisieren'}
            </button>

            {quarterScores.length > 0 && (
              <div className="rounded-to-xl border border-to-border bg-to-surface p-3.5">
                <span className="to-data mb-2 block text-[9px] tracking-[0.12em] text-to-textDisabled">VIERTEL</span>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[320px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="text-to-text3">
                        <th className="py-1 pr-2 font-semibold">Team</th>
                        {quarterScores.map((q) => (
                          <th key={q.quarter} className="px-1 py-1 text-right font-semibold">
                            {quarterLabel(q.quarter)}
                          </th>
                        ))}
                        <th className="px-1 py-1 text-right font-semibold">Ges.</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t border-to-divider">
                        <td className="py-1.5 pr-2 font-semibold text-to-text">TBW</td>
                        {quarterScores.map((q) => (
                          <td key={q.quarter} className="px-1 py-1.5 text-right text-to-text2">
                            {q.us}
                          </td>
                        ))}
                        <td className="px-1 py-1.5 text-right font-bold text-to-accent">{score.us}</td>
                      </tr>
                      <tr className="border-t border-to-divider">
                        <td className="py-1.5 pr-2 font-semibold text-to-text">{teamAbbrev(game.opponent)}</td>
                        {quarterScores.map((q) => (
                          <td key={q.quarter} className="px-1 py-1.5 text-right text-to-text2">
                            {q.opponent}
                          </td>
                        ))}
                        <td className="px-1 py-1.5 text-right font-bold text-to-text">{score.opponent}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="rounded-to-xl border border-to-border bg-to-surface p-3.5">
              <span className="to-data mb-2 block text-[9px] tracking-[0.12em] text-to-textDisabled">BOX-SCORE</span>
              {boxScore.length === 0 ? (
                <p className="text-xs text-to-text3">Noch keine Einzelspieler-Stats erfasst.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="text-to-text3">
                        <th className="sticky left-0 z-10 border-r border-to-divider bg-to-surface py-1 pr-2 font-semibold">Spieler</th>
                        <th className="px-1 py-1 text-right font-semibold">Pkt</th>
                        <th className="px-1 py-1 text-right font-semibold">2P</th>
                        <th className="px-1 py-1 text-right font-semibold">2P%</th>
                        <th className="px-1 py-1 text-right font-semibold">3P</th>
                        <th className="px-1 py-1 text-right font-semibold">3P%</th>
                        <th className="px-1 py-1 text-right font-semibold">FW</th>
                        <th className="px-1 py-1 text-right font-semibold">FW%</th>
                        <th className="px-1 py-1 text-right font-semibold">Reb</th>
                        <th className="px-1 py-1 text-right font-semibold">Ast</th>
                        <th className="px-1 py-1 text-right font-semibold">Stl</th>
                        <th className="px-1 py-1 text-right font-semibold">Blk</th>
                        <th className="px-1 py-1 text-right font-semibold">TO</th>
                        <th className="pl-1 py-1 text-right font-semibold">PF</th>
                      </tr>
                    </thead>
                    <tbody>
                      {boxScore.map((b) => {
                        const p = playersById.get(b.playerId);
                        return (
                          <tr key={b.playerId} className="border-t border-to-divider">
                            <td className="sticky left-0 z-10 border-r border-to-divider bg-to-surface py-1.5 pr-2 font-semibold text-to-text">
                              <div className="flex items-center gap-2">
                                {p && <Photo player={p} size={20} />}
                                {p?.name ?? 'Unbekannt'}
                              </div>
                            </td>
                            <td className="px-1 py-1.5 text-right font-bold text-to-text">{b.points}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">
                              {b.fg2m}/{b.fg2a}
                            </td>
                            <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(b.fg2m, b.fg2a)}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">
                              {b.fg3m}/{b.fg3a}
                            </td>
                            <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(b.fg3m, b.fg3a)}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">
                              {b.ftm}/{b.fta}
                            </td>
                            <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(b.ftm, b.fta)}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">{b.rebounds}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">{b.assists}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">{b.steals}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">{b.blocks}</td>
                            <td className="px-1 py-1.5 text-right text-to-text2">{b.turnovers}</td>
                            <td className="py-1.5 pl-1 text-right text-to-text2">{b.fouls}</td>
                          </tr>
                        );
                      })}
                      <tr className="border-t border-to-divider">
                        <td className="sticky left-0 z-10 border-r border-to-divider bg-to-surface py-1.5 pr-2 font-bold text-to-text">Gesamt</td>
                        <td className="px-1 py-1.5 text-right font-bold text-to-text">{totals.points}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">
                          {totals.fg2m}/{totals.fg2a}
                        </td>
                        <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(totals.fg2m, totals.fg2a)}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">
                          {totals.fg3m}/{totals.fg3a}
                        </td>
                        <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(totals.fg3m, totals.fg3a)}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">
                          {totals.ftm}/{totals.fta}
                        </td>
                        <td className="px-1 py-1.5 text-right text-to-textDisabled">{fgPct(totals.ftm, totals.fta)}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">{totals.rebounds}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">{totals.assists}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">{totals.steals}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">{totals.blocks}</td>
                        <td className="px-1 py-1.5 text-right text-to-text2">{totals.turnovers}</td>
                        <td className="py-1.5 pl-1 text-right text-to-text2">{totals.fouls}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
