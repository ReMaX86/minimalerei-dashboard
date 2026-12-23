export type TrikotSetId = 'weiss' | 'schwarz';
export type OfficiatingTaskType = 'uhr' | 'anschreiber' | 'zeit';

// Optionale Zusatzfunktionen, die ein Trainer pro Team an-/ausschalten kann
// (Admin -> Funktionen). Neuer Key hier + eine Zeile in Migration/Seed, dann
// ist eine neue Funktion schaltbar.
export type FeatureKey =
  | 'announcements'
  | 'carpool'
  | 'player_profiles'
  | 'absences'
  | 'stats'
  | 'push_notifications'
  | 'standings'
  | 'officiating'
  | 'kits'
  | 'team_stats'
  | 'reminders'
  | 'team_cash'
  | 'fines';

export const FEATURE_LABELS: Record<FeatureKey, { label: string; description: string }> = {
  push_notifications: {
    label: 'Push-Benachrichtigungen',
    description:
      'Zeigt die Karte zum Aktivieren von Benachrichtigungen (z. B. bei neuen Meldungen). Erst einschalten, wenn Versand serverseitig eingerichtet ist (siehe README).'
  },
  announcements: {
    label: 'Meldungen',
    description: 'Schwarzes Brett auf der Startseite für kurze Hinweise vom Trainer.'
  },
  carpool: {
    label: 'Mitfahrgelegenheit',
    description: 'Fahrgemeinschaften für Auswärtsspiele organisieren.'
  },
  player_profiles: {
    label: 'Spielerprofile',
    description: 'Team-Übersicht mit Foto, Position, Größe, Alter und Skills pro Spieler.'
  },
  absences: {
    label: 'Urlaub & Abwesenheit',
    description:
      'Spieler tragen eigene Abwesenheiten ein — Training wird automatisch abgesagt, beim Kader wird ein Hinweis angezeigt.'
  },
  stats: {
    label: 'Punkte & Ergebnisse',
    description: 'Live-Stats-Tracking während des Spiels — Endstand und Box-Score ergeben sich automatisch daraus.'
  },
  standings: {
    label: 'Liga-Tabelle',
    description:
      'Zeigt die aktuelle Tabelle vom DBB unter "Spiele" an. Erst einschalten, wenn der tägliche Sync-Job eingerichtet ist (siehe README) — sonst bleibt die Karte leer.'
  },
  officiating: {
    label: 'Kampfgericht',
    description: 'Einteilung und Selbstverwaltung der Kampfgericht-Aufgaben pro Spiel.'
  },
  kits: {
    label: 'Trikots',
    description: 'Rotation der Trikotsätze inklusive Waschzähler.'
  },
  team_stats: {
    label: 'Teamstatistik',
    description: 'Bestenliste aus den getrackten Spielen — braucht "Punkte & Ergebnisse".'
  },
  reminders: {
    label: 'Erinnerungen',
    description: 'Push-Erinnerungen für Kader-Zusage, Training und Kampfgericht — braucht "Push-Benachrichtigungen".'
  },
  team_cash: {
    label: 'Mannschaftskasse',
    description: 'Kassenstand und Buchungshistorie (Beiträge, Ausrüstung, Strafen, …) — für alle sichtbar, buchen können nur Trainer.'
  },
  fines: {
    label: 'Strafenkatalog',
    description:
      'Trainer vergeben Strafen an Spieler (Push-Benachrichtigung) — offen bis sie als bezahlt markiert werden, dann landen sie automatisch in der Mannschaftskasse.'
  }
};

// Konfigurierbare Fristen für die "Für dich zu erledigen"-Erinnerungen auf
// der Spieler-Startseite (Admin -> Funktionen -> Erinnerungen). Singleton-
// Zeile, siehe Migration 0031_reminder_settings.sql. Ob Erinnerungen
// grundsätzlich aktiv sind, steht seit Element 23 im feature_flags-Eintrag
// "reminders" (ersetzt die frühere enabled-Spalte hier, siehe Migration
// 0072/0073); die drei Push-Zeitpunkte je Bereich stehen seitdem als Liste
// in reminder_offsets statt als feste Spalten hier (siehe ReminderOffset).
export interface ReminderSettings {
  squad_reminder_days_before: number;
  training_reminder_days_before: number;
  officiating_season_min: number;
  // Bis zu diesem Datum können Spieler ihre Kampfgericht-Zuteilungen selbst
  // übernehmen/abwählen (siehe Migration 0050); danach sind sie fix und
  // Änderungen laufen nur noch über Trainer/Kapitän. null = unbegrenzt.
  officiating_signup_deadline: string | null;
}

// Ein einzelner Erinnerungs-Zeitpunkt (bis zu drei pro Bereich, siehe
// Migration 0073_reminder_offsets.sql). minutes_before ist weiterhin in
// Minuten gespeichert (konsistent mit den früheren *_push_offset_N_min-
// Spalten), auch wenn die Admin-Oberfläche in Stunden/Tagen anzeigt.
export type ReminderArea = 'training' | 'officiating' | 'squad';

export interface ReminderOffset {
  id: string;
  area: ReminderArea;
  minutes_before: number;
  created_at: string;
}

export type PlayerPosition = 'pg' | 'sg' | 'sf' | 'pf' | 'c';

export const POSITION_LABELS: Record<PlayerPosition, string> = {
  pg: 'Point Guard (Aufbauspieler)',
  sg: 'Shooting Guard (Wurfspieler)',
  sf: 'Small Forward (kleiner Flügel)',
  pf: 'Power Forward (großer Flügel)',
  c: 'Center (Mittelspieler)'
};

export const SKILL_OPTIONS = [
  '3-Point (Sniper)',
  'Rebound (Glas-Cleaner)',
  'Blocks (Blockmaschine)',
  'Verteidigung (Defense Monster)',
  'Passspiel (Playmaker)',
  'Ballhandling (Crossover-King)',
  'Athletik (Highflyer)',
  'Freiwurf (Mr. Automatik)',
  'Fastbreak (Turbo)',
  'Motor (Energizer)',
  'Post-Play (Tank)'
] as const;
export type Skill = (typeof SKILL_OPTIONS)[number];

export const SKILL_ICONS: Record<Skill, string> = {
  '3-Point (Sniper)': '🎯',
  'Rebound (Glas-Cleaner)': '🧹',
  'Blocks (Blockmaschine)': '✋',
  'Verteidigung (Defense Monster)': '🛡️',
  'Passspiel (Playmaker)': '🤝',
  'Ballhandling (Crossover-King)': '🕹️',
  'Athletik (Highflyer)': '🦅',
  'Freiwurf (Mr. Automatik)': '💯',
  'Fastbreak (Turbo)': '⚡',
  'Motor (Energizer)': '🔋',
  'Post-Play (Tank)': '💪'
};

export type AnnouncementKind = 'hinweis' | 'wichtig' | 'dringend';

export interface Announcement {
  id: string;
  message: string;
  kind: AnnouncementKind;
  author_name: string;
  created_at: string;
  // Migration 0071: hinweis +7 Tage, wichtig +14 Tage ab created_at,
  // dringend null (läuft nie automatisch ab, nur über ended_at).
  expires_at: string | null;
  // Vom Trainer aktiv per "Beenden" gesetzt — unabhängig von expires_at.
  ended_at: string | null;
  // Ob beim Veröffentlichen ein Push angefordert wurde (bei 'dringend'
  // immer true) — bestimmt, ob api/notify.ts den Versand tatsächlich
  // auslöst, siehe dortigen Kommentar.
  push_requested: boolean;
}

// Migration 0071 — eine Zeile pro Spieler, der eine Meldung bestätigt hat.
export interface AnnouncementReadRow {
  id: string;
  announcement_id: string;
  player_id: string;
  created_at: string;
}

export interface CarpoolOffer {
  id: string;
  game_id: string;
  driver_player_id: string;
  seats: number;
  note: string | null;
  meeting_point: string | null;
  departure_time: string | null;
  return_trip: boolean;
  created_at: string;
}

export interface CarpoolClaim {
  id: string;
  offer_id: string;
  game_id: string;
  player_id: string | null;
  companion_name: string | null;
  created_at: string;
}

export interface CarpoolSeeker {
  game_id: string;
  player_id: string;
  created_at: string;
}

export const OFFICIATING_TASK_LABELS: Record<OfficiatingTaskType, string> = {
  uhr: '24-Sekunden-Uhr',
  anschreiber: 'Anschreiben',
  zeit: 'Zeit & Punkte'
};

export interface Player {
  id: string;
  name: string;
  team_id: string;
  auth_user_id: string | null;
  is_active: boolean;
  is_admin: boolean;
  is_captain: boolean;
  is_co_captain: boolean;
  officiating_exempt: boolean;
  position: PlayerPosition | null;
  height_cm: number | null;
  birth_date: string | null;
  photo_url: string | null;
  skills: string[];
  created_at: string;
  // Optionale, vom Verein vergebene Rückennummer (0-99, Migration 0059) —
  // nullable, noch keine Pflege-Oberfläche (siehe docs/design/tipoff-design/
  // elements/01-start-header/PROMPT.md).
  jersey_number: number | null;
}

export interface Trainer {
  id: string;
  name: string;
  email: string;
  club_id: string;
  team_id: string | null;
  is_club_admin: boolean;
  must_change_password: boolean;
  is_platform_admin?: boolean;
}

export interface Team {
  id: string;
  club_id: string;
  name: string;
  created_at: string;
}

export type ClubPlanStatus = 'trial' | 'active' | 'suspended';

export interface ClubSummary {
  name: string;
  plan_status: ClubPlanStatus;
  trial_ends_at: string | null;
}

export interface PlatformClub {
  id: string;
  name: string;
  plan_status: ClubPlanStatus;
  trial_ends_at: string | null;
  created_at: string;
  team_count: number;
  trainer_count: number;
}

export interface Viewer {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
  team_id: string;
  // Migration 0096 — Team-/Kampfgericht-Reiter sind für Betrachter
  // standardmäßig aus, pro Person in der Admin-Oberfläche einschaltbar.
  show_team: boolean;
  show_officiating: boolean;
}

export interface Game {
  id: string;
  team_id: string;
  game_date: string;
  game_time: string;
  opponent: string;
  is_home: boolean;
  trikot_override: TrikotSetId | null;
  location: string;
  squad_published: boolean;
  meeting_time_hall: string | null;
  meeting_time_carpool: string | null;
  meeting_point_carpool: string | null;
  final_score_us: number | null;
  final_score_opponent: number | null;
  stats_finalized_at: string | null;
  // Zeitpunkt der letzten nachträglichen Änderung/Löschung eines
  // game_stat_events-Eintrags (Migration 0079, Element 26 §4/§5) — gesetzt
  // vom recalc_game_score()-Trigger, NICHT bei einer ganz normalen neuen
  // Aktion (reines INSERT). Dashboard.tsx nutzt den Wechsel, um am
  // Live-Ticker kurz "korrigiert" statt einfach still den neuen Stand zu
  // zeigen.
  stats_corrected_at: string | null;
  squad_decline_pending: boolean;
  // Ratchet für die Viertelwechsel-Push (Migration 0042) — 0 = noch kein
  // Viertel angesagt. Wird in GamesAdmin.tsx genutzt, um "Tracking
  // zurücksetzen" auch dann anzuzeigen, wenn schon durch die Viertel
  // geklickt wurde, aber noch kein Punkt erfasst ist (sonst wäre der
  // Reset ausgerechnet in genau diesem Fall unsichtbar).
  last_announced_quarter: number;
  // Serverseitig geführtes "welches Viertel läuft gerade" (Migration 0074,
  // Element 24) — überlebt damit einen Reload oder eine Übernahme des
  // Trackings durch jemand anderen, siehe set_game_quarter()-RPC.
  current_quarter: number;
  // Dedup-Marker für die "Spiel gestartet"-Push (Migration 0057) — null bis
  // zum ersten wurfrelevanten game_stat_events-Eintrag, danach der
  // Zeitpunkt, zu dem die Push verschickt wurde. Vom Client nirgends
  // gesetzt, nur zur Vollständigkeit des Typs (select('*') liefert es
  // ohnehin mit).
  game_started_announced_at: string | null;
  created_at: string;
}

export type SquadConfirmation = 'pending' | 'confirmed' | 'declined';

export type DeclineReason = 'krank' | 'arbeit_schule' | 'urlaub' | 'anderer_grund';

export const DECLINE_REASON_LABELS: Record<DeclineReason, string> = {
  krank: 'Krank',
  arbeit_schule: 'Arbeit / Schule',
  urlaub: 'Urlaub',
  anderer_grund: 'Anderer Grund'
};

export interface GameSquadRow {
  game_id: string;
  player_id: string;
  is_selected: boolean;
  confirmation: SquadConfirmation;
  // Migration 0060 — nur bei confirmation === 'declined' gesetzt, sonst
  // beide null (respond_to_squad() räumt sie beim erneuten Zusagen ab).
  decline_reason: DeclineReason | null;
  decline_note: string | null;
}

export interface TrikotSet {
  id: TrikotSetId;
  label: string;
  current_holder_id: string | null;
  since: string | null;
}

export interface TrikotWashLogRow {
  id: string;
  set_id: TrikotSetId;
  player_id: string;
  game_id: string | null;
  created_at: string;
}

export interface TrikotTransferLogRow {
  id: string;
  set_id: TrikotSetId;
  from_player_id: string | null;
  // Migration 0067: nullable — "In der Halle abgelegt" statt an eine Person.
  to_player_id: string | null;
  created_at: string;
}

// Migration 0069 (Element 20 "Admin · Trikots") — manuelle Korrektur des
// Waschzählers ("Zähler ändern" / "Stände übertragen"), unabhängig vom
// game-gebundenen trikot_wash_log. Der tatsächliche Waschzähler eines
// Spielers ist washLog.length + Summe(delta) über diese Tabelle.
export interface TrikotWashAdjustmentLogRow {
  id: string;
  player_id: string;
  delta: number;
  reason: string | null;
  created_at: string;
}

// Migration 0067 — hält fest, dass die "Bitte nachtragen"-Nachfrage zu
// einem Spiel+Satz beantwortet wurde (Antwort "Nein", per
// resolve_trikot_ask_no()). Trägt anders als eine bestätigte Übernahme
// KEINEN Waschzähler nach, siehe trikots.ts.
export interface TrikotAskResolutionRow {
  id: string;
  game_id: string;
  set_id: TrikotSetId;
  created_at: string;
}

// Wer war laut Rotation vorgeschlagen, wer hat am Ende tatsächlich
// bestätigt? Beantwortet die Frage "wurde der Vorschlag abgelehnt und wer
// wurde stattdessen gewählt?", ohne dass das nachträglich erfragt werden
// muss — siehe Migration 0052.
export interface TrikotHandoverLogRow {
  id: string;
  game_id: string;
  set_id: TrikotSetId;
  suggested_player_id: string | null;
  confirmed_player_id: string;
  changed_by_label: string;
  created_at: string;
}

export interface OfficiatingGame {
  id: string;
  game_date: string;
  game_time: string | null;
  opponent_teams: string;
  opponent: string | null;
  location: string;
}

export function officiatingGameLabel(game: Pick<OfficiatingGame, 'opponent_teams' | 'opponent'>): string {
  return game.opponent ? `${game.opponent_teams} vs. ${game.opponent}` : game.opponent_teams;
}

export interface OfficiatingTeam {
  id: string;
  name: string;
}

export interface OfficiatingTask {
  id: string;
  officiating_game_id: string;
  task_type: OfficiatingTaskType;
  assigned_player_id: string | null;
}

export interface OfficiatingAssignmentLogRow {
  id: string;
  officiating_task_id: string;
  from_player_id: string | null;
  to_player_id: string | null;
  changed_by_label: string;
  created_at: string;
}

export interface Training {
  id: string;
  // Wiederkehrendes wöchentliches Training (weekday gesetzt, specific_date
  // null) ODER ein einzelner Sondertermin innerhalb einer Ferienzeit
  // (specific_date gesetzt, weekday null, override_id verweist auf die
  // Ferienzeit) — nie beides zugleich, siehe Constraint
  // trainings_weekday_or_date.
  weekday: string | null;
  start_time: string;
  end_time: string;
  location: string;
  specific_date: string | null;
  override_id: string | null;
}

export type TrainingDeclineReason = 'krank' | 'arbeit_schule' | 'termin' | 'anderer_grund';

export const TRAINING_DECLINE_REASON_LABELS: Record<TrainingDeclineReason, string> = {
  krank: 'Krank',
  arbeit_schule: 'Arbeit / Schule',
  termin: 'Termin',
  anderer_grund: 'Anderer Grund'
};

export interface TrainingRsvpRow {
  training_id: string;
  session_date: string;
  player_id: string;
  is_attending: boolean;
  // Migration 0062 — nur bei is_attending === false gesetzt, sonst beide
  // null (Absage-Grund ist eigenständig von game_squad.decline_reason, hat
  // hier "Termin" statt "Urlaub" — Urlaub läuft über player_absences).
  decline_reason: TrainingDeclineReason | null;
  decline_note: string | null;
  created_at: string;
  // Migration 0095 — vom Spieler selbst mitgebrachte Gäste, erscheinen in
  // der Zusagen-Liste als "+1 <Name>".
  guest_names: string[];
}

// Ferienzeiten/Sonderregelungen: ein Zeitraum mit einem Modus —
// 'regular' (reine Dokumentation, ändert nichts), 'cancelled' (alle
// regulären wöchentlichen Trainings in [start_date, end_date] entfallen
// ersatzlos) oder 'special' (dasselbe, aber es gelten stattdessen die
// einzeln unter `trainings.override_id` verknüpften Sondertermine, siehe
// Training.specific_date unten). Siehe nextTrainingOccurrences() in
// lib/trainingSchedule.ts.
export interface TrainingOverride {
  id: string;
  start_date: string;
  end_date: string;
  mode: 'regular' | 'cancelled' | 'special';
  note: string | null;
  created_at: string;
}

export function benoetigterSatz(game: Pick<Game, 'is_home' | 'trikot_override'>): TrikotSetId {
  return game.trikot_override ?? (game.is_home ? 'weiss' : 'schwarz');
}

export interface MeetingPoint {
  label: string;
  time: string | null;
  place: string | null;
}

// Heimspiele haben nur einen Treffpunkt (die Halle). Auswärtsspiele können
// zusätzlich einen Fahrgemeinschaft-Treffpunkt haben, für alle die nicht
// direkt zur gegnerischen Halle fahren.
export function meetingPoints(
  game: Pick<Game, 'is_home' | 'meeting_time_hall' | 'meeting_time_carpool' | 'meeting_point_carpool'>
): MeetingPoint[] {
  const points: MeetingPoint[] = [];
  if (game.meeting_time_carpool || game.meeting_point_carpool) {
    points.push({
      label: 'Fahrgemeinschaft',
      time: game.meeting_time_carpool,
      place: game.meeting_point_carpool
    });
  }
  if (game.meeting_time_hall) {
    points.push({
      label: game.is_home ? 'Halle' : 'direkt an der Halle',
      time: game.meeting_time_hall,
      place: null
    });
  }
  return points;
}

export interface PlayerAbsence {
  id: string;
  player_id: string;
  start_date: string;
  end_date: string;
  note: string | null;
  created_at: string;
}

// Zeitraum statt einzelner Absage-Zeilen: ein Termin/Spiel "fällt in" einen
// Urlaub, wenn sein Datum im [start_date, end_date]-Bereich liegt.
export function playerAbsenceOn(
  absences: Pick<PlayerAbsence, 'player_id' | 'start_date' | 'end_date'>[],
  playerId: string,
  dateIso: string
): boolean {
  return absences.some((a) => a.player_id === playerId && dateIso >= a.start_date && dateIso <= a.end_date);
}

export type StatTeam = 'us' | 'opponent';

export type StatType =
  | 'fg2_made'
  | 'fg2_miss'
  | 'fg3_made'
  | 'fg3_miss'
  | 'ft_made'
  | 'ft_miss'
  // 'rebound' bleibt für schon erfasste, alte Events gültig — neue
  // Erfassungen unterscheiden seit Element 24 DEF/OFF (siehe Migration
  // 0074), zählen im Box-Score aber weiterhin gemeinsam als "Reb".
  | 'rebound'
  | 'rebound_def'
  | 'rebound_off'
  | 'assist'
  | 'steal'
  | 'block'
  | 'turnover'
  | 'foul';

// Nur diese drei zählen für den Punktestand — auch beim Gegner, für den nur
// der Punktestand getrackt wird (siehe game_stat_events_opponent_scoring_only
// in Migration 0028), kein voller Box-Score.
export const STAT_POINT_VALUES: Partial<Record<StatType, number>> = {
  fg2_made: 2,
  fg3_made: 3,
  ft_made: 1
};

export const STAT_TYPE_LABELS: Record<StatType, string> = {
  fg2_made: '2er ✓',
  fg2_miss: '2er ✗',
  fg3_made: '3er ✓',
  fg3_miss: '3er ✗',
  ft_made: 'FW ✓',
  ft_miss: 'FW ✗',
  rebound: 'Rebound',
  rebound_def: 'Reb DEF',
  rebound_off: 'Reb OFF',
  assist: 'Assist',
  steal: 'Steal',
  block: 'Block',
  turnover: 'Turnover',
  foul: 'Foul'
};

export interface GameStatEvent {
  id: string;
  game_id: string;
  team: StatTeam;
  player_id: string | null;
  quarter: number;
  stat_type: StatType;
  created_by_name: string;
  created_at: string;
}

export interface GameStatSessionState {
  holder_name: string;
  started_at: string;
  last_heartbeat: string;
  is_me: boolean;
}

export interface GameCourtState {
  game_id: string;
  on_court_player_ids: string[];
  updated_at: string;
}

export interface GamePlayerNumber {
  game_id: string;
  player_id: string;
  number: number;
}

// Historie jeder Aufstellungsänderung (Startaufstellung + jede Einwechslung)
// mit Zeitstempel — anders als game_court_state (hält nur den *aktuellen*
// Stand, wird bei jedem Wechsel überschrieben) für die +/- -Berechnung nötig,
// die für jeden Korb wissen muss, wer zu diesem Zeitpunkt auf dem Feld stand.
export interface GameLineupLogRow {
  id: string;
  game_id: string;
  on_court_player_ids: string[];
  created_at: string;
}

// Liga-Tabelle vom DBB (Migration 0056) — per Scraping befüllt, siehe
// api/sync-league-standings.ts.
export interface LeagueStandingRow {
  id: string;
  liga_id: string;
  rang: number;
  team_name: string;
  is_own_team: boolean;
  spiele: number;
  siege: number;
  niederlagen: number;
  punkte: number;
  koerbe_erzielt: number;
  koerbe_erhalten: number;
  diff: number;
  updated_at: string;
}

// Singleton-Zeile (id=1), vom Sync-Job bei jedem Lauf aktualisiert — siehe
// Migration 0065 und api/sync-league-standings.ts. Erlaubt dem Tabellen-
// Reiter, einen fehlgeschlagenen Sync vom bloßen "noch nicht wieder
// gelaufen" zu unterscheiden, ohne den letzten guten Stand in
// league_standings zu verlieren.
export interface StandingsSyncStatus {
  id: 1;
  liga_id: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}

// Mannschaftskasse (Element "Teamkasse", Migration 0102) — category ist
// bewusst eine feste Liste statt Freitext, damit Icon/Label im Ledger immer
// eindeutig sind. 'strafe' ist schon mit dabei für den geplanten zweiten
// Schritt (Strafenkatalog), der Buchungen mit dieser Kategorie erzeugen wird.
export type TeamCashCategory = 'beitrag' | 'strafe' | 'ausruestung' | 'event' | 'fahrtkosten' | 'sonstiges';

export const TEAM_CASH_CATEGORIES: TeamCashCategory[] = ['beitrag', 'strafe', 'ausruestung', 'event', 'fahrtkosten', 'sonstiges'];

export const TEAM_CASH_CATEGORY_LABELS: Record<TeamCashCategory, string> = {
  beitrag: 'Beitrag',
  strafe: 'Strafe',
  ausruestung: 'Ausrüstung',
  event: 'Teamevent',
  fahrtkosten: 'Fahrtkosten',
  sonstiges: 'Sonstiges'
};

export interface TeamCashTransaction {
  id: string;
  team_id: string;
  booked_on: string;
  type: 'income' | 'expense';
  category: TeamCashCategory;
  amount: number;
  description: string;
  player_id: string | null;
  booked_by_name: string;
  created_at: string;
}

// Strafenkatalog (Migration 0103) — fine_catalog sind wiederverwendbare,
// pro Team frei verwaltbare Vorlagen (nur zum schnelleren Vergeben, keine
// Historie). fine_assignments sind die tatsächlich vergebenen Strafen:
// label/amount sind eine Kopie der Vorlage zum Vergabezeitpunkt (kein FK),
// damit eine später geänderte/gelöschte Vorlage die Historie nicht verändert.
// paid_at ist null solange offen — erst "Als bezahlt markieren"
// (mark_fine_paid RPC) erzeugt die zugehörige Teamkassen-Buchung.
export interface FineCatalogEntry {
  id: string;
  team_id: string;
  label: string;
  default_amount: number;
  created_at: string;
}

export interface FineAssignment {
  id: string;
  team_id: string;
  player_id: string;
  label: string;
  amount: number;
  note: string;
  assigned_by_name: string;
  assigned_at: string;
  paid_at: string | null;
  team_cash_transaction_id: string | null;
}

export type GameResult = 'sieg' | 'niederlage' | 'unentschieden';

// "us" vs. "opponent" statt "home"/"away", damit Sieg/Niederlage unabhängig
// vom Heimrecht direkt aus dem Vergleich der beiden Endstände folgt.
export function gameResult(game: Pick<Game, 'final_score_us' | 'final_score_opponent'>): GameResult | null {
  if (game.final_score_us == null || game.final_score_opponent == null) return null;
  if (game.final_score_us > game.final_score_opponent) return 'sieg';
  if (game.final_score_us < game.final_score_opponent) return 'niederlage';
  return 'unentschieden';
}
