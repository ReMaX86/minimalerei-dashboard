// Parst den iCalendar-Export (.ics) des Spielplans von basketball-bund.net, damit
// Trainer:innen Spieltermine importieren statt sie von Hand einzutragen (Admin ·
// Spiele · "Spielplan importieren"). Gegen eine echte heruntergeladene Datei
// entwickelt und verifiziert (siehe PR-Beschreibung), nicht blind geraten — anders
// als beim ersten Anlauf des Liga-Tabellen-Scrapers, der an der echten HTML-Struktur
// scheiterte.
//
// Beobachtetes Format pro VEVENT (ein Beispiel):
//   SUMMARY:TuS 08 Lintorf Power Sonics-TB Wülfrath\, 212D522 (SpNr. 11)
//   LOCATION:White-Bear-Lake Platz 1 \, 40885\, Ratingen - Lintorf
//   DTSTART:20261004T110000Z
// "Heim-Gast, Liga-Code (SpNr. N)" — der Bindestrich zwischen Heim und Gast lässt
// sich nicht generisch auftrennen, da Vereinsnamen selbst Bindestriche enthalten
// (z. B. "Mettmann-Sport"). Stattdessen wird nach dem literalen eigenen Vereinsnamen
// als Präfix/Suffix gesucht. Einträge ohne Gegner (nur "TB Wülfrath-" bzw.
// "-TB Wülfrath") sind absichtlich gesetzte Spielfrei-Termine und werden
// ausgelassen.

export const OWN_CLUB_NAME = 'TB Wülfrath';

export interface ParsedDbbGame {
  gameDate: string; // YYYY-MM-DD, in Europe/Berlin
  gameTime: string; // HH:MM, in Europe/Berlin
  opponent: string;
  isHome: boolean;
  location: string;
  spNr: string | null;
}

// RFC 5545 TEXT-Escaping rückgängig machen: \, \; \\ und \n/\N.
function unescapeIcsText(value: string): string {
  return value.replace(/\\(.)/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

interface RawEvent {
  dtstart: string;
  summary: string;
  location: string;
}

function parseIcsEvents(icsText: string): RawEvent[] {
  // Zeilenumbrüche vereinheitlichen, dann "gefaltete" Zeilen (Fortsetzung mit
  // führendem Leerzeichen/Tab, siehe RFC 5545) wieder zusammenfügen.
  const unfolded = icsText.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const events: RawEvent[] = [];
  for (const block of blocks) {
    const body = block.split('END:VEVENT')[0];
    let dtstart = '';
    let summary = '';
    let location = '';
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim();
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).split(';')[0].toUpperCase();
      const value = line.slice(idx + 1);
      if (key === 'DTSTART') dtstart = value.trim();
      else if (key === 'SUMMARY') summary = unescapeIcsText(value);
      else if (key === 'LOCATION') location = unescapeIcsText(value);
    }
    if (dtstart && summary) events.push({ dtstart, summary, location });
  }
  return events;
}

function parseDtstartUtc(value: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)));
}

// Wandelt den UTC-Zeitpunkt in Datum/Uhrzeit der Berliner Ortszeit um (DBB liefert
// UTC-Zeitstempel) — über Intl statt eigener DST-Berechnung, damit der
// Sommer-/Winterzeit-Wechsel nicht von Hand nachgebaut werden muss.
function utcToBerlin(d: Date): { date: string; time: string } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
  const parts = fmt.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function parseSummary(rawSummary: string): { opponent: string; isHome: boolean; spNr: string | null } | null {
  const spNrMatch = /\(SpNr\.\s*(\d+)\)\s*$/i.exec(rawSummary);
  const spNr = spNrMatch ? spNrMatch[1] : null;
  const withoutSpNr = rawSummary.replace(/\s*\(SpNr\.\s*\d+\)\s*$/i, '').trim();
  const lastComma = withoutSpNr.lastIndexOf(',');
  const teamPair = (lastComma >= 0 ? withoutSpNr.slice(0, lastComma) : withoutSpNr).trim();

  const homePrefix = `${OWN_CLUB_NAME}-`;
  const awaySuffix = `-${OWN_CLUB_NAME}`;
  if (teamPair.startsWith(homePrefix)) {
    const opponent = teamPair.slice(homePrefix.length).trim();
    return opponent ? { opponent, isHome: true, spNr } : null; // kein Gegner = Spielfrei
  }
  if (teamPair.endsWith(awaySuffix)) {
    const opponent = teamPair.slice(0, teamPair.length - awaySuffix.length).trim();
    return opponent ? { opponent, isHome: false, spNr } : null; // kein Gegner = Spielfrei
  }
  return null; // unerwartetes Format — lieber auslassen als raten
}

// "Straße\, PLZ\, Ort" (DBB-Format mit 3 Teilen) → "Straße, PLZ Ort" (App-Konvention,
// siehe bestehende Spiele in GamesAdmin.tsx). Andere Teileanzahlen werden nur
// kommagetrennt zusammengesetzt, statt zu raten.
function formatLocation(raw: string): string {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 3) return `${parts[0]}, ${parts[1]} ${parts[2]}`;
  return parts.join(', ');
}

export function parseDbbSchedule(icsText: string): ParsedDbbGame[] {
  const games: ParsedDbbGame[] = [];
  for (const ev of parseIcsEvents(icsText)) {
    const utc = parseDtstartUtc(ev.dtstart);
    if (!utc) continue;
    const parsed = parseSummary(ev.summary);
    if (!parsed) continue; // Spielfrei oder unbekanntes Format
    const { date, time } = utcToBerlin(utc);
    games.push({
      gameDate: date,
      gameTime: time,
      opponent: parsed.opponent,
      isHome: parsed.isHome,
      location: formatLocation(ev.location),
      spNr: parsed.spNr
    });
  }
  games.sort((a, b) => (a.gameDate + a.gameTime).localeCompare(b.gameDate + b.gameTime));
  return games;
}
