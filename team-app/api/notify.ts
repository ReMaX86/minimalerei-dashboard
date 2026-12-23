import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import type {
  OfficiatingTaskType,
  Player,
  PlayerAbsence,
  Training,
  TrainingOverride
} from '../src/types/database';

// Gebündelte Push-Notification-Function für ALLE Benachrichtigungsarten.
//
// Grund: Vercel Hobby erlaubt maximal 12 Serverless Functions pro
// Deployment (eine Datei unter api/ = eine Function) — mit 13 einzelnen
// api/send-*.ts-Dateien (zuletzt durch send-game-started.ts überschritten)
// scheiterten die letzten beiden Produktions-Deployments live mit
// "exceeded_serverless_functions_per_deployment", OHNE dass das beim Mergen
// auffiel (Vercel meldet das nur als Deployment-Status, nicht als PR-Check).
// Die App lief dadurch mehrere Tage auf einem älteren Stand, u. a. OHNE den
// Security-Fix aus Migration 0058 — siehe README "Nachtrag" hierzu.
//
// Fix: alle bisherigen api/send-*.ts in DIESE eine Function zusammengeführt,
// per "kind"-Query-Parameter dispatched. Die alten URLs (auf die die
// bestehenden, von Hand angelegten Datenbank-Trigger bereits zeigen, siehe
// README) bleiben unverändert gültig — vercel.json rewritet z. B.
// "/api/send-quarter-score" transparent auf "/api/notify?kind=quarter-score".
// Kein einziger bestehender Trigger im SQL-Editor musste dafür geändert
// werden. Neue Notification-Arten brauchen ab jetzt nur einen neuen
// "case" hier unten plus einen neuen Rewrite-Eintrag, keine neue Datei —
// das hält uns dauerhaft weit unter dem 12-Function-Limit.
//
// Bewusst weiterhin ohne Laufzeit-Imports aus src/lib/ (nur "import type",
// der zur Compile-Zeit entfernt wird und deshalb nicht am
// ERR_MODULE_NOT_FOUND-Problem hängt, siehe die einzelnen Kommentare in den
// ehemaligen Dateien) — Vercel bündelt für api/-Functions dieses Projekts
// keine lokalen Laufzeit-Dateiabhängigkeiten.

interface NotifyPayload {
  type?: string;
  table?: string;
  record?: Record<string, unknown>;
}

interface PushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
}

function fmtDateDe(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Vorher dupliziert in send-training-reminders.ts/send-officiating-
// reminders.ts/send-squad-reminders.ts — jetzt eine Kopie für alle drei.
function berlinTimeToUtc(y: number, mo: number, d: number, h: number, m: number): Date {
  const asIfUtc = new Date(Date.UTC(y, mo - 1, d, h, m));
  const berlinReading = new Date(asIfUtc.toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  const offsetMs = asIfUtc.getTime() - berlinReading.getTime();
  return new Date(asIfUtc.getTime() + offsetMs);
}

function fmtWeekdayShort(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  return `${d.toLocaleDateString('de-DE', { weekday: 'short' })}.`;
}

function fmtTime(time: string): string {
  return time.slice(0, 5);
}

// Supabase-Anfragen scheitern auf dem Free-Tier (Nano-Compute) gelegentlich
// mit "Gateway Timeout" — ein einziger kurzer Retry behebt die meisten
// dieser Aussetzer (live beobachtet, siehe ehemalige send-training-
// reminders.ts).
async function withRetry<T>(fn: () => PromiseLike<T>): Promise<T> {
  const first = await fn();
  if (!(first as { error?: unknown }).error) return first;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return fn();
}

async function broadcastPush(
  subs: PushSubRow[],
  payload: string
): Promise<{ sent: number; staleIds: string[] }> {
  const staleIds: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
          payload
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number } | null)?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          staleIds.push(sub.id);
        }
      }
    })
  );
  return { sent, staleIds };
}

async function cleanupStale(supabase: SupabaseClient, staleIds: string[]): Promise<void> {
  if (staleIds.length > 0) {
    await supabase.from('push_subscriptions').delete().in('id', staleIds);
  }
}

// --- Terminlogik für "training-reminders", Kopie von src/lib/trainingSchedule.ts
// (nur nextTrainingOccurrences) — bei Änderungen dort bitte hier synchron
// nachziehen, siehe ausführliche Begründung in der ehemaligen
// send-training-reminders.ts. ---

const WEEKDAY_TO_JS_DAY: Record<string, number> = {
  Sonntag: 0,
  Montag: 1,
  Dienstag: 2,
  Mittwoch: 3,
  Donnerstag: 4,
  Freitag: 5,
  Samstag: 6
};

interface TrainingOccurrence {
  training: Training;
  date: string; // YYYY-MM-DD
  note?: string;
}

type OverrideInput = Pick<TrainingOverride, 'id' | 'start_date' | 'end_date' | 'mode' | 'note'>;

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function firstOccurrenceOnOrAfter(training: Training, from: Date): Date {
  const targetDay = WEEKDAY_TO_JS_DAY[training.weekday!];
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (targetDay === undefined) return d;

  const diff = (targetDay - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diff);

  if (diff === 0) {
    const [h, m] = training.start_time.split(':').map(Number);
    const startsAt = berlinTimeToUtc(d.getFullYear(), d.getMonth() + 1, d.getDate(), h, m);
    if (startsAt <= from) d.setDate(d.getDate() + 7);
  }
  return d;
}

function isOneOffUpcoming(training: Training, from: Date): boolean {
  const today = toDateKey(from);
  if (training.specific_date! > today) return true;
  if (training.specific_date! < today) return false;
  const [h, m] = training.start_time.split(':').map(Number);
  const startsAt = berlinTimeToUtc(from.getFullYear(), from.getMonth() + 1, from.getDate(), h, m);
  return startsAt > from;
}

function nextTrainingOccurrences(
  trainings: Training[],
  count: number,
  from: Date,
  overrides: OverrideInput[]
): TrainingOccurrence[] {
  if (count <= 0) return [];

  const recurring = trainings.filter((t) => t.weekday !== null);
  const oneOff = trainings.filter((t) => t.specific_date !== null && isOneOffUpcoming(t, from));

  interface Cursor {
    training: Training;
    next: Date | null;
    recurring: boolean;
  }

  const cursors: Cursor[] = [
    ...recurring.map((training) => ({ training, next: firstOccurrenceOnOrAfter(training, from), recurring: true })),
    ...oneOff.map((training) => ({
      training,
      next: new Date(training.specific_date! + 'T00:00:00'),
      recurring: false
    }))
  ];

  const cancelledRanges = overrides.filter((o) => o.mode === 'cancelled' || o.mode === 'special');

  const result: TrainingOccurrence[] = [];
  const maxRounds = Math.max(count * 10, 104);
  for (let round = 0; round < maxRounds && result.length < count; round++) {
    const active = cursors.filter((c) => c.next !== null);
    if (active.length === 0) break;
    active.sort((a, b) => a.next!.getTime() - b.next!.getTime());
    const winner = active[0];
    const date = toDateKey(winner.next!);

    const cancelled = winner.recurring && cancelledRanges.some((o) => date >= o.start_date && date <= o.end_date);
    if (!cancelled) {
      let note: string | undefined;
      if (!winner.recurring) {
        const override = winner.training.override_id ? overrides.find((o) => o.id === winner.training.override_id) : undefined;
        note = override?.note ?? 'Sondertermin (Ferien)';
      }
      result.push({ training: winner.training, date, note });
    }

    winner.next = winner.recurring
      ? new Date(winner.next!.getFullYear(), winner.next!.getMonth(), winner.next!.getDate() + 7)
      : null;
  }
  return result;
}

// --- Kampfgericht-Labels für "officiating-reminders" ---

const OFFICIATING_TASK_LABELS: Record<OfficiatingTaskType, string> = {
  uhr: '24-Sekunden-Uhr',
  anschreiber: 'Anschreiben',
  zeit: 'Zeit & Punkte'
};

function officiatingGameLabel(game: { opponent_teams: string; opponent: string | null }): string {
  return game.opponent ? `${game.opponent_teams} vs. ${game.opponent}` : game.opponent_teams;
}

// Bis Element 23 ein festes 'slot_1'|'slot_2'|'slot_3'-Label je Bereich —
// jetzt (Migration 0073) die tatsächliche Minutenzahl als Text, weil die
// Erinnerungen pro Bereich eine frei veränderbare Liste statt drei fester
// Felder sind (ein "Slot 2" wäre nach Löschen/Hinzufügen nicht mehr
// eindeutig demselben Zeitpunkt zuzuordnen).
type ReminderSlot = string;

interface ReminderOffsetRow {
  area: 'training' | 'officiating' | 'squad';
  minutes_before: number;
}

async function fetchReminderOffsets(
  supabase: SupabaseClient,
  area: ReminderOffsetRow['area'],
  scope: { teamId?: string; clubId?: string }
): Promise<{ type: ReminderSlot; minutes: number }[]> {
  let query = supabase.from('reminder_offsets').select('minutes_before').eq('area', area);
  if (scope.teamId) query = query.eq('team_id', scope.teamId);
  if (scope.clubId) query = query.eq('club_id', scope.clubId);
  const { data } = await withRetry(() => query);
  return ((data as { minutes_before: number }[] | null) ?? []).map((r) => ({
    type: String(r.minutes_before),
    minutes: r.minutes_before
  }));
}

// --- Mandantenfähigkeit: jede Benachrichtigung geht nur an die Spieler/
// Betrachter/Trainer EINER Mannschaft (oder, beim Kampfgericht, EINES
// Vereins) statt wie vor der Mehr-Mannschafts-Umstellung an alle
// push_subscriptions im System. Diese Helper lösen für eine gegebene
// team_id/club_id die passenden auth_user_ids auf.

async function getTeamIdForGame(supabase: SupabaseClient, gameId: string): Promise<string | null> {
  const { data } = await withRetry(() => supabase.from('games').select('team_id').eq('id', gameId).maybeSingle());
  return (data as { team_id: string } | null)?.team_id ?? null;
}

interface TeamAudienceOptions {
  players?: boolean;
  activeOnly?: boolean;
  viewers?: boolean;
  trainers?: boolean;
}

// Trainer-Teilmenge einer Mannschaft: der/die eigene(n) Trainer PLUS
// Vereins-Admins (Abteilungsleiter) desselben Vereins — ein Abteilungsleiter
// soll Benachrichtigungen für jede seiner Mannschaften sehen können.
async function getTeamTrainerAuthUserIds(supabase: SupabaseClient, teamId: string): Promise<string[]> {
  const { data: team } = await withRetry(() => supabase.from('teams').select('club_id').eq('id', teamId).maybeSingle());
  const clubId = (team as { club_id: string } | null)?.club_id ?? null;

  const [teamTrainersRes, clubAdminsRes, membershipsRes] = await Promise.all([
    withRetry(() => supabase.from('trainers').select('id').eq('team_id', teamId)),
    clubId
      ? withRetry(() => supabase.from('trainers').select('id').eq('club_id', clubId).eq('is_club_admin', true))
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
    withRetry(() => supabase.from('trainer_team_memberships').select('trainer_id').eq('team_id', teamId))
  ]);

  const ids = [
    ...(((teamTrainersRes.data as { id: string }[] | null) ?? []).map((t) => t.id)),
    ...(((clubAdminsRes.data as { id: string }[] | null) ?? []).map((t) => t.id)),
    ...(((membershipsRes.data as { trainer_id: string }[] | null) ?? []).map((m) => m.trainer_id))
  ];
  return [...new Set(ids)];
}

async function getTeamAudienceAuthUserIds(
  supabase: SupabaseClient,
  teamId: string,
  opts: TeamAudienceOptions
): Promise<string[]> {
  const authUserIds: string[] = [];

  if (opts.players) {
    let playersQuery = supabase.from('players').select('id').eq('team_id', teamId);
    if (opts.activeOnly) playersQuery = playersQuery.eq('is_active', true);
    const { data: players } = await withRetry(() => playersQuery);
    const playerIds = ((players as { id: string }[] | null) ?? []).map((p) => p.id);
    if (playerIds.length > 0) {
      const { data: links } = await withRetry(() => supabase.from('player_auth_links').select('auth_user_id').in('player_id', playerIds));
      authUserIds.push(...((links as { auth_user_id: string }[] | null) ?? []).map((l) => l.auth_user_id));
    }
  }

  if (opts.viewers) {
    const { data: viewers } = await withRetry(() => supabase.from('viewers').select('id').eq('team_id', teamId));
    const viewerIds = ((viewers as { id: string }[] | null) ?? []).map((v) => v.id);
    if (viewerIds.length > 0) {
      const { data: links } = await withRetry(() => supabase.from('viewer_auth_links').select('auth_user_id').in('viewer_id', viewerIds));
      authUserIds.push(...((links as { auth_user_id: string }[] | null) ?? []).map((l) => l.auth_user_id));
    }
  }

  if (opts.trainers) {
    authUserIds.push(...(await getTeamTrainerAuthUserIds(supabase, teamId)));
  }

  return [...new Set(authUserIds)];
}

// Für Benachrichtigungsarten, die bisher an ALLE push_subscriptions gingen
// (Live-Ticker, Trainingsausfall, Kader veröffentlicht): jetzt an Spieler +
// Betrachter + Trainer/Vereins-Admins EINER Mannschaft statt systemweit.
async function getTeamBroadcastAuthUserIds(supabase: SupabaseClient, teamId: string): Promise<string[]> {
  return getTeamAudienceAuthUserIds(supabase, teamId, { players: true, viewers: true, trainers: true });
}

interface ReminderRunResult {
  sent: number;
  attempted: number;
  removed: number;
  skipped?: string;
  error?: string;
  teamId?: string;
  clubId?: string;
}

// training-reminders/squad-reminders laufen per pg_cron EINMAL für die
// gesamte Installation, nicht pro Mannschaft getriggert — seit der
// Mehr-Mannschafts-Umstellung deshalb hier pro Mannschaft einzeln
// ausgeführt (jede Mannschaft hat eigene Trainings/Spiele/Erinnerungs-
// Einstellungen) und am Ende aufsummiert.
async function runTrainingRemindersForTeam(supabase: SupabaseClient, teamId: string): Promise<ReminderRunResult> {
  try {
    const [remindersFlagRes, trainingsRes, overridesRes, playersRes, absencesFlagRes] = await Promise.all([
      withRetry(() => supabase.from('feature_flags').select('enabled').eq('key', 'reminders').eq('team_id', teamId).maybeSingle()),
      withRetry(() => supabase.from('trainings').select('*').eq('team_id', teamId)),
      withRetry(() => supabase.from('training_overrides').select('*').eq('team_id', teamId)),
      withRetry(() => supabase.from('players').select('*').eq('team_id', teamId).eq('is_active', true)),
      withRetry(() => supabase.from('feature_flags').select('enabled').eq('key', 'absences').eq('team_id', teamId).maybeSingle())
    ]);

    const queryError = remindersFlagRes.error ?? trainingsRes.error ?? overridesRes.error ?? playersRes.error ?? absencesFlagRes.error;
    if (queryError) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, queryError);
      return { sent: 0, attempted: 0, removed: 0, error: queryError.message, teamId };
    }

    if (!remindersFlagRes.data?.enabled) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'reminders_disabled', teamId };
    }

    const now = new Date();
    const occurrence = nextTrainingOccurrences(
      (trainingsRes.data as Training[]) ?? [],
      1,
      now,
      (overridesRes.data as TrainingOverride[]) ?? []
    )[0];
    if (!occurrence) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'no_upcoming_training', teamId };
    }

    const [h, m] = occurrence.training.start_time.split(':').map(Number);
    const [y, mo, d] = occurrence.date.split('-').map(Number);
    const startsAt = berlinTimeToUtc(y, mo, d, h, m);
    if (startsAt <= now) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_started', teamId };
    }

    const offsets = await fetchReminderOffsets(supabase, 'training', { teamId });
    const dueTypes = offsets.map((o) => ({ type: o.type, ms: o.minutes * 60_000 })).filter((o) => startsAt.getTime() - o.ms <= now.getTime());
    if (dueTypes.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'not_due_yet', teamId };
    }

    const rsvpRes = await withRetry(() =>
      supabase.from('training_rsvps').select('player_id').eq('training_id', occurrence.training.id).eq('session_date', occurrence.date)
    );
    if (rsvpRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, rsvpRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: rsvpRes.error.message, teamId };
    }
    const respondedIds = new Set(((rsvpRes.data as { player_id: string }[] | null) ?? []).map((r) => r.player_id));

    let absentIds = new Set<string>();
    if (absencesFlagRes.data?.enabled) {
      const absenceRes = await withRetry(() =>
        supabase.from('player_absences').select('player_id').lte('start_date', occurrence.date).gte('end_date', occurrence.date)
      );
      if (absenceRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[training-reminders] query error', teamId, absenceRes.error);
        return { sent: 0, attempted: 0, removed: 0, error: absenceRes.error.message, teamId };
      }
      absentIds = new Set(((absenceRes.data as Pick<PlayerAbsence, 'player_id'>[] | null) ?? []).map((r) => r.player_id));
    }

    const targetPlayers = ((playersRes.data as Player[]) ?? []).filter((p) => !respondedIds.has(p.id) && !absentIds.has(p.id));
    if (targetPlayers.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'no_target_players', teamId };
    }

    const logRes = await withRetry(() =>
      supabase
        .from('training_reminder_log')
        .select('player_id, reminder_type')
        .eq('training_id', occurrence.training.id)
        .eq('session_date', occurrence.date)
        .in('player_id', targetPlayers.map((p) => p.id))
    );
    if (logRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, logRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: logRes.error.message, teamId };
    }
    const alreadySent = new Set(
      ((logRes.data as { player_id: string; reminder_type: string }[] | null) ?? []).map((r) => `${r.player_id}:${r.reminder_type}`)
    );

    const candidates = dueTypes.flatMap((type) =>
      targetPlayers.filter((p) => !alreadySent.has(`${p.id}:${type.type}`)).map((player) => ({ player, type: type.type }))
    );
    if (candidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'no_candidates', teamId };
    }

    // team_id hat "default current_team_id()", das über auth.uid() aufgelöst
    // wird — bei dieser Service-Role-Verbindung (kein eingeloggter Nutzer)
    // ergibt das NULL und verletzt den NOT-NULL-Constraint. Deshalb hier
    // explizit setzen.
    const claimRows = candidates.map(({ player, type }) => ({
      training_id: occurrence.training.id,
      session_date: occurrence.date,
      player_id: player.id,
      reminder_type: type,
      team_id: teamId
    }));
    const claimRes = await supabase
      .from('training_reminder_log')
      .upsert(claimRows, { onConflict: 'training_id,session_date,player_id,reminder_type', ignoreDuplicates: true })
      .select('player_id, reminder_type');
    if (claimRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, claimRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: claimRes.error.message, teamId };
    }
    const claimedKeys = new Set(
      ((claimRes.data as { player_id: string; reminder_type: string }[] | null) ?? []).map((r) => `${r.player_id}:${r.reminder_type}`)
    );
    const toSend = candidates.filter(({ player, type }) => claimedKeys.has(`${player.id}:${type}`));
    if (toSend.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_claimed', teamId };
    }

    const linkRes = await withRetry(() =>
      supabase.from('player_auth_links').select('player_id, auth_user_id').in('player_id', targetPlayers.map((p) => p.id))
    );
    if (linkRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, linkRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: linkRes.error.message, teamId };
    }
    const authUserIdsByPlayer = new Map<string, string[]>();
    for (const row of (linkRes.data as { player_id: string; auth_user_id: string }[] | null) ?? []) {
      const list = authUserIdsByPlayer.get(row.player_id) ?? [];
      list.push(row.auth_user_id);
      authUserIdsByPlayer.set(row.player_id, list);
    }
    const authUserIds = [...authUserIdsByPlayer.values()].flat();

    const subRes = await withRetry(() =>
      supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000'])
    );
    if (subRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[training-reminders] query error', teamId, subRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: subRes.error.message, teamId };
    }
    const subsByAuthUser = new Map<string, PushSubRow[]>();
    for (const sub of (subRes.data as PushSubRow[] | null) ?? []) {
      const list = subsByAuthUser.get(sub.user_id) ?? [];
      list.push(sub);
      subsByAuthUser.set(sub.user_id, list);
    }

    const staleSubIds: string[] = [];
    let sent = 0;
    const title = `Training ${fmtWeekdayShort(occurrence.date)} ${fmtTime(occurrence.training.start_time)} Uhr`;
    await Promise.all(
      toSend.map(async ({ player }) => {
        const playerAuthUserIds = authUserIdsByPlayer.get(player.id) ?? [];
        const subs = playerAuthUserIds.flatMap((authUserId) => subsByAuthUser.get(authUserId) ?? []);
        const firstName = player.name.split(' ')[0];
        const payload = JSON.stringify({ title, body: `${firstName}, bist du dabei?`, url: '/#training' });
        const { sent: subSent, staleIds } = await broadcastPush(subs, payload);
        sent += subSent;
        staleSubIds.push(...staleIds);
      })
    );
    await cleanupStale(supabase, staleSubIds);
    return { sent, attempted: toSend.length, removed: staleSubIds.length, teamId };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('notify[training-reminders] unexpected error', teamId, err);
    return { sent: 0, attempted: 0, removed: 0, error: String(err), teamId };
  }
}

interface OfficiatingGameRow {
  id: string;
  game_date: string;
  game_time: string | null;
  opponent_teams: string;
  opponent: string | null;
  location: string;
}
interface OfficiatingTaskRow {
  id: string;
  officiating_game_id: string;
  task_type: OfficiatingTaskType;
  assigned_player_id: string | null;
}
interface OfficiatingCandidatePlayer {
  id: string;
  name: string;
  team_id: string;
}

// Kampfgericht ist vereinsweit geteilt (eine Mannschaft richtet keine
// eigene Kampfgericht-Instanz ein, siehe Rückfrage zur Mehr-Mannschafts-
// Umstellung) — Spiele/Aufgaben/Erinnerungs-Einstellungen sind deshalb pro
// VEREIN (club_id) statt pro Mannschaft. Ob eine Erinnerung tatsächlich
// verschickt wird, hängt aber weiterhin von den Feature-Flags ("reminders",
// "officiating") der MANNSCHAFT des jeweils eingeteilten Spielers ab —
// die Flags selbst bleiben unverändert pro Mannschaft (eine Mannschaft kann
// die Kampfgericht-Ansicht z. B. ausblenden, ohne den ganzen Verein zu
// beeinflussen).
async function runOfficiatingRemindersForClub(supabase: SupabaseClient, clubId: string): Promise<ReminderRunResult> {
  try {
    const [gamesRes, tasksRes] = await Promise.all([
      withRetry(() => supabase.from('officiating_games').select('*').eq('club_id', clubId).not('game_time', 'is', null)),
      withRetry(() => supabase.from('officiating_tasks').select('*').eq('club_id', clubId).not('assigned_player_id', 'is', null))
    ]);
    const queryError = gamesRes.error ?? tasksRes.error;
    if (queryError) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, queryError);
      return { sent: 0, attempted: 0, removed: 0, error: queryError.message, clubId };
    }

    const offsets = await fetchReminderOffsets(supabase, 'officiating', { clubId });
    if (offsets.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'offsets_disabled', clubId };
    }

    const now = new Date();
    const games = (gamesRes.data as OfficiatingGameRow[]) ?? [];
    const tasks = (tasksRes.data as OfficiatingTaskRow[]) ?? [];

    interface Candidate {
      task: OfficiatingTaskRow;
      game: OfficiatingGameRow;
      type: ReminderSlot;
      playerId: string;
    }
    const candidates: Candidate[] = [];
    for (const game of games) {
      if (!game.game_time) continue;
      const [y, mo, d] = game.game_date.split('-').map(Number);
      const [h, m] = game.game_time.split(':').map(Number);
      const startsAt = berlinTimeToUtc(y, mo, d, h, m);
      if (startsAt <= now) continue;

      const gameTasks = tasks.filter((t) => t.officiating_game_id === game.id);
      for (const task of gameTasks) {
        if (!task.assigned_player_id) continue;
        for (const offset of offsets) {
          if (startsAt.getTime() - offset.minutes * 60_000 <= now.getTime()) {
            candidates.push({ task, game, type: offset.type, playerId: task.assigned_player_id });
          }
        }
      }
    }
    if (candidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'not_due_yet', clubId };
    }

    const candidatePlayerIds = [...new Set(candidates.map((c) => c.playerId))];
    const playersRes = await withRetry(() =>
      supabase.from('players').select('id, name, team_id').in('id', candidatePlayerIds).eq('is_active', true)
    );
    if (playersRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, playersRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: playersRes.error.message, clubId };
    }
    const playersById = new Map(((playersRes.data as OfficiatingCandidatePlayer[] | null) ?? []).map((p) => [p.id, p] as const));

    // Jede Mannschaft entscheidet selbst per Feature-Flag, ob sie an
    // Kampfgericht-Erinnerungen teilnimmt (siehe Kommentar oben).
    const candidateTeamIds = [...new Set([...playersById.values()].map((p) => p.team_id))];
    const flagsRes =
      candidateTeamIds.length > 0
        ? await withRetry(() =>
            supabase.from('feature_flags').select('team_id, key, enabled').in('team_id', candidateTeamIds).in('key', ['reminders', 'officiating'])
          )
        : { data: [] as { team_id: string; key: string; enabled: boolean }[], error: null };
    if (flagsRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, flagsRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: flagsRes.error.message, clubId };
    }
    const enabledKeysByTeam = new Map<string, Set<string>>();
    for (const row of (flagsRes.data as { team_id: string; key: string; enabled: boolean }[] | null) ?? []) {
      if (!row.enabled) continue;
      const set = enabledKeysByTeam.get(row.team_id) ?? new Set<string>();
      set.add(row.key);
      enabledKeysByTeam.set(row.team_id, set);
    }
    const teamParticipates = (teamId: string) => {
      const keys = enabledKeysByTeam.get(teamId);
      return !!keys?.has('reminders') && !!keys?.has('officiating');
    };

    const eligibleCandidates = candidates
      .map((c) => ({ ...c, player: playersById.get(c.playerId) }))
      .filter((c): c is Candidate & { player: OfficiatingCandidatePlayer } => !!c.player && teamParticipates(c.player.team_id));
    if (eligibleCandidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'no_eligible_candidates', clubId };
    }

    const logRes = await withRetry(() =>
      supabase
        .from('officiating_reminder_log')
        .select('officiating_task_id, reminder_type')
        .in('officiating_task_id', eligibleCandidates.map((c) => c.task.id))
    );
    if (logRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, logRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: logRes.error.message, clubId };
    }
    const alreadySent = new Set(
      ((logRes.data as { officiating_task_id: string; reminder_type: string }[] | null) ?? []).map((r) => `${r.officiating_task_id}:${r.reminder_type}`)
    );
    const stillCandidates = eligibleCandidates.filter((c) => !alreadySent.has(`${c.task.id}:${c.type}`));
    if (stillCandidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_claimed', clubId };
    }

    // club_id hat "default current_club_id()", das über auth.uid() aufgelöst
    // wird — bei dieser Service-Role-Verbindung (kein eingeloggter Nutzer)
    // ergibt das NULL und verletzt den NOT-NULL-Constraint. Deshalb hier
    // explizit setzen.
    const claimRows = stillCandidates.map((c) => ({ officiating_task_id: c.task.id, reminder_type: c.type, club_id: clubId }));
    const claimRes = await supabase
      .from('officiating_reminder_log')
      .upsert(claimRows, { onConflict: 'officiating_task_id,reminder_type', ignoreDuplicates: true })
      .select('officiating_task_id, reminder_type');
    if (claimRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, claimRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: claimRes.error.message, clubId };
    }
    const claimedKeys = new Set(
      ((claimRes.data as { officiating_task_id: string; reminder_type: string }[] | null) ?? []).map((r) => `${r.officiating_task_id}:${r.reminder_type}`)
    );
    const toSend = stillCandidates.filter((c) => claimedKeys.has(`${c.task.id}:${c.type}`));
    if (toSend.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_claimed', clubId };
    }

    const playerIds = [...new Set(toSend.map((c) => c.player.id))];
    const linkRes = await withRetry(() => supabase.from('player_auth_links').select('player_id, auth_user_id').in('player_id', playerIds));
    if (linkRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, linkRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: linkRes.error.message, clubId };
    }
    const authUserIdsByPlayer = new Map<string, string[]>();
    for (const row of (linkRes.data as { player_id: string; auth_user_id: string }[] | null) ?? []) {
      const list = authUserIdsByPlayer.get(row.player_id) ?? [];
      list.push(row.auth_user_id);
      authUserIdsByPlayer.set(row.player_id, list);
    }
    const authUserIds = [...authUserIdsByPlayer.values()].flat();

    const subRes = await withRetry(() =>
      supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000'])
    );
    if (subRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[officiating-reminders] query error', clubId, subRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: subRes.error.message, clubId };
    }
    const subsByAuthUser = new Map<string, PushSubRow[]>();
    for (const sub of (subRes.data as PushSubRow[] | null) ?? []) {
      const list = subsByAuthUser.get(sub.user_id) ?? [];
      list.push(sub);
      subsByAuthUser.set(sub.user_id, list);
    }

    const staleSubIds: string[] = [];
    let sent = 0;
    await Promise.all(
      toSend.map(async (c) => {
        const playerAuthUserIds = authUserIdsByPlayer.get(c.player.id) ?? [];
        const subs = playerAuthUserIds.flatMap((authUserId) => subsByAuthUser.get(authUserId) ?? []);
        const firstName = c.player.name.split(' ')[0];
        const payload = JSON.stringify({
          title: `Kampfgericht ${fmtWeekdayShort(c.game.game_date)} ${fmtTime(c.game.game_time!)} Uhr`,
          body: `${firstName}, du bist für "${OFFICIATING_TASK_LABELS[c.task.task_type]}" eingeteilt (${officiatingGameLabel(c.game)}).`,
          url: '/kampfgericht'
        });
        const { sent: subSent, staleIds } = await broadcastPush(subs, payload);
        sent += subSent;
        staleSubIds.push(...staleIds);
      })
    );
    await cleanupStale(supabase, staleSubIds);
    return { sent, attempted: toSend.length, removed: staleSubIds.length, clubId };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('notify[officiating-reminders] unexpected error', clubId, err);
    return { sent: 0, attempted: 0, removed: 0, error: String(err), clubId };
  }
}

// squad-reminders läuft wie training-reminders per pg_cron einmal für die
// gesamte Installation — seit der Mehr-Mannschafts-Umstellung hier pro
// Mannschaft einzeln ausgeführt.
async function runSquadRemindersForTeam(supabase: SupabaseClient, teamId: string): Promise<ReminderRunResult> {
  try {
    const [remindersFlagRes, gamesRes, squadRes, playersRes] = await Promise.all([
      withRetry(() => supabase.from('feature_flags').select('enabled').eq('key', 'reminders').eq('team_id', teamId).maybeSingle()),
      withRetry(() =>
        supabase.from('games').select('id, game_date, game_time, opponent, squad_published').eq('team_id', teamId).eq('squad_published', true)
      ),
      withRetry(() => supabase.from('game_squad').select('*').eq('is_selected', true).eq('confirmation', 'pending')),
      withRetry(() => supabase.from('players').select('*').eq('team_id', teamId).eq('is_active', true))
    ]);
    const queryError = remindersFlagRes.error ?? gamesRes.error ?? squadRes.error ?? playersRes.error;
    if (queryError) {
      // eslint-disable-next-line no-console
      console.error('notify[squad-reminders] query error', teamId, queryError);
      return { sent: 0, attempted: 0, removed: 0, error: queryError.message, teamId };
    }

    if (!remindersFlagRes.data?.enabled) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'reminders_disabled', teamId };
    }

    const offsets = await fetchReminderOffsets(supabase, 'squad', { teamId });
    if (offsets.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'offsets_disabled', teamId };
    }

    const now = new Date();
    interface GameRow {
      id: string;
      game_date: string;
      game_time: string;
      opponent: string;
      squad_published: boolean;
    }
    interface GameSquadRow {
      game_id: string;
      player_id: string;
      is_selected: boolean;
      confirmation: string;
    }
    const games = (gamesRes.data as GameRow[]) ?? [];
    // game_squad trägt keine eigene team_id (ergibt sich aus games.team_id) —
    // games ist hier schon auf diese Mannschaft gefiltert, daher reicht ein
    // Abgleich gegen deren game-ids.
    const teamGameIds = new Set(games.map((g) => g.id));
    const pendingSquadRows = ((squadRes.data as GameSquadRow[]) ?? []).filter((s) => teamGameIds.has(s.game_id));
    const playersById = new Map(((playersRes.data as Player[]) ?? []).map((p) => [p.id, p] as const));

    interface Candidate {
      game: GameRow;
      type: ReminderSlot;
      player: Player;
    }
    const candidates: Candidate[] = [];
    for (const game of games) {
      const [y, mo, d] = game.game_date.split('-').map(Number);
      const [h, m] = game.game_time.split(':').map(Number);
      const startsAt = berlinTimeToUtc(y, mo, d, h, m);
      if (startsAt <= now) continue;

      const pendingForGame = pendingSquadRows.filter((s) => s.game_id === game.id);
      for (const squadRow of pendingForGame) {
        const player = playersById.get(squadRow.player_id);
        if (!player) continue;
        for (const offset of offsets) {
          if (startsAt.getTime() - offset.minutes * 60_000 <= now.getTime()) {
            candidates.push({ game, type: offset.type, player });
          }
        }
      }
    }
    if (candidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'not_due_yet', teamId };
    }

    const logRes = await withRetry(() =>
      supabase.from('squad_reminder_log').select('game_id, player_id, reminder_type').in('game_id', candidates.map((c) => c.game.id))
    );
    if (logRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[squad-reminders] query error', teamId, logRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: logRes.error.message, teamId };
    }
    const alreadySent = new Set(
      ((logRes.data as { game_id: string; player_id: string; reminder_type: string }[] | null) ?? []).map(
        (r) => `${r.game_id}:${r.player_id}:${r.reminder_type}`
      )
    );
    const stillCandidates = candidates.filter((c) => !alreadySent.has(`${c.game.id}:${c.player.id}:${c.type}`));
    if (stillCandidates.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_claimed', teamId };
    }

    // team_id hat zwar "default current_team_id()", die Funktion löst
    // current_team_id() aber über auth.uid() auf — bei dieser
    // Service-Role-Verbindung (kein eingeloggter Nutzer) ergibt das NULL und
    // verletzt den NOT-NULL-Constraint. Deshalb team_id hier explizit setzen.
    const claimRows = stillCandidates.map((c) => ({ game_id: c.game.id, player_id: c.player.id, reminder_type: c.type, team_id: teamId }));
    const claimRes = await supabase
      .from('squad_reminder_log')
      .upsert(claimRows, { onConflict: 'game_id,player_id,reminder_type', ignoreDuplicates: true })
      .select('game_id, player_id, reminder_type');
    if (claimRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[squad-reminders] query error', teamId, claimRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: claimRes.error.message, teamId };
    }
    const claimedKeys = new Set(
      ((claimRes.data as { game_id: string; player_id: string; reminder_type: string }[] | null) ?? []).map(
        (r) => `${r.game_id}:${r.player_id}:${r.reminder_type}`
      )
    );
    const toSend = stillCandidates.filter((c) => claimedKeys.has(`${c.game.id}:${c.player.id}:${c.type}`));
    if (toSend.length === 0) {
      return { sent: 0, attempted: 0, removed: 0, skipped: 'already_claimed', teamId };
    }

    const playerIds = [...new Set(toSend.map((c) => c.player.id))];
    const linkRes = await withRetry(() => supabase.from('player_auth_links').select('player_id, auth_user_id').in('player_id', playerIds));
    if (linkRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[squad-reminders] query error', teamId, linkRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: linkRes.error.message, teamId };
    }
    const authUserIdsByPlayer = new Map<string, string[]>();
    for (const row of (linkRes.data as { player_id: string; auth_user_id: string }[] | null) ?? []) {
      const list = authUserIdsByPlayer.get(row.player_id) ?? [];
      list.push(row.auth_user_id);
      authUserIdsByPlayer.set(row.player_id, list);
    }
    const authUserIds = [...authUserIdsByPlayer.values()].flat();

    const subRes = await withRetry(() =>
      supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000'])
    );
    if (subRes.error) {
      // eslint-disable-next-line no-console
      console.error('notify[squad-reminders] query error', teamId, subRes.error);
      return { sent: 0, attempted: 0, removed: 0, error: subRes.error.message, teamId };
    }
    const subsByAuthUser = new Map<string, PushSubRow[]>();
    for (const sub of (subRes.data as PushSubRow[] | null) ?? []) {
      const list = subsByAuthUser.get(sub.user_id) ?? [];
      list.push(sub);
      subsByAuthUser.set(sub.user_id, list);
    }

    const staleSubIds: string[] = [];
    let sent = 0;
    await Promise.all(
      toSend.map(async (c) => {
        const playerAuthUserIds = authUserIdsByPlayer.get(c.player.id) ?? [];
        const subs = playerAuthUserIds.flatMap((authUserId) => subsByAuthUser.get(authUserId) ?? []);
        const firstName = c.player.name.split(' ')[0];
        const payload = JSON.stringify({
          title: `Kader ${fmtWeekdayShort(c.game.game_date)} ${fmtTime(c.game.game_time)} Uhr`,
          body: `${firstName}, bitte zu- oder absagen fürs Spiel gegen ${c.game.opponent}.`,
          url: '/spiele?kader=1'
        });
        const { sent: subSent, staleIds } = await broadcastPush(subs, payload);
        sent += subSent;
        staleSubIds.push(...staleIds);
      })
    );
    await cleanupStale(supabase, staleSubIds);
    return { sent, attempted: toSend.length, removed: staleSubIds.length, teamId };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('notify[squad-reminders] unexpected error', teamId, err);
    return { sent: 0, attempted: 0, removed: 0, error: String(err), teamId };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const webhookSecret = process.env.PUSH_WEBHOOK_SECRET;
  if (!webhookSecret || req.headers['x-webhook-secret'] !== webhookSecret) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT;
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject || !supabaseUrl || !serviceRoleKey) {
    res.status(500).json({ error: 'Server ist nicht vollständig für Push-Versand konfiguriert.' });
    return;
  }

  const kindParam = req.query.kind;
  const kind = typeof kindParam === 'string' ? kindParam : Array.isArray(kindParam) ? kindParam[0] : undefined;

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const body = req.body as NotifyPayload;
  const record = body?.record ?? {};

  switch (kind) {
    // Erste Benachrichtigungsart: neue Meldung (Announcement).
    //
    // Element 22 "Meldungen": der bestehende, von Hand angelegte Datenbank-
    // Trigger (siehe README) feuert weiterhin bei JEDEM Insert und schickt
    // die volle neue Zeile mit — vorher wurde deshalb IMMER an ALLE
    // push_subscriptions gesendet (auch Trainer/Betrachter). Jetzt: nur
    // senden, wenn beim Veröffentlichen tatsächlich ein Push angefordert
    // wurde (record.push_requested, bei 'dringend' clientseitig immer
    // true), und nur an aktive Spieler (players.is_active, über
    // player_auth_links) statt an jede vorhandene Subscription — dieselbe
    // Zielgruppen-Definition wie training-reminders/officiating-reminders
    // weiter unten in dieser Datei.
    case 'announcement': {
      const message = record.message as string | undefined;
      const pushRequested = record.push_requested as boolean | undefined;
      const announcementKind = record.kind as string | undefined;
      const teamId = record.team_id as string | undefined;
      if (!message || !teamId) {
        res.status(400).json({ error: 'Kein Announcement-Text/team_id im Webhook-Payload.' });
        return;
      }
      if (!pushRequested && announcementKind !== 'dringend') {
        res.status(200).json({ skipped: 'push_not_requested' });
        return;
      }
      const authorName = record.author_name as string | undefined;

      const authUserIds = await getTeamAudienceAuthUserIds(supabase, teamId, { players: true, activeOnly: true });
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'no_linked_players' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[announcement] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: authorName ? `Neue Meldung von ${authorName}` : 'Neue Meldung',
        body: message,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Siebte Benachrichtigungsart: Live-Ticker Zwischenstand nach Viertelwechsel.
    case 'quarter-score': {
      const gameId = record.game_id as string | undefined;
      const quarter = record.quarter as number | undefined;
      const testUserId = record.test_user_id as string | undefined;
      if (!gameId || !quarter) {
        res.status(400).json({ error: 'Kein game_id/quarter im Webhook-Payload.' });
        return;
      }

      const { data: game, error: queryError } = await supabase
        .from('games')
        .select('opponent, game_date, final_score_us, final_score_opponent, team_id')
        .eq('id', gameId)
        .maybeSingle();
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[quarter-score] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }
      if (!game || game.final_score_us === null || game.final_score_opponent === null || !game.team_id) {
        res.status(200).json({ skipped: 'game_or_score_not_found' });
        return;
      }

      const authUserIds = testUserId ? [testUserId] : await getTeamBroadcastAuthUserIds(supabase, game.team_id as string);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[quarter-score] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: `Zwischenstand nach Q${quarter}`,
        body: `TB Wülfrath ${game.final_score_us}:${game.final_score_opponent} ${game.opponent} (${fmtDateDe(game.game_date)})`,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Neunte Benachrichtigungsart: Dreier fürs eigene Team.
    case 'three-pointer': {
      const gameId = record.game_id as string | undefined;
      const playerId = record.player_id as string | undefined;
      const testUserId = record.test_user_id as string | undefined;
      if (!gameId || !playerId) {
        res.status(400).json({ error: 'Kein game_id/player_id im Webhook-Payload.' });
        return;
      }

      const [gameRes, playerRes] = await Promise.all([
        supabase.from('games').select('opponent, final_score_us, final_score_opponent, team_id').eq('id', gameId).maybeSingle(),
        supabase.from('players').select('name').eq('id', playerId).maybeSingle()
      ]);
      if (gameRes.error || playerRes.error) {
        const queryError = gameRes.error ?? playerRes.error!;
        // eslint-disable-next-line no-console
        console.error('notify[three-pointer] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }
      const game = gameRes.data;
      const player = playerRes.data;
      if (!game || game.final_score_us === null || game.final_score_opponent === null || !player || !game.team_id) {
        res.status(200).json({ skipped: 'game_or_player_not_found' });
        return;
      }

      const authUserIds = testUserId ? [testUserId] : await getTeamBroadcastAuthUserIds(supabase, game.team_id as string);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[three-pointer] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const firstName = player.name.split(' ')[0];
      const payload = JSON.stringify({
        title: '💥 Bang!',
        body: `${firstName} from Downtown — TB Wülfrath ${game.final_score_us}:${game.final_score_opponent} ${game.opponent}`,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Achte Benachrichtigungsart: Endstand mit Sieg/Niederlage/Unentschieden.
    case 'game-finished': {
      const gameId = record.game_id as string | undefined;
      const testUserId = record.test_user_id as string | undefined;
      if (!gameId) {
        res.status(400).json({ error: 'Kein game_id im Webhook-Payload.' });
        return;
      }

      const { data: game, error: queryError } = await supabase
        .from('games')
        .select('opponent, game_date, final_score_us, final_score_opponent, team_id')
        .eq('id', gameId)
        .maybeSingle();
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[game-finished] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }
      if (!game || game.final_score_us === null || game.final_score_opponent === null || !game.team_id) {
        res.status(200).json({ skipped: 'game_or_score_not_found' });
        return;
      }

      const authUserIds = testUserId ? [testUserId] : await getTeamBroadcastAuthUserIds(supabase, game.team_id as string);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[game-finished] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const resultLabel =
        game.final_score_us > game.final_score_opponent
          ? 'Sieg'
          : game.final_score_us < game.final_score_opponent
            ? 'Niederlage'
            : 'Unentschieden';
      const payload = JSON.stringify({
        title: `Spiel beendet — ${resultLabel}`,
        body: `TB Wülfrath ${game.final_score_us}:${game.final_score_opponent} ${game.opponent} (${fmtDateDe(game.game_date)})`,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Zehnte Benachrichtigungsart: "Spiel gestartet" beim ersten Treffer.
    case 'game-started': {
      const gameId = record.game_id as string | undefined;
      const testUserId = record.test_user_id as string | undefined;
      if (!gameId) {
        res.status(400).json({ error: 'Kein game_id im Webhook-Payload.' });
        return;
      }

      const { data: game, error: queryError } = await supabase
        .from('games')
        .select('opponent, final_score_us, final_score_opponent, team_id')
        .eq('id', gameId)
        .maybeSingle();
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[game-started] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }
      if (!game || game.final_score_us === null || game.final_score_opponent === null || !game.team_id) {
        res.status(200).json({ skipped: 'game_or_score_not_found' });
        return;
      }

      const authUserIds = testUserId ? [testUserId] : await getTeamBroadcastAuthUserIds(supabase, game.team_id as string);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[game-started] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: '🔴 Live: Spiel gestartet',
        body: `TB Wülfrath ${game.final_score_us}:${game.final_score_opponent} ${game.opponent} — jetzt live mitverfolgen.`,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Dritte Benachrichtigungsart: Training fällt aus.
    case 'training-cancelled': {
      const startDate = record.start_date as string | undefined;
      const endDate = record.end_date as string | undefined;
      const teamId = record.team_id as string | undefined;
      if (!startDate || !endDate) {
        res.status(400).json({ error: 'Kein start_date/end_date im Webhook-Payload.' });
        return;
      }
      if (!teamId) {
        // Der Datenbank-Trigger notify_training_cancelled() schickt team_id erst,
        // sobald er beim Produktions-Go-Live der Mehr-Mannschafts-Umstellung
        // entsprechend aktualisiert wurde (siehe README).
        res.status(200).json({ skipped: 'no_team_id_in_payload' });
        return;
      }
      const note = record.note as string | null | undefined;

      const authUserIds = await getTeamBroadcastAuthUserIds(supabase, teamId);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[training-cancelled] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const dateText = startDate === endDate ? `am ${fmtDateDe(startDate)}` : `vom ${fmtDateDe(startDate)} bis ${fmtDateDe(endDate)}`;
      const payload = JSON.stringify({
        title: 'Training fällt aus',
        body: `Training ${dateText} fällt aus.${note ? ` (${note})` : ''}`,
        url: '/#training'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Vierte Benachrichtigungsart: Kader veröffentlicht.
    case 'squad-published': {
      const opponent = record.opponent as string | undefined;
      const gameDate = record.game_date as string | undefined;
      const gameId = record.game_id as string | undefined;
      if (!opponent || !gameDate) {
        res.status(400).json({ error: 'Kein opponent/game_date im Webhook-Payload.' });
        return;
      }
      if (!gameId) {
        // Der Datenbank-Trigger notify_squad_published() schickt game_id erst,
        // sobald er beim Produktions-Go-Live der Mehr-Mannschafts-Umstellung
        // entsprechend aktualisiert wurde (siehe README).
        res.status(200).json({ skipped: 'no_game_id_in_payload' });
        return;
      }
      const teamId = await getTeamIdForGame(supabase, gameId);
      if (!teamId) {
        res.status(200).json({ skipped: 'game_not_found' });
        return;
      }

      const authUserIds = await getTeamBroadcastAuthUserIds(supabase, teamId);
      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds.length > 0 ? authUserIds : ['00000000-0000-0000-0000-000000000000']);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-published] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Kader veröffentlicht',
        body: `Kader für Spiel gegen ${opponent} am ${fmtDateDe(gameDate)} ist online.`,
        url: '/spiele?kader=1'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Fünfte Benachrichtigungsart: Kader-Absage, geht NUR an Trainer
    // (echte trainers-Zeilen + Spieler mit is_admin).
    case 'squad-decline': {
      const gameId = record.game_id as string | undefined;
      const playerId = record.player_id as string | undefined;
      if (!gameId || !playerId) {
        res.status(400).json({ error: 'Kein game_id/player_id im Webhook-Payload.' });
        return;
      }

      const [gameRes, playerRes] = await Promise.all([
        supabase.from('games').select('opponent, game_date, team_id').eq('id', gameId).maybeSingle(),
        supabase.from('players').select('name').eq('id', playerId).maybeSingle()
      ]);
      const queryError = gameRes.error ?? playerRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-decline] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const teamId = gameRes.data?.team_id as string | undefined;
      const playerName = playerRes.data?.name;
      if (!opponent || !gameDate || !playerName || !teamId) {
        res.status(200).json({ skipped: 'game_or_player_not_found' });
        return;
      }

      const [trainerAuthUserIds, adminPlayersRes] = await Promise.all([
        getTeamTrainerAuthUserIds(supabase, teamId),
        supabase.from('players').select('id').eq('team_id', teamId).eq('is_admin', true)
      ]);
      if (adminPlayersRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-decline] query error', adminPlayersRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: adminPlayersRes.error.message, code: adminPlayersRes.error.code });
        return;
      }
      const trainerIds = trainerAuthUserIds;
      const adminPlayerIds = ((adminPlayersRes.data as { id: string }[] | null) ?? []).map((p) => p.id);

      let adminPlayerAuthUserIds: string[] = [];
      if (adminPlayerIds.length > 0) {
        const { data: adminLinkRows, error: adminLinkError } = await supabase
          .from('player_auth_links')
          .select('auth_user_id')
          .in('player_id', adminPlayerIds);
        if (adminLinkError) {
          // eslint-disable-next-line no-console
          console.error('notify[squad-decline] query error', adminLinkError);
          res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: adminLinkError.message, code: adminLinkError.code });
          return;
        }
        adminPlayerAuthUserIds = ((adminLinkRows as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      }

      const recipientIds = [...trainerIds, ...adminPlayerAuthUserIds];
      if (recipientIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'no_trainers' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', recipientIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-decline] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Kader-Absage',
        body: `${playerName} kann leider nicht am Spiel gegen ${opponent} am ${fmtDateDe(gameDate)} teilnehmen.`,
        url: '/spiele?kader=1'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Sechste Benachrichtigungsart: Kader-Nachnominierung, geht NUR an den
    // betroffenen Spieler, nur wenn der Kader schon veröffentlicht war.
    case 'squad-nomination': {
      const gameId = record.game_id as string | undefined;
      const playerId = record.player_id as string | undefined;
      const isSelected = record.is_selected as boolean | undefined;
      if (!gameId || !playerId) {
        res.status(400).json({ error: 'Kein game_id/player_id im Webhook-Payload.' });
        return;
      }
      if (isSelected !== true) {
        res.status(200).json({ skipped: 'not_selected' });
        return;
      }

      const [gameRes, playerRes, linksRes] = await Promise.all([
        supabase.from('games').select('opponent, game_date, squad_published').eq('id', gameId).maybeSingle(),
        supabase.from('players').select('name').eq('id', playerId).maybeSingle(),
        supabase.from('player_auth_links').select('auth_user_id').eq('player_id', playerId)
      ]);
      const queryError = gameRes.error ?? playerRes.error ?? linksRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-nomination] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      if (!gameRes.data?.squad_published) {
        res.status(200).json({ skipped: 'squad_not_yet_published' });
        return;
      }

      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const playerName = playerRes.data?.name;
      const authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      if (!opponent || !gameDate || !playerName || authUserIds.length === 0) {
        res.status(200).json({ skipped: 'game_or_player_not_found' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-nomination] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Kader-Nachnominierung',
        body: `Du wurdest für das Spiel gegen ${opponent} am ${fmtDateDe(gameDate)} in den Kader nachnominiert.`,
        url: '/spiele'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Zweite Benachrichtigungsart: Trainings-Erinnerung, per pg_cron.
    case 'training-reminders': {
      const { data: teamsRows, error: teamsError } = await withRetry(() => supabase.from('teams').select('id'));
      if (teamsError) {
        // eslint-disable-next-line no-console
        console.error('notify[training-reminders] teams query error', teamsError);
        res.status(500).json({ error: 'Mannschaften konnten nicht geladen werden.', details: teamsError.message, code: teamsError.code });
        return;
      }
      const teamIds = ((teamsRows as { id: string }[] | null) ?? []).map((t) => t.id);
      const results = await Promise.all(teamIds.map((teamId) => runTrainingRemindersForTeam(supabase, teamId)));
      res.status(200).json({
        sent: results.reduce((a, r) => a + r.sent, 0),
        attempted: results.reduce((a, r) => a + r.attempted, 0),
        removed: results.reduce((a, r) => a + r.removed, 0),
        perTeam: results
      });
      return;
    }

    // Kampfgericht-Erinnerung, per pg_cron.
    case 'officiating-reminders': {
      const { data: clubsRows, error: clubsError } = await withRetry(() => supabase.from('clubs').select('id'));
      if (clubsError) {
        // eslint-disable-next-line no-console
        console.error('notify[officiating-reminders] clubs query error', clubsError);
        res.status(500).json({ error: 'Vereine konnten nicht geladen werden.', details: clubsError.message, code: clubsError.code });
        return;
      }
      const clubIds = ((clubsRows as { id: string }[] | null) ?? []).map((c) => c.id);
      const results = await Promise.all(clubIds.map((clubId) => runOfficiatingRemindersForClub(supabase, clubId)));
      res.status(200).json({
        sent: results.reduce((a, r) => a + r.sent, 0),
        attempted: results.reduce((a, r) => a + r.attempted, 0),
        removed: results.reduce((a, r) => a + r.removed, 0),
        perClub: results
      });
      return;
    }

    // Kader-Zu-/Absage-Erinnerung, per pg_cron.
    case 'squad-reminders': {
      const { data: teamsRows, error: teamsError } = await withRetry(() => supabase.from('teams').select('id'));
      if (teamsError) {
        // eslint-disable-next-line no-console
        console.error('notify[squad-reminders] teams query error', teamsError);
        res.status(500).json({ error: 'Mannschaften konnten nicht geladen werden.', details: teamsError.message, code: teamsError.code });
        return;
      }
      const teamIds = ((teamsRows as { id: string }[] | null) ?? []).map((t) => t.id);
      const results = await Promise.all(teamIds.map((teamId) => runSquadRemindersForTeam(supabase, teamId)));
      res.status(200).json({
        sent: results.reduce((a, r) => a + r.sent, 0),
        attempted: results.reduce((a, r) => a + r.attempted, 0),
        removed: results.reduce((a, r) => a + r.removed, 0),
        perTeam: results
      });
      return;
    }

    // Element 27 "Mitfahrgelegenheit": vier neue Arten, alle hinter dem
    // bestehenden Feature-Flag "carpool" (wie officiating-reminders, das
    // "reminders" UND "officiating" prüft — hier reicht ein Flag, da die
    // Mitfahrt-Tabellen ohne aktives Flag ohnehin leer bleiben, ein alter
    // Trigger auf historischen Zeilen soll trotzdem nicht mehr feuern).
    case 'carpool-joined': {
      const offerId = record.offer_id as string | undefined;
      const playerId = record.player_id as string | undefined;
      if (!offerId || !playerId) {
        res.status(400).json({ error: 'Kein offer_id/player_id im Webhook-Payload.' });
        return;
      }

      const [offerRes, playerRes] = await Promise.all([
        withRetry(() => supabase.from('carpool_offers').select('driver_player_id, game_id').eq('id', offerId).maybeSingle()),
        withRetry(() => supabase.from('players').select('name').eq('id', playerId).maybeSingle())
      ]);
      const queryError = offerRes.error ?? playerRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-joined] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      const driverPlayerId = offerRes.data?.driver_player_id as string | undefined;
      const gameId = offerRes.data?.game_id as string | undefined;
      const playerName = playerRes.data?.name;
      if (!driverPlayerId || !gameId || !playerName) {
        res.status(200).json({ skipped: 'offer_or_player_not_found' });
        return;
      }

      const gameRes = await withRetry(() => supabase.from('games').select('opponent, game_date, team_id').eq('id', gameId).maybeSingle());
      if (gameRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-joined] query error', gameRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: gameRes.error.message, code: gameRes.error.code });
        return;
      }
      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const teamId = gameRes.data?.team_id as string | undefined;
      if (!opponent || !gameDate || !teamId) {
        res.status(200).json({ skipped: 'game_not_found' });
        return;
      }

      const { data: flagData, error: flagError } = await withRetry(() =>
        supabase.from('feature_flags').select('enabled').eq('key', 'carpool').eq('team_id', teamId).maybeSingle()
      );
      if (flagError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-joined] query error', flagError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: flagError.message, code: flagError.code });
        return;
      }
      if (!flagData?.enabled) {
        res.status(200).json({ skipped: 'carpool_disabled' });
        return;
      }

      const linksRes = await withRetry(() => supabase.from('player_auth_links').select('auth_user_id').eq('player_id', driverPlayerId));
      if (linksRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-joined] query error', linksRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: linksRes.error.message, code: linksRes.error.code });
        return;
      }
      const authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'driver_not_linked' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-joined] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Mitfahrgelegenheit',
        body: `${playerName} fährt bei dir mit – Spiel gegen ${opponent} am ${fmtDateDe(gameDate)}.`,
        url: '/spiele'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Feuert sowohl beim freiwilligen "Aussteigen" als auch, wenn ein
    // Mitfahrer seine Spielzusage zurückzieht (carpool_leave_on_squad_decline
    // entfernt ihn dafür automatisch, siehe Migration 0078) — in beiden
    // Fällen ist "der Fahrer informieren" die richtige Reaktion. Nicht aber,
    // wenn der FAHRER selbst seine ganze Fahrt löscht: dort sind die
    // Mitfahrer-Zeilen durch denselben DELETE-Trigger-Mechanismus weg, aber
    // das würde den Fahrer über seine eigene Aktion "informieren" — die
    // EXISTS-Prüfung unten erkennt genau das (Angebot existiert dann nicht
    // mehr) und überspringt die Meldung; "carpool-offer-deleted" übernimmt
    // stattdessen die Mitfahrer-Meldung für diesen Fall.
    case 'carpool-left': {
      const offerId = record.offer_id as string | undefined;
      const playerId = record.player_id as string | undefined;
      const offerStillExists = record.offer_still_exists as boolean | undefined;
      if (!offerId || !playerId) {
        res.status(400).json({ error: 'Kein offer_id/player_id im Webhook-Payload.' });
        return;
      }
      if (!offerStillExists) {
        res.status(200).json({ skipped: 'offer_deleted_together' });
        return;
      }

      const [offerRes, playerRes] = await Promise.all([
        withRetry(() => supabase.from('carpool_offers').select('driver_player_id, game_id').eq('id', offerId).maybeSingle()),
        withRetry(() => supabase.from('players').select('name').eq('id', playerId).maybeSingle())
      ]);
      const queryError = offerRes.error ?? playerRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-left] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      const driverPlayerId = offerRes.data?.driver_player_id as string | undefined;
      const gameId = offerRes.data?.game_id as string | undefined;
      const playerName = playerRes.data?.name;
      if (!driverPlayerId || !gameId || !playerName) {
        res.status(200).json({ skipped: 'offer_or_player_not_found' });
        return;
      }

      const gameRes = await withRetry(() => supabase.from('games').select('opponent, game_date, team_id').eq('id', gameId).maybeSingle());
      if (gameRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-left] query error', gameRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: gameRes.error.message, code: gameRes.error.code });
        return;
      }
      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const teamId = gameRes.data?.team_id as string | undefined;
      if (!opponent || !gameDate || !teamId) {
        res.status(200).json({ skipped: 'game_not_found' });
        return;
      }

      const { data: flagData, error: flagError } = await withRetry(() =>
        supabase.from('feature_flags').select('enabled').eq('key', 'carpool').eq('team_id', teamId).maybeSingle()
      );
      if (flagError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-left] query error', flagError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: flagError.message, code: flagError.code });
        return;
      }
      if (!flagData?.enabled) {
        res.status(200).json({ skipped: 'carpool_disabled' });
        return;
      }

      const linksRes = await withRetry(() => supabase.from('player_auth_links').select('auth_user_id').eq('player_id', driverPlayerId));
      if (linksRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-left] query error', linksRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: linksRes.error.message, code: linksRes.error.code });
        return;
      }
      const authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'driver_not_linked' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-left] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Mitfahrgelegenheit',
        body: `${playerName} ist bei dir ausgestiegen – Spiel gegen ${opponent} am ${fmtDateDe(gameDate)}.`,
        url: '/spiele'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Fahrer hat seine ganze Fahrt gelöscht, während Mitfahrer drin saßen
    // (Rückfrage 4) — Payload kommt aus carpool_offer_cancellations, vom
    // Client selbst VOR dem eigentlichen Löschen eingetragen (siehe
    // Migration 0078: ein zweites DELETE in derselben Funktion hing in
    // dieser Umgebung zuverlässig, deshalb kein serverseitiges "lies Kader
    // vor dem Löschen aus").
    case 'carpool-offer-deleted': {
      const gameId = record.game_id as string | undefined;
      const driverPlayerId = record.driver_player_id as string | undefined;
      const passengerPlayerIds = (record.passenger_player_ids as string[] | undefined) ?? [];
      if (!gameId || !driverPlayerId) {
        res.status(400).json({ error: 'Kein game_id/driver_player_id im Webhook-Payload.' });
        return;
      }
      if (passengerPlayerIds.length === 0) {
        res.status(200).json({ skipped: 'no_passengers' });
        return;
      }

      const [gameRes, driverRes] = await Promise.all([
        withRetry(() => supabase.from('games').select('opponent, game_date, team_id').eq('id', gameId).maybeSingle()),
        withRetry(() => supabase.from('players').select('name').eq('id', driverPlayerId).maybeSingle())
      ]);
      const queryError = gameRes.error ?? driverRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-offer-deleted] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const teamId = gameRes.data?.team_id as string | undefined;
      const driverName = driverRes.data?.name;
      if (!opponent || !gameDate || !driverName || !teamId) {
        res.status(200).json({ skipped: 'game_or_driver_not_found' });
        return;
      }

      const { data: flagData, error: flagError } = await withRetry(() =>
        supabase.from('feature_flags').select('enabled').eq('key', 'carpool').eq('team_id', teamId).maybeSingle()
      );
      if (flagError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-offer-deleted] query error', flagError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: flagError.message, code: flagError.code });
        return;
      }
      if (!flagData?.enabled) {
        res.status(200).json({ skipped: 'carpool_disabled' });
        return;
      }

      const linksRes = await withRetry(() =>
        supabase.from('player_auth_links').select('auth_user_id').in('player_id', passengerPlayerIds)
      );
      if (linksRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-offer-deleted] query error', linksRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: linksRes.error.message, code: linksRes.error.code });
        return;
      }
      const authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'no_linked_passengers' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-offer-deleted] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Mitfahrgelegenheit',
        body: `${driverName} hat die Fahrt zum Spiel gegen ${opponent} am ${fmtDateDe(gameDate)} abgesagt.`,
        url: '/spiele'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Neue Fahrt mit freien Plätzen eingetragen → alle, die für dieses Spiel
    // noch einen Platz suchen (carpool_seekers), bekommen eine Meldung
    // (Element 27 §4).
    case 'carpool-seeker-match': {
      const offerId = record.offer_id as string | undefined;
      const gameId = record.game_id as string | undefined;
      const driverPlayerId = record.driver_player_id as string | undefined;
      const seats = record.seats as number | undefined;
      if (!offerId || !gameId || !driverPlayerId) {
        res.status(400).json({ error: 'Kein offer_id/game_id/driver_player_id im Webhook-Payload.' });
        return;
      }
      // carpool_offers.seats zählt nur die angebotenen Beifahrerplätze
      // (Fahrersitz kommt beim Anzeigen separat dazu, siehe PROMPT.md §5:
      // "Fahrersitz + gewählte Zahl") — bei einer frisch eingetragenen
      // Fahrt (noch niemand eingestiegen) ist seats damit schon die Anzahl
      // freier Plätze.
      if (!seats || seats <= 0) {
        res.status(200).json({ skipped: 'no_free_seats' });
        return;
      }

      const [gameRes, driverRes, seekersRes] = await Promise.all([
        withRetry(() => supabase.from('games').select('opponent, game_date, team_id').eq('id', gameId).maybeSingle()),
        withRetry(() => supabase.from('players').select('name').eq('id', driverPlayerId).maybeSingle()),
        withRetry(() => supabase.from('carpool_seekers').select('player_id').eq('game_id', gameId))
      ]);
      const queryError = gameRes.error ?? driverRes.error ?? seekersRes.error;
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-seeker-match] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }

      const opponent = gameRes.data?.opponent;
      const gameDate = gameRes.data?.game_date;
      const teamId = gameRes.data?.team_id as string | undefined;
      const driverName = driverRes.data?.name;
      const seekerPlayerIds = ((seekersRes.data as { player_id: string }[] | null) ?? []).map((r) => r.player_id);
      if (!opponent || !gameDate || !driverName || !teamId || seekerPlayerIds.length === 0) {
        res.status(200).json({ skipped: 'game_driver_or_seekers_not_found' });
        return;
      }

      const { data: flagData, error: flagError } = await withRetry(() =>
        supabase.from('feature_flags').select('enabled').eq('key', 'carpool').eq('team_id', teamId).maybeSingle()
      );
      if (flagError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-seeker-match] query error', flagError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: flagError.message, code: flagError.code });
        return;
      }
      if (!flagData?.enabled) {
        res.status(200).json({ skipped: 'carpool_disabled' });
        return;
      }

      const linksRes = await withRetry(() =>
        supabase.from('player_auth_links').select('auth_user_id').in('player_id', seekerPlayerIds)
      );
      if (linksRes.error) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-seeker-match] query error', linksRes.error);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: linksRes.error.message, code: linksRes.error.code });
        return;
      }
      const authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'no_linked_seekers' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[carpool-seeker-match] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const payload = JSON.stringify({
        title: 'Mitfahrgelegenheit',
        body: `${driverName} bietet Plätze an – Spiel gegen ${opponent} am ${fmtDateDe(gameDate)}.`,
        url: '/spiele'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    // Elfte Benachrichtigungsart: Strafe vergeben (Strafenkatalog, Migration
    // 0103). Geht nur an den betroffenen Spieler, nicht ans ganze Team —
    // anders als Live-Ticker/Dreier-Push, die an die ganze Mannschaft gehen.
    case 'fine-assigned': {
      const fineId = record.fine_assignment_id as string | undefined;
      const testUserId = record.test_user_id as string | undefined;
      if (!fineId) {
        res.status(400).json({ error: 'Keine fine_assignment_id im Webhook-Payload.' });
        return;
      }

      const { data: fine, error: queryError } = await supabase
        .from('fine_assignments')
        .select('player_id, label, amount')
        .eq('id', fineId)
        .maybeSingle();
      if (queryError) {
        // eslint-disable-next-line no-console
        console.error('notify[fine-assigned] query error', queryError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: queryError.message, code: queryError.code });
        return;
      }
      if (!fine) {
        res.status(200).json({ skipped: 'fine_not_found' });
        return;
      }

      const { data: finePlayer, error: playerError } = await supabase.from('players').select('name').eq('id', fine.player_id).maybeSingle();
      if (playerError) {
        // eslint-disable-next-line no-console
        console.error('notify[fine-assigned] query error', playerError);
        res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: playerError.message, code: playerError.code });
        return;
      }

      let authUserIds: string[];
      if (testUserId) {
        authUserIds = [testUserId];
      } else {
        const linksRes = await supabase.from('player_auth_links').select('auth_user_id').eq('player_id', fine.player_id);
        if (linksRes.error) {
          // eslint-disable-next-line no-console
          console.error('notify[fine-assigned] query error', linksRes.error);
          res.status(500).json({ error: 'Daten konnten nicht geladen werden.', details: linksRes.error.message, code: linksRes.error.code });
          return;
        }
        authUserIds = ((linksRes.data as { auth_user_id: string }[] | null) ?? []).map((r) => r.auth_user_id);
      }
      if (authUserIds.length === 0) {
        res.status(200).json({ sent: 0, reason: 'player_not_linked' });
        return;
      }

      const { data: subs, error: loadError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth_key')
        .in('user_id', authUserIds);
      if (loadError) {
        // eslint-disable-next-line no-console
        console.error('notify[fine-assigned] load error', loadError);
        res.status(500).json({ error: 'push_subscriptions konnten nicht geladen werden.', details: loadError.message, code: loadError.code });
        return;
      }

      const firstName = finePlayer?.name?.split(' ')[0] ?? 'Du';
      const amountText = Number(fine.amount).toFixed(2).replace('.', ',');
      const payload = JSON.stringify({
        title: 'Neue Strafe',
        body: `${firstName}, du hast eine neue Strafe: ${fine.label} (${amountText} €).`,
        url: '/'
      });
      const { sent, staleIds } = await broadcastPush((subs as PushSubRow[]) ?? [], payload);
      await cleanupStale(supabase, staleIds);
      res.status(200).json({ sent, removed: staleIds.length, total: (subs ?? []).length });
      return;
    }

    default:
      res.status(400).json({ error: `Unbekannter Notification-Typ: ${kind ?? '(keiner)'}` });
      return;
  }
}
