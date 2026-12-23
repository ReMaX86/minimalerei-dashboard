import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorNote } from '../components/ErrorNote';
import { useTipoffLoader } from '../hooks/useTipoffLoader';
import { TrainingCard } from '../components/TrainingCard';
import { AbsenceCard } from '../components/AbsenceCard';
import { TeamBoard } from '../components/TeamBoard';
import { PushNotificationCard } from '../components/PushNotificationCard';
import { IconChevronRight } from '../components/NavIcons';
import { StartHeader } from '../components/StartHeader';
import { NextGameCard } from '../components/NextGameCard';
import { LastResultCard } from '../components/LastResultCard';
import { TeamCashCard } from '../components/TeamCashCard';
import { OfficiatingDutyCard } from '../components/OfficiatingDutyCard';
import { usePushStatus } from '../hooks/usePushStatus';
import { fmtEuro, hasKickedOff } from '../lib/format';
import { nextTrainingOccurrences } from '../lib/trainingSchedule';
import { computeReminders, type ReminderItem } from '../lib/reminders';
import { pendingWasherFor } from '../lib/trikots';
import { computeBoxScore } from '../lib/gameStats';
import { ANNOUNCEMENT_KIND_LABELS, isAnnouncementOpen, sortAnnouncements } from '../lib/announcements';
import {
  STAT_POINT_VALUES,
  type Announcement,
  type AnnouncementKind,
  type AnnouncementReadRow,
  type CarpoolClaim,
  type CarpoolOffer,
  type DeclineReason,
  type Game,
  type GameSquadRow,
  type GameStatEvent,
  type OfficiatingGame,
  type OfficiatingTask,
  type Player,
  type PlayerAbsence,
  type ReminderSettings,
  type SquadConfirmation,
  type StatType,
  type Training,
  type TrainingOverride,
  type TrikotSet,
  type TrikotWashLogRow
} from '../types/database';

// Lokales Datum, NICHT new Date().toISOString().slice(0,10) (das ist UTC —
// würde in den ersten ein bis zwei Stunden nach Mitternacht fälschlich noch
// den Vortag liefern, z. B. den heutigen Spieltag verfehlen).
function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface DashboardData {
  nextGame: Game | null;
  playerInSquad: boolean | null;
  myConfirmation: SquadConfirmation | null;
  myDeclineReason: DeclineReason | null;
  myDeclineNote: string | null;
  playerNextTask: (OfficiatingTask & { officiating_games: OfficiatingGame }) | null;
  // Alle Rollen, die UNSER Team für playerNextTask.officiating_games stellt
  // (inkl. der eigenen) — für den Block "MIT DIR AM TISCH" auf der Karte
  // "Dein Kampfgericht-Einsatz" (siehe elements/05-kampfgericht/PROMPT.md).
  playerNextTaskTeammates: OfficiatingTask[];
  trikotSets: TrikotSet[];
  trikotWashLog: TrikotWashLogRow[];
  players: Record<string, Player>;
  announcements: Announcement[];
  // Für die aktuelle Sitzung sichtbare announcement_reads — bei einem
  // Spieler nur die eigenen Zeilen, beim Trainer alle (RLS), bei einem
  // Betrachter keine (siehe Kommentar bei isOpenForViewer unten).
  announcementReads: AnnouncementReadRow[];
  activePlayerCount: number;
  carpoolOffers: CarpoolOffer[];
  carpoolClaims: CarpoolClaim[];
  absencesOverview: PlayerAbsence[];
  lastResult: Game | null;
  lastResultInSquad: boolean | null;
  lastResultTracked: boolean;
  lastResultMyBoxScore: { points: number; rebounds: number; assists: number } | null;
  recentResults: Game[];
  squadCount: number | null;
  declinedNames: string[];
  reminders: ReminderItem[];
  activeStatsHolder: string | null;
  // Ob überhaupt schon (irgendwann) getrackt wurde, unabhängig davon, ob der
  // Heartbeat gerade frisch ist — siehe NextGameCard.tsx: die Live-Ansicht
  // soll stehen bleiben, auch wenn der Tracker kurz die App in den
  // Hintergrund legt (Heartbeat dann >30s alt, activeStatsHolder also null),
  // vor allem vor der offiziellen Anpfiffzeit, wo sonst gar kein anderes
  // Signal mehr übrig bliebe, das "live" auf true hält.
  hasTrackingSession: boolean;
  lastScoreEvent: { team: 'us' | 'opponent'; playerId: string | null; playerName: string | null; points: number } | null;
  liveScore: { us: number; opponent: number } | null;
  liveQuarter: number | null;
  teamCash: { balance: number; deltaThisMonth: number; sparkline: number[] } | null;
  openFinesTotal: number;
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 1 0-12 0c0 7-2.5 8-2.5 8h17S18 15 18 8zM10.5 20a2 2 0 0 0 3 0" />
    </svg>
  );
}
function AnnouncementCheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

// "MARC REWALD · HEUTE 18:40" für heute, "MARC REWALD · 20.09." ohne
// Uhrzeit für ältere Meldungen (Element 22 §7, Vorlage 10-startseite.png).
function announcementMetaTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `HEUTE ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + '.';
}

function announcementDotClass(kind: AnnouncementKind): string {
  return kind === 'dringend' ? 'bg-to-danger' : kind === 'wichtig' ? 'bg-to-accent' : 'bg-to-line';
}
function announcementKindTextClass(kind: AnnouncementKind): string {
  return kind === 'dringend' ? 'text-to-dangerText' : kind === 'wichtig' ? 'text-to-accent' : 'text-to-text3';
}
function announcementRowToneClass(kind: AnnouncementKind): string {
  return kind === 'dringend' ? 'bg-to-dangerSoft/60' : kind === 'wichtig' ? 'bg-to-accentWash' : '';
}
function announcementCheckButtonClass(kind: AnnouncementKind): string {
  if (kind === 'dringend') return 'border-to-danger/40 bg-to-dangerSoft text-to-dangerText';
  if (kind === 'wichtig') return 'border-to-borderMatchday bg-to-accentSoft text-to-accent';
  return 'border-to-line text-to-text3';
}

export function Dashboard() {
  const { role, player, isAdmin, activeTeamId } = useAuth();
  const { flags } = useFeatureFlags();
  const { status: pushStatus, refresh: refreshPushStatus } = usePushStatus();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [absenceVersion, setAbsenceVersion] = useState(0);
  const [trainingVersion, setTrainingVersion] = useState(0);
  const [squadResponseVersion, setSquadResponseVersion] = useState(0);
  const [resultVersion, setResultVersion] = useState(0);
  // Trainer/Captains (ohne Betrachter) — Sichtbarkeits-Gate für die
  // Kampfgericht- und Abwesend-Abschnitte im Team-Board unten (siehe
  // docs/design/tipoff-design/elements/07-teaminfos/PROMPT.md "Sichtbarkeit").
  const showTeamLocked = isAdmin || !!player?.is_captain || !!player?.is_co_captain;
  // Same audience as showTeamLocked, zusätzlich hinter dem Feature-Flag —
  // knowing who's away is squad-planning info, which is outside a
  // Betrachter's original spielplan/Kampfgericht-only scope.
  const showAbsencesOverview = showTeamLocked && flags.absences;

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!activeTeamId) return;
      setError(null);
      const today = localTodayIso();

      const [gameRes, trikotRes, trikotWashRes, playersRes, announcementsRes, announcementReadsRes] = await Promise.all([
        supabase
          .from('games')
          .select('*')
          .eq('team_id', activeTeamId)
          .gte('game_date', today)
          .is('stats_finalized_at', null)
          .order('game_date')
          .order('game_time')
          .limit(1)
          .maybeSingle(),
        supabase.from('trikot_sets').select('*').eq('team_id', activeTeamId).order('id'),
        supabase.from('trikot_wash_log').select('*').eq('team_id', activeTeamId),
        supabase.from('players').select('*').eq('team_id', activeTeamId).eq('is_active', true),
        flags.announcements
          ? supabase.from('announcements').select('*').eq('team_id', activeTeamId).order('created_at', { ascending: false }).limit(20)
          : Promise.resolve({ data: [] as Announcement[], error: null }),
        flags.announcements
          ? supabase.from('announcement_reads').select('*').eq('team_id', activeTeamId)
          : Promise.resolve({ data: [] as AnnouncementReadRow[], error: null })
      ]);
      const trikotWashLog = (trikotWashRes.data as TrikotWashLogRow[]) ?? [];

      let playerNextTask: DashboardData['playerNextTask'] = null;
      let playerNextTaskTeammates: DashboardData['playerNextTaskTeammates'] = [];
      let playerInSquad: DashboardData['playerInSquad'] = null;
      let myConfirmation: DashboardData['myConfirmation'] = null;
      let carpoolOffers: CarpoolOffer[] = [];
      let carpoolClaims: CarpoolClaim[] = [];
      let declinedNames: string[] = [];

      const nextGame = gameRes.data as Game | null;
      const playersById: Record<string, Player> = {};
      (playersRes.data as Player[] | null)?.forEach((p) => (playersById[p.id] = p));

      if (isAdmin && nextGame?.squad_decline_pending) {
        const { data: declinedRows } = await supabase
          .from('game_squad')
          .select('player_id')
          .eq('game_id', nextGame.id)
          .eq('confirmation', 'declined');
        declinedNames = ((declinedRows as { player_id: string }[] | null) ?? [])
          .map((r) => playersById[r.player_id]?.name)
          .filter((n): n is string => !!n);
      }

      if (flags.carpool && nextGame && !nextGame.is_home) {
        const [offersRes, claimsRes] = await Promise.all([
          supabase.from('carpool_offers').select('*').eq('game_id', nextGame.id),
          supabase.from('carpool_claims').select('*').eq('game_id', nextGame.id)
        ]);
        carpoolOffers = (offersRes.data as CarpoolOffer[]) ?? [];
        carpoolClaims = (claimsRes.data as CarpoolClaim[]) ?? [];
      }

      // Kader-Status-Kachel ("Nominiert X/12") — dieselbe game_squad-Tabelle,
      // die die Kader-Übersicht auf der Spiele-Seite schon breiter (nicht
      // nur die eigene Zeile) liest; hier nur gezählt statt einzeln gelistet.
      let squadCount: number | null = null;
      if (nextGame?.squad_published) {
        const { data: squadRows } = await supabase
          .from('game_squad')
          .select('is_selected')
          .eq('game_id', nextGame.id);
        squadCount = ((squadRows as { is_selected: boolean }[] | null) ?? []).filter((r) => r.is_selected).length;
      }

      let myDeclineReason: DashboardData['myDeclineReason'] = null;
      let myDeclineNote: DashboardData['myDeclineNote'] = null;
      if (role === 'player' && player && nextGame?.squad_published) {
        const { data: squadRow } = await supabase
          .from('game_squad')
          .select('is_selected, confirmation, decline_reason, decline_note')
          .eq('game_id', nextGame.id)
          .eq('player_id', player.id)
          .maybeSingle();
        // Wichtig: myConfirmation NICHT hinter is_selected verstecken — eine
        // Absage setzt is_selected bewusst auf false (respond_to_squad()),
        // sonst wäre "abgesagt" von der Karte aus nicht mehr von "nie
        // nominiert" zu unterscheiden (beides würde sonst als null/"nicht im
        // Kader" ankommen, siehe NextGameCard.tsx).
        const row = squadRow as { is_selected: boolean; confirmation: SquadConfirmation; decline_reason: DeclineReason | null; decline_note: string | null } | null;
        playerInSquad = row?.is_selected ?? false;
        myConfirmation = row?.confirmation ?? null;
        myDeclineReason = row?.decline_reason ?? null;
        myDeclineNote = row?.decline_note ?? null;
      }

      let myOfficiatingCount = 0;
      if (role === 'player' && player) {
        const { data: taskRows, error: taskErr } = await supabase
          .from('officiating_tasks')
          .select('*')
          .eq('assigned_player_id', player.id);
        if (taskErr) {
          console.error('officiating_tasks fetch failed', taskErr);
        } else {
          myOfficiatingCount = (taskRows as OfficiatingTask[] | null)?.length ?? 0;
          if (taskRows && taskRows.length > 0) {
            const gameIds = [...new Set((taskRows as OfficiatingTask[]).map((t) => t.officiating_game_id))];
            const { data: gameRows, error: gamesErr } = await supabase
              .from('officiating_games')
              .select('*')
              .in('id', gameIds)
              .gte('game_date', today)
              .order('game_date');
            if (gamesErr) {
              console.error('officiating_games fetch failed', gamesErr);
            } else if (gameRows && gameRows.length > 0) {
              const soonestGame = gameRows[0] as OfficiatingGame;
              const task = (taskRows as OfficiatingTask[]).find((t) => t.officiating_game_id === soonestGame.id);
              if (task) {
                playerNextTask = { ...task, officiating_games: soonestGame };
                // Alle Rollen, die WIR für diesen Termin stellen (nicht nur
                // die eigene) — für "MIT DIR AM TISCH" auf der Kampfgericht-
                // Karte. officiating_tasks enthält laut OfficiatingAdmin.tsx
                // ohnehin nur Rollen, die unser Team übernimmt (siehe dort
                // "Bitte mindestens eine Aufgabe auswählen, die wir stellen
                // müssen") — Rollen anderer Teams tauchen hier nie auf.
                const { data: teammateRows, error: teammatesErr } = await supabase
                  .from('officiating_tasks')
                  .select('*')
                  .eq('officiating_game_id', soonestGame.id);
                if (teammatesErr) {
                  console.error('officiating_tasks (teammates) fetch failed', teammatesErr);
                } else {
                  playerNextTaskTeammates = (teammateRows as OfficiatingTask[]) ?? [];
                }
              }
            }
          }
        }
      }

      // "Für dich zu erledigen": bündelt Kader-Zusage, Training-Zusage und
      // Kampfgericht-Mindesteinsätze in einer Erinnerung auf der Startseite
      // (Admin -> Funktionen -> Erinnerungen legt die Fristen fest). Reine
      // Spieler-Sicht — für Trainer/Betrachter irrelevant.
      let reminders: ReminderItem[] = [];
      if (role === 'player' && player) {
        const { data: settingsRow } = await supabase.from('reminder_settings').select('*').limit(1).maybeSingle();
        const settings = settingsRow as ReminderSettings | null;

        if (flags.reminders && settings) {
          let hasOpenFutureOfficiatingSlot = false;
          if (flags.officiating && !player.officiating_exempt && myOfficiatingCount < settings.officiating_season_min) {
            const { data: futureGames } = await supabase.from('officiating_games').select('id').gte('game_date', today);
            const futureGameIds = ((futureGames as { id: string }[] | null) ?? []).map((g) => g.id);
            if (futureGameIds.length > 0) {
              const { data: openTasks } = await supabase
                .from('officiating_tasks')
                .select('id')
                .in('officiating_game_id', futureGameIds)
                .is('assigned_player_id', null)
                .limit(1);
              hasOpenFutureOfficiatingSlot = ((openTasks as { id: string }[] | null) ?? []).length > 0;
            }
          }

          let trainingReminder: Parameters<typeof computeReminders>[3] = null;
          const [{ data: trainingRows }, { data: overrideRows }] = await Promise.all([
            supabase.from('trainings').select('*').eq('team_id', activeTeamId),
            supabase.from('training_overrides').select('*').eq('team_id', activeTeamId).gte('end_date', today)
          ]);
          const nextOcc = nextTrainingOccurrences(
            (trainingRows as Training[]) ?? [],
            1,
            new Date(),
            (overrideRows as TrainingOverride[]) ?? []
          )[0];
          if (nextOcc) {
            // training_rsvps hat keine `id`-Spalte (zusammengesetzter Primary
            // Key aus training_id/session_date/player_id) — .select('id')
            // schlägt serverseitig fehl und rsvpRow bleibt sonst stumm immer
            // null, egal ob schon geantwortet wurde.
            const { data: rsvpRow, error: rsvpErr } = await supabase
              .from('training_rsvps')
              .select('is_attending')
              .eq('training_id', nextOcc.training.id)
              .eq('session_date', nextOcc.date)
              .eq('player_id', player.id)
              .maybeSingle();
            if (rsvpErr) console.error('training_rsvps fetch failed', rsvpErr);
            let onAbsence = false;
            if (flags.absences) {
              const { data: absenceRow } = await supabase
                .from('player_absences')
                .select('id')
                .eq('player_id', player.id)
                .lte('start_date', nextOcc.date)
                .gte('end_date', nextOcc.date)
                .maybeSingle();
              onAbsence = !!absenceRow;
            }
            trainingReminder = { date: nextOcc.date, hasResponded: !!rsvpRow, onAbsence };
          }

          // Trikot-Übergabe: erst ab Anpfiff relevant (vorher zeigt die
          // Trikots-Seite den Vorschlag nur informativ ohne Bestätigen-
          // Button an — die Übergabe passiert real erst nach dem Spiel in
          // der Kabine) — danach so lange, bis sie bestätigt wurde, auch
          // rückwirkend fürs zuletzt gespielte Spiel.
          let trikotReminder: Parameters<typeof computeReminders>[5] = null;
          {
            const washLog = trikotWashLog;
            const allPlayers = Object.values(playersById);

            if (nextGame && hasKickedOff(nextGame.game_date, nextGame.game_time)) {
              const { data: squadRows } = await supabase.from('game_squad').select('*').eq('game_id', nextGame.id);
              const pending = pendingWasherFor(nextGame, (squadRows as GameSquadRow[]) ?? [], allPlayers, washLog);
              if (pending?.player.id === player.id) {
                trikotReminder = { pending: true, opponent: nextGame.opponent };
              }
            }

            if (!trikotReminder) {
              // <= statt < today: seit die "Nächstes Spiel"-Abfrage bereits
              // abgeschlossene Spiele ausschließt (siehe gameRes oben), fällt
              // ein heute abgeschlossenes Spiel sonst durchs Raster und die
              // Trikot-Erinnerung würde erst ab morgen greifen.
              const { data: pastGameRow } = await supabase
                .from('games')
                .select('*')
                .eq('team_id', activeTeamId)
                .lte('game_date', today)
                .order('game_date', { ascending: false })
                .limit(1)
                .maybeSingle();
              const pastGame = pastGameRow as Game | null;
              // Ohne diese Prüfung würde ein heute noch nicht begonnenes
              // Spiel (nextGame oben deshalb bewusst übersprungen) über die
              // <=today-Abfrage hier trotzdem wieder mit reinrutschen — der
              // Anpfiff-Check muss also auch hier gelten, nicht nur oben.
              if (pastGame && hasKickedOff(pastGame.game_date, pastGame.game_time)) {
                const { data: pastSquadRows } = await supabase.from('game_squad').select('*').eq('game_id', pastGame.id);
                const pending = pendingWasherFor(pastGame, (pastSquadRows as GameSquadRow[]) ?? [], allPlayers, washLog);
                if (pending?.player.id === player.id) {
                  trikotReminder = { pending: true, opponent: pastGame.opponent };
                }
              }
            }
          }

          reminders = computeReminders(
            new Date(),
            settings,
            nextGame
              ? {
                  published: nextGame.squad_published,
                  inSquad: !!playerInSquad,
                  confirmation: myConfirmation,
                  gameDate: nextGame.game_date,
                  opponent: nextGame.opponent
                }
              : null,
            trainingReminder,
            flags.officiating
              ? { exempt: player.officiating_exempt, count: myOfficiatingCount, hasOpenFutureSlot: hasOpenFutureOfficiatingSlot }
              : null,
            flags.kits ? trikotReminder : null
          );
        }
      }

      let absencesOverview: PlayerAbsence[] = [];
      if (showAbsencesOverview) {
        const { data: absenceRows } = await supabase
          .from('player_absences')
          .select('*')
          .eq('team_id', activeTeamId)
          .gte('end_date', today)
          .order('start_date')
          .limit(10);
        absencesOverview = (absenceRows as PlayerAbsence[]) ?? [];
      }

      // "Wer trackt gerade" fürs nächste Spiel: nur relevant, wenn es überhaupt
      // trackbar ist (Datum erreicht, noch nicht abgeschlossen) — Alter des
      // Herzschlags wie im weichen Lock selbst behandelt (siehe
      // claim_stat_session in Migration 0028): über 30s Funkstille zählt als
      // "trackt gerade niemand mehr", sonst würde ein verlassener Tracker
      // (Browser einfach zugemacht statt sauber verlassen) die Übernahme-
      // Kachel dauerhaft an Stelle des großen Start-Buttons anzeigen.
      let activeStatsHolder: string | null = null;
      let hasTrackingSession = false;
      let lastScoreEvent: DashboardData['lastScoreEvent'] = null;
      let liveScore: DashboardData['liveScore'] = null;
      let liveQuarter: number | null = null;
      if (flags.stats && nextGame && !nextGame.stats_finalized_at && nextGame.game_date <= today) {
        const { data: sessionRow } = await supabase
          .from('game_stat_sessions')
          .select('holder_name, last_heartbeat')
          .eq('game_id', nextGame.id)
          .maybeSingle();
        hasTrackingSession = !!sessionRow;
        if (sessionRow && Date.now() - new Date(sessionRow.last_heartbeat).getTime() < 30_000) {
          activeStatsHolder = sessionRow.holder_name;
        }

        // Letzte Punktaktion fürs Live-Score-Board: nur wurfrelevante Events
        // (Rebounds, Fouls etc. sollen den "wer hat zuletzt getroffen"-Stand
        // nicht überschreiben), jüngstes zuerst.
        const { data: lastScoreRow } = await supabase
          .from('game_stat_events')
          .select('team, player_id, stat_type, quarter')
          .eq('game_id', nextGame.id)
          .in('stat_type', ['fg2_made', 'fg3_made', 'ft_made'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (lastScoreRow) {
          lastScoreEvent = {
            team: lastScoreRow.team as 'us' | 'opponent',
            playerId: lastScoreRow.player_id,
            playerName: lastScoreRow.player_id ? (playersById[lastScoreRow.player_id]?.name ?? null) : null,
            points: STAT_POINT_VALUES[lastScoreRow.stat_type as StatType] ?? 0
          };
          liveQuarter = lastScoreRow.quarter;
        }

        // Live-Anzeigetafel (Karte "Nächstes Spiel"): games.final_score_us/
        // -opponent werden erst bei Spielende gesetzt (siehe
        // GameStatsTracker.tsx), während der Übertragung selbst gibt es nur
        // die einzelnen game_stat_events — deshalb hier genau wie
        // myTotalPoints oben direkt aus den wurfrelevanten Events aufsummiert.
        // Bewusst NICHT an activeStatsHolder gekoppelt: der Stand soll
        // stehen bleiben, auch wenn der Tracker kurz die App schließt oder
        // die Verbindung verliert (Heartbeat wird dann >30s alt) — erst ein
        // abgeschlossenes Spiel (stats_finalized_at) beendet die Anzeige.
        const { data: scoreRows } = await supabase
          .from('game_stat_events')
          .select('team, stat_type')
          .eq('game_id', nextGame.id)
          .in('stat_type', ['fg2_made', 'fg3_made', 'ft_made']);
        const totals = { us: 0, opponent: 0 };
        ((scoreRows as { team: 'us' | 'opponent'; stat_type: StatType }[] | null) ?? []).forEach((r) => {
          totals[r.team] += STAT_POINT_VALUES[r.stat_type] ?? 0;
        });
        liveScore = totals;
      }

      // Karte "Letztes Ergebnis": IMMER das zuletzt angepfiffene Spiel, auch
      // ohne Endstand (siehe elements/03-letztes-ergebnis/PROMPT.md) — anders
      // als vorher (das nur das letzte FINALISIERTE Spiel fand, siehe unten
      // bei recentResults) — deshalb ein paar Kandidaten laden (falls das
      // jüngste Spiel per Datum von heute noch gar nicht angepfiffen ist) und
      // client-seitig den ersten mit erreichtem Anpfiff nehmen.
      let lastResult: Game | null = null;
      let lastResultInSquad: DashboardData['lastResultInSquad'] = null;
      let lastResultTracked = false;
      let lastResultMyBoxScore: DashboardData['lastResultMyBoxScore'] = null;
      let recentResults: Game[] = [];
      if (flags.stats) {
        const { data: candidateRows } = await supabase
          .from('games')
          .select('*')
          .eq('team_id', activeTeamId)
          .lte('game_date', today)
          .order('game_date', { ascending: false })
          .order('game_time', { ascending: false })
          .limit(3);
        // Ein bereits finalisiertes Spiel zählt IMMER als "gespielt", auch
        // wenn die geplante Anpfiffzeit (nur ein Richtwert) noch nicht
        // erreicht ist — sonst verschwindet ein Ergebnis, das früher als
        // geplant getrackt und beendet wurde, hinter einem älteren Spiel
        // (derselbe Fehler wie vorher bei der Live-Anzeige in
        // NextGameCard.tsx: die geplante Uhrzeit ist kein verlässliches
        // "das Spiel läuft/ist vorbei"-Signal).
        //
        // g.id !== nextGame?.id: solange das gerade live getrackte Spiel
        // (oben als NextGameCard sichtbar) noch nicht finalisiert ist, soll
        // es NICHT zusätzlich hier als "Letztes Spiel" auftauchen (sonst
        // steht dasselbe Spiel doppelt auf der Startseite) — der
        // Live-Zwischenstand landet trotzdem schon vorab in
        // final_score_us/opponent (siehe update_final_score() in
        // 0028_game_stats_tracking.sql), macht hasScore hier also fälschlich
        // true. Ein kickedOff-aber-nie-getracktes ÄLTERES Spiel (nicht
        // nextGame) soll weiterhin ohne Endstand als "OFFEN" erscheinen.
        lastResult =
          ((candidateRows as Game[] | null) ?? []).find(
            (g) => g.stats_finalized_at || (g.id !== nextGame?.id && hasKickedOff(g.game_date, g.game_time))
          ) ?? null;

        // Für "Letzte 5"/Serie: die letzten fünf Spiele mit EINGETRAGENEM
        // Endstand — unabhängig vom obigen lastResult (das auch ohne
        // Endstand gesetzt sein kann, siehe "noresult"-Zustand; ein Spiel
        // ohne Endstand zählt für die Serie laut Vorgabe nicht mit).
        const { data: recentRows } = await supabase
          .from('games')
          .select('*')
          .eq('team_id', activeTeamId)
          .not('stats_finalized_at', 'is', null)
          .order('game_date', { ascending: false })
          .limit(5);
        recentResults = (recentRows as Game[]) ?? [];

        if (lastResult) {
          // Nur die drei Felder, die computeBoxScore() tatsächlich liest
          // (siehe gameStats.ts) — quarter/id/etc. sind für die Aggregation
          // irrelevant, der Cast spiegelt genau das.
          const { data: eventRows } = await supabase
            .from('game_stat_events')
            .select('team, player_id, stat_type')
            .eq('game_id', lastResult.id);
          const events = (eventRows ?? []) as unknown as GameStatEvent[];
          lastResultTracked = events.length > 0;

          if (role === 'player' && player) {
            const { data: squadRow } = await supabase
              .from('game_squad')
              .select('is_selected')
              .eq('game_id', lastResult.id)
              .eq('player_id', player.id)
              .maybeSingle();
            lastResultInSquad = squadRow?.is_selected ?? false;

            if (lastResultTracked) {
              const myRow = computeBoxScore(events).find((b) => b.playerId === player.id);
              lastResultMyBoxScore = myRow
                ? { points: myRow.points, rebounds: myRow.rebounds, assists: myRow.assists }
                : null;
            }
          }
        }
      }

      // Karte "Mannschaftskasse": Kassenstand ist einfach die Summe aller
      // Buchungen (Einnahme + / Ausgabe -), kein eigenes Saldo-Feld nötig.
      // Die Sparkline zeigt den kumulierten Stand am Ende jedes der letzten
      // 6 Monate (inkl. laufendem) statt pro Buchung, damit der Verlauf
      // nicht von der reinen Buchungsfrequenz abhängt.
      let teamCash: DashboardData['teamCash'] = null;
      if (flags.team_cash) {
        const { data: cashRows } = await supabase
          .from('team_cash_transactions')
          .select('booked_on, type, amount')
          .eq('team_id', activeTeamId)
          .order('booked_on', { ascending: true });
        const rows = (cashRows as { booked_on: string; type: 'income' | 'expense'; amount: number }[] | null) ?? [];
        const signedAmount = (r: { type: 'income' | 'expense'; amount: number }) =>
          r.type === 'income' ? Number(r.amount) : -Number(r.amount);

        const balance = rows.reduce((sum, r) => sum + signedAmount(r), 0);

        const now = new Date();
        const monthStartIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
        const deltaThisMonth = rows.filter((r) => r.booked_on >= monthStartIso).reduce((sum, r) => sum + signedAmount(r), 0);

        const monthEndsIso: string[] = [];
        for (let i = 5; i >= 0; i--) {
          const d = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
          monthEndsIso.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
        }
        let running = 0;
        let rowIdx = 0;
        const sparkline = monthEndsIso.map((monthEndIso) => {
          while (rowIdx < rows.length && rows[rowIdx].booked_on < monthEndIso) {
            running += signedAmount(rows[rowIdx]);
            rowIdx++;
          }
          return running;
        });

        teamCash = { balance, deltaThisMonth, sparkline };
      }

      // Banner "Offene Strafen": nur für Spieler, nur ihre eigenen offenen
      // (noch nicht bezahlten) Strafen — siehe fine_assignments.paid_at in
      // Migration 0103.
      let openFinesTotal = 0;
      if (flags.fines && role === 'player' && player?.id) {
        const { data: openFineRows } = await supabase
          .from('fine_assignments')
          .select('amount')
          .eq('player_id', player.id)
          .is('paid_at', null);
        openFinesTotal = ((openFineRows as { amount: number }[] | null) ?? []).reduce((sum, r) => sum + Number(r.amount), 0);
      }

      if (cancelled) return;

      if (gameRes.error || trikotRes.error || trikotWashRes.error) {
        setError('Fehler beim Laden der Startseite.');
        return;
      }

      setData({
        nextGame: nextGame ?? null,
        playerInSquad,
        myConfirmation,
        myDeclineReason,
        myDeclineNote,
        playerNextTask,
        playerNextTaskTeammates,
        trikotSets: (trikotRes.data as TrikotSet[]) ?? [],
        trikotWashLog,
        players: playersById,
        announcements: (announcementsRes.data as Announcement[]) ?? [],
        announcementReads: (announcementReadsRes.data as AnnouncementReadRow[]) ?? [],
        activePlayerCount: ((playersRes.data as Player[] | null) ?? []).length,
        carpoolOffers,
        carpoolClaims,
        absencesOverview,
        lastResult,
        lastResultInSquad,
        lastResultTracked,
        lastResultMyBoxScore,
        recentResults,
        squadCount,
        reminders,
        declinedNames,
        activeStatsHolder,
        hasTrackingSession,
        lastScoreEvent,
        liveScore,
        liveQuarter,
        teamCash,
        openFinesTotal
      });
    }

    load().catch(() => !cancelled && setError('Fehler beim Laden der Startseite.'));
    return () => {
      cancelled = true;
    };
  }, [
    role,
    player,
    isAdmin,
    activeTeamId,
    flags.announcements,
    flags.carpool,
    flags.absences,
    flags.stats,
    flags.officiating,
    flags.kits,
    flags.reminders,
    flags.team_cash,
    flags.fines,
    absenceVersion,
    trainingVersion,
    squadResponseVersion,
    resultVersion
  ]);

  // Live-Anzeigetafel fürs laufende Spiel: der große Initial-Load oben läuft
  // nur einmal beim Öffnen der Seite, ein bereits geöffnetes Dashboard würde
  // also nie mitbekommen, wenn währenddessen wer anders zu tracken anfängt
  // (live so aufgefallen — "erst nach mehrmaligem Neuladen sichtbar"). Fragt
  // deshalb bewusst nur die zwei kleinen, dafür relevanten Felder erneut ab
  // (nicht den kompletten load() mit seinen ~10 Abfragen) — automatisch alle
  // 15s (wie der Herzschlag im Tracker selbst) und sofort, sobald die Seite
  // wieder sichtbar wird, plus ein manueller Button für "jetzt sofort".
  const today = localTodayIso();
  const nextGameIsLive = !!(data?.nextGame && flags.stats && !data.nextGame.stats_finalized_at && data.nextGame.game_date <= today);
  const [refreshingLive, setRefreshingLive] = useState(false);
  // "Korrigiert"-Hinweis am Live-Ticker (Element 26 §5, Rückfrage 5): ein
  // nachträglich geänderter/gelöschter Eintrag setzt games.stats_corrected_at
  // (Migration 0079) — ein neu erfasster Treffer (reines INSERT) NICHT. Der
  // erste Poll initialisiert nur den Vergleichswert, zeigt aber noch keinen
  // Hinweis (sonst würde ein alter, längst bekannter Korrektur-Zeitstempel
  // beim Öffnen der Seite fälschlich aufblitzen).
  const [correctedBadge, setCorrectedBadge] = useState(false);
  const lastSeenCorrectedAtRef = useRef<string | null | undefined>(undefined);
  const correctedBadgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshLiveScoreInner = useCallback(async (gameId: string) => {
    const [gameRes, sessionRes, lastScoreRes] = await Promise.all([
      supabase.from('games').select('final_score_us, final_score_opponent, stats_finalized_at, stats_corrected_at').eq('id', gameId).maybeSingle(),
      supabase.from('game_stat_sessions').select('holder_name, last_heartbeat').eq('game_id', gameId).maybeSingle(),
      supabase
        .from('game_stat_events')
        .select('team, player_id, stat_type, quarter, players(name)')
        .eq('game_id', gameId)
        .in('stat_type', ['fg2_made', 'fg3_made', 'ft_made'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    ]);
    const hasTrackingSession = !!sessionRes.data;
    const holder =
      sessionRes.data && Date.now() - new Date(sessionRes.data.last_heartbeat).getTime() < 30_000
        ? sessionRes.data.holder_name
        : null;
    const lastScoreEvent: DashboardData['lastScoreEvent'] = lastScoreRes.data
      ? {
          team: lastScoreRes.data.team as 'us' | 'opponent',
          playerId: lastScoreRes.data.player_id,
          playerName: (lastScoreRes.data.players as unknown as { name: string } | null)?.name ?? null,
          points: STAT_POINT_VALUES[lastScoreRes.data.stat_type as StatType] ?? 0
        }
      : null;
    const liveQuarter = lastScoreRes.data?.quarter ?? null;
    // Live-Score wie im initialen Load (siehe dort) bewusst NICHT an holder
    // gekoppelt — der Stand soll stehen bleiben, auch wenn der Tracker kurz
    // die App schließt (Heartbeat wird dann >30s alt und holder damit null).
    const { data: scoreRows } = await supabase
      .from('game_stat_events')
      .select('team, stat_type')
      .eq('game_id', gameId)
      .in('stat_type', ['fg2_made', 'fg3_made', 'ft_made']);
    const totals = { us: 0, opponent: 0 };
    ((scoreRows as { team: 'us' | 'opponent'; stat_type: StatType }[] | null) ?? []).forEach((r) => {
      totals[r.team] += STAT_POINT_VALUES[r.stat_type] ?? 0;
    });
    const liveScore: DashboardData['liveScore'] = totals;

    const correctedAt = gameRes.data?.stats_corrected_at ?? null;
    if (lastSeenCorrectedAtRef.current === undefined) {
      // Erster Poll: nur merken, noch nicht anzeigen (siehe Kommentar oben).
      lastSeenCorrectedAtRef.current = correctedAt;
    } else if (correctedAt && correctedAt !== lastSeenCorrectedAtRef.current) {
      lastSeenCorrectedAtRef.current = correctedAt;
      setCorrectedBadge(true);
      if (correctedBadgeTimer.current) clearTimeout(correctedBadgeTimer.current);
      correctedBadgeTimer.current = setTimeout(() => setCorrectedBadge(false), 6_000);
    }

    setData((prev) =>
      prev && prev.nextGame && prev.nextGame.id === gameId
        ? {
            ...prev,
            nextGame: {
              ...prev.nextGame,
              // "?? prev..." statt direkt gameRes.data?.feld: das würde ein
              // frisches, aber legitim NULL gewordenes Feld (z. B.
              // stats_finalized_at nach "Fortsetzen" in GameStatsTracker.tsx,
              // reopen_game_stats() setzt es zurück auf null) fälschlich
              // durch den alten, noch gesetzten Wert ersetzen — die Karte
              // blieb dann für immer auf "Spiel beendet" hängen, bis zum
              // nächsten vollständigen Neuladen. Nur zurückfallen, wenn die
              // Abfrage selbst gar keine Zeile lieferte (Spiel gelöscht o.ä.).
              ...(gameRes.data
                ? {
                    final_score_us: gameRes.data.final_score_us,
                    final_score_opponent: gameRes.data.final_score_opponent,
                    stats_finalized_at: gameRes.data.stats_finalized_at
                  }
                : null),
              stats_corrected_at: correctedAt ?? prev.nextGame.stats_corrected_at
            },
            activeStatsHolder: holder,
            hasTrackingSession,
            lastScoreEvent,
            liveScore,
            liveQuarter
          }
        : prev
    );
  }, []);

  const refreshLiveScore = useCallback(async () => {
    if (!nextGameIsLive || !data?.nextGame) return;
    setRefreshingLive(true);
    try {
      await refreshLiveScoreInner(data.nextGame.id);
    } catch {
      // Ein einzelner fehlgeschlagener Poll (z. B. kurzer Netzwerkaussetzer)
      // darf den "Aktualisieren"-Button nicht dauerhaft auf "Aktualisiert…"
      // hängen lassen — ohne dieses catch/finally blieb refreshingLive bei
      // einem Fehler für immer true, der Button war dann komplett tot und
      // auch der nächste automatische Poll änderte daran nichts, weil die
      // Anzeige nie wieder aktualisiert wurde.
    } finally {
      setRefreshingLive(false);
    }
  }, [nextGameIsLive, data?.nextGame, refreshLiveScoreInner]);

  useEffect(() => () => {
    if (correctedBadgeTimer.current) clearTimeout(correctedBadgeTimer.current);
  }, []);

  useEffect(() => {
    if (!nextGameIsLive) return;
    const interval = setInterval(refreshLiveScore, 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshLiveScore();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [nextGameIsLive, refreshLiveScore]);

  const showLoader = useTipoffLoader(!data);

  if (error) return <div className="card text-sm text-to-dangerText">{error}</div>;
  if (showLoader) return <LoadingSpinner />;
  if (!data) return null;

  // "FÜR DICH" (Element 22 §7) — ob eine Meldung für DIESE Sitzung noch
  // offen ist. Bei einem Spieler genügt "habe ich selbst noch nicht
  // bestätigt": announcement_reads' RLS lässt einen Spieler ohnehin nur
  // seine eigenen Zeilen lesen, und wenn er selbst noch nicht bestätigt
  // hat, kann per Definition nicht "schon von allen gelesen" gelten (er
  // gehört ja zu "allen") — die volle isAnnouncementOpen()-Regel (inkl.
  // Auto-Ende bei 'hinweis', sobald alle gelesen haben) ist für einen
  // einzelnen unbestätigten Spieler always äquivalent zu dieser einfacheren
  // Prüfung. Trainer sehen dagegen alle reads (is_trainer()-Policy) und
  // bekommen die volle Regel inkl. echtem Lesefortschritt. Ein Betrachter
  // hat weder player_id noch is_trainer() — für ihn bleibt eine 'hinweis'-
  // Meldung dadurch bis zum Ablauf sichtbar, auch wenn längst alle Spieler
  // bestätigt haben (kleine, bewusste Vereinfachung, siehe Chat-Antwort).
  const myReadAnnouncementIds = new Set(
    role === 'player' && player ? data.announcementReads.filter((r) => r.player_id === player.id).map((r) => r.announcement_id) : []
  );
  function isOpenForViewer(a: Announcement): boolean {
    const now = new Date();
    if (a.ended_at) return false;
    if (a.expires_at && new Date(a.expires_at) <= now) return false;
    if (role === 'player') return !myReadAnnouncementIds.has(a.id);
    const readCount = data!.announcementReads.filter((r) => r.announcement_id === a.id).length;
    return isAnnouncementOpen(a, readCount, data!.activePlayerCount, now);
  }
  const openAnnouncements = sortAnnouncements(data.announcements.filter(isOpenForViewer));
  const showKaderAbsage = isAdmin && !!data.nextGame?.squad_decline_pending && data.declinedNames.length > 0;
  const taskCount = (role === 'player' ? data.reminders.length : 0) + (showKaderAbsage ? 1 : 0);
  const forDichCount = openAnnouncements.length + taskCount;

  async function confirmAnnouncement(id: string) {
    if (!player) return;
    const before = data;
    setData((d) =>
      d
        ? { ...d, announcementReads: [...d.announcementReads, { id: `optimistic-${id}`, announcement_id: id, player_id: player.id, created_at: new Date().toISOString() }] }
        : d
    );
    try {
      const { error: rpcError } = await supabase.rpc('confirm_announcement_read', { p_announcement_id: id });
      if (rpcError) throw rpcError;
    } catch {
      setData(before);
    }
  }

  return (
    <div className="space-y-4">
      <StartHeader nextGameDate={data.nextGame?.game_date ?? null} pushStatus={pushStatus} onPushChange={refreshPushStatus} />

      {/* Benachrichtigungen aktivieren — auf Nutzerwunsch ganz oben, direkt
          unter dem Kopf, damit jede/jeder es sieht statt es erst weiter
          unten zu entdecken. */}
      {flags.push_notifications && (pushStatus === 'unsubscribed' || pushStatus === 'denied') && (
        <PushNotificationCard status={pushStatus} onChange={refreshPushStatus} />
      )}

      {/* Offene Strafen — direkt unter dem Kopf, damit sie nicht übersehen
          werden (siehe Strafenkatalog-Konzept: offene Strafen sollen sich
          beim Spieler "stapeln", bis sie bezahlt sind). */}
      {flags.fines && role === 'player' && data.openFinesTotal > 0 && (
        <Link
          to="/strafen"
          className="flex items-center gap-3 rounded-to-lg border border-to-dangerFrame bg-to-dangerSoft px-4 py-3.5 text-to-text"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-to-danger text-to-onAccent">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3v18" />
              <path d="M6 4.2 16 7l-10 2.8z" />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-to-text">Du hast offene Strafen</span>
            <span className="block text-[12px] text-to-text2">{fmtEuro(data.openFinesTotal)} noch offen — antippen für Details</span>
          </span>
        </Link>
      )}

      {/* Meldungen/Erinnerungen — auf Nutzerwunsch ganz nach oben, direkt
          unter den Kopf: das sind die Dinge, die von der Spielerin/dem
          Spieler noch eine Aktion brauchen, alles andere darunter ist nur
          zum Nachschauen. */}
      {forDichCount > 0 && (
        <section className={`overflow-hidden rounded-to-xl border bg-to-surface ${openAnnouncements.length > 0 ? 'border-to-borderMatchday' : 'border-to-border'}`}>
          <div className={`flex min-h-10 items-center gap-2.5 px-4 ${openAnnouncements.length > 0 ? 'bg-to-accent' : ''}`}>
            <span className={openAnnouncements.length > 0 ? 'text-to-onAccent' : 'text-to-text3'}>
              <BellIcon />
            </span>
            <span
              className={`to-data flex-1 text-[10px] tracking-[0.12em] ${
                openAnnouncements.length > 0 ? 'font-bold text-to-onAccent' : 'font-normal text-to-text3'
              }`}
            >
              FÜR DICH
            </span>
            <span
              className={`to-data flex h-5 min-w-5 items-center justify-center rounded-to-pill px-1.5 text-[10px] font-bold ${
                openAnnouncements.length > 0 ? 'bg-to-onAccent text-to-accent' : 'bg-to-surface2 text-to-text2'
              }`}
            >
              {forDichCount}
            </span>
          </div>

          {openAnnouncements.map((a) => (
            <div key={a.id} className={`flex items-start gap-2.5 border-t border-to-surface2 px-4 py-3 ${announcementRowToneClass(a.kind)}`}>
              <span className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${announcementDotClass(a.kind)}`} />
              <div className="min-w-0 flex-1">
                <span className={`to-data block text-[9px] tracking-[0.1em] ${announcementKindTextClass(a.kind)}`}>
                  {ANNOUNCEMENT_KIND_LABELS[a.kind].toUpperCase()}
                </span>
                <p className={`text-sm leading-relaxed text-to-text ${a.kind === 'hinweis' ? 'font-medium' : 'font-semibold'}`}>{a.message}</p>
                <p className="to-data mt-1 text-[9px] tracking-[0.06em] text-to-textDisabled">
                  {a.author_name.toUpperCase()} · {announcementMetaTime(a.created_at)}
                </p>
              </div>
              {role === 'player' && (
                <button
                  type="button"
                  onClick={() => confirmAnnouncement(a.id)}
                  aria-label="Meldung bestätigen"
                  className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-to-md border ${announcementCheckButtonClass(a.kind)}`}
                >
                  <AnnouncementCheckIcon />
                </button>
              )}
            </div>
          ))}

          {role === 'player' &&
            data.reminders.map((r) =>
              r.to.startsWith('#') ? (
                <a key={r.key} href={r.to} className="flex min-h-[52px] items-center gap-2.5 border-t border-to-surface2 px-4 py-3">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-to-accent" />
                  <span className="flex-1 text-sm font-medium text-to-text">{r.text}</span>
                  <IconChevronRight className="h-4 w-4 shrink-0 text-to-textDisabled" />
                </a>
              ) : (
                <Link key={r.key} to={r.to} className="flex min-h-[52px] items-center gap-2.5 border-t border-to-surface2 px-4 py-3">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-to-accent" />
                  <span className="flex-1 text-sm font-medium text-to-text">{r.text}</span>
                  <IconChevronRight className="h-4 w-4 shrink-0 text-to-textDisabled" />
                </Link>
              )
            )}

          {showKaderAbsage && data.nextGame && (
            <Link to="/spiele?kader=1" className="flex min-h-[52px] items-center gap-2.5 border-t border-to-surface2 px-4 py-3">
              <span className="h-2 w-2 shrink-0 rounded-full bg-to-danger" />
              <span className="flex-1 text-sm text-to-text">
                <span className="font-semibold">Kader-Absage:</span> {declinedNamesText(data.declinedNames)} leider am Spiel vs. {data.nextGame.opponent}{' '}
                nicht teilnehmen.
              </span>
              <IconChevronRight className="h-4 w-4 shrink-0 text-to-textDisabled" />
            </Link>
          )}
        </section>
      )}

      {/* Nächstes Spiel — Vorlage: docs/design/tipoff-design/elements/
          02-naechstes-spiel/ (pixelgenau, siehe PROMPT.md dort). */}
      {data.nextGame ? (
        <NextGameCard
          game={data.nextGame}
          // Dashboard rendert nur für diese drei Rollen (siehe App.tsx) —
          // 'loading'/'guest' sind an dieser Stelle bereits ausgeschlossen.
          role={role as 'trainer' | 'player' | 'viewer'}
          playerInSquad={data.playerInSquad}
          myConfirmation={data.myConfirmation}
          myDeclineReason={data.myDeclineReason}
          myDeclineNote={data.myDeclineNote}
          squadCount={data.squadCount}
          showTracking={flags.stats && !data.nextGame.stats_finalized_at}
          activeStatsHolder={data.activeStatsHolder}
          hasTrackingSession={data.hasTrackingSession}
          liveScore={data.liveScore}
          liveQuarter={data.liveQuarter}
          lastScoreEvent={data.lastScoreEvent}
          correctedBadge={correctedBadge}
          refreshingLive={refreshingLive}
          onRefreshLive={refreshLiveScore}
          onResponded={() => setSquadResponseVersion((v) => v + 1)}
        />
      ) : (
        <section className="card">
          <p className="text-sm text-to-text2">Kein Spiel geplant.</p>
        </section>
      )}

      {/* Mitfahrgelegenheit — kein Bestandteil der neuen Kartenvorlage
          (Auswärtsspiel-Feature, siehe §7), bleibt deshalb als eigener,
          unveränderter Block direkt darunter erhalten. */}
      {flags.carpool && data.nextGame && !data.nextGame.is_home && data.carpoolOffers.length > 0 && (
        <section className="card">
          <div className="flex items-center justify-between">
            <p className="to-label">Mitfahrgelegenheit</p>
            <Link to="/spiele" className="text-xs font-semibold text-to-accent">
              Verwalten →
            </Link>
          </div>
          {data.carpoolOffers.map((o) => {
            const free = o.seats - data.carpoolClaims.filter((c) => c.offer_id === o.id).length;
            return (
              <p key={o.id} className="mt-0.5 text-sm text-to-text2">
                <span className="font-semibold text-to-text">{data.players[o.driver_player_id]?.name ?? '?'}</span>{' '}
                · {free > 0 ? `${free} von ${o.seats} Plätzen frei` : 'voll'}
              </p>
            );
          })}
        </section>
      )}

      {/* Letztes Ergebnis — Vorlage: docs/design/tipoff-design/elements/
          03-letztes-ergebnis/ (pixelgenau, siehe PROMPT.md dort). */}
      {flags.stats && data.lastResult && (
        <LastResultCard
          game={data.lastResult}
          role={role as 'trainer' | 'player' | 'viewer'}
          inSquad={data.lastResultInSquad}
          wasTracked={data.lastResultTracked}
          myBoxScore={data.lastResultMyBoxScore}
          recentResults={data.recentResults}
          onScoreReported={() => setResultVersion((v) => v + 1)}
        />
      )}

      <TrainingCard refreshKey={absenceVersion} onChange={() => setTrainingVersion((v) => v + 1)} />

      {/* Kampfgericht — Karte "Dein Kampfgericht-Einsatz", siehe
          docs/design/tipoff-design/elements/05-kampfgericht/PROMPT.md. */}
      {role === 'player' && flags.officiating && (
        <OfficiatingDutyCard task={data.playerNextTask} teammates={data.playerNextTaskTeammates} players={data.players} />
      )}

      {/* Abwesenheit — direkt unter dem Kampfgericht-Element, siehe
          docs/design/tipoff-design/elements/06-abwesenheit/PROMPT.md. */}
      {flags.absences && role === 'player' && <AbsenceCard onChange={() => setAbsenceVersion((v) => v + 1)} />}

      <TeamBoard
        showLocked={showTeamLocked}
        showDuty={showTeamLocked && flags.officiating}
        showKits={flags.kits}
        showAbsences={flags.absences}
        absencesOverview={data.absencesOverview}
        trikotSets={data.trikotSets}
        players={data.players}
      />

      {flags.team_cash && data.teamCash && (
        <TeamCashCard balance={data.teamCash.balance} deltaThisMonth={data.teamCash.deltaThisMonth} sparkline={data.teamCash.sparkline} />
      )}
    </div>
  );
}

function declinedNamesText(names: string[]): string {
  if (names.length === 1) return `${names[0]} kann`;
  return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]} können`;
}
