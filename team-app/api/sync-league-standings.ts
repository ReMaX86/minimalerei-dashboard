import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as cheerio from 'cheerio';

// Holt die Liga-Tabelle vom DBB (basketball-bund.net) und schreibt sie in
// public.league_standings (Migration 0056) — auf Nutzeranfrage, um die
// offizielle Tabelle direkt in der App zu zeigen. Der DBB bietet dafür
// keine öffentliche API (alte, rein serverseitig gerenderte JSP-Anwendung,
// der sichtbare "Export (Excel)"-Button ruft eine JS-Funktion auf statt
// einer festen URL) — die Daten kommen daher per Scraping der öffentlich
// erreichbaren HTML-Tabellenseite.
//
// Aufgerufen per pg_cron (wie die anderen Erinnerungsarten), siehe README
// "Liga-Tabelle" für die Einrichtung — seit Migration 0066 zusätzlich per
// "Jetzt aktualisieren"-Button im Adminbereich (siehe StandingsSyncSettings.tsx).
//
// ACHTUNG: die HTML-Struktur der DBB-Seite konnte beim Bauen dieser Funktion
// nicht live geprüft werden (Netzwerkbeschränkung der Entwicklungsumgebung)
// — die Parsing-Logik unten ist deshalb bewusst robust gegen genaue
// Klassennamen/verschachtelte Tags gehalten (sucht die Tabelle über ihre
// Kopfzeilen-Texte "Rang"/"Name" statt über CSS-Selektoren, ordnet Spalten
// über die Kopfzeilen-Reihenfolge zu). Liefert die Seite unerwartet 0 Zeilen,
// wird die bestehende Tabelle NICHT gelöscht (lieber ein veralteter Stand
// als eine leere Tabelle in der App) — sichtbar am Response-Feld
// "skipped": "no_rows_parsed".
//
// Bewusst KOMPLETT ohne eigene lokale Imports (siehe ausführliche Begründung
// in send-training-reminders.ts — Vercel bündelt für api/-Functions dieses
// Projekts keine lokalen Dateiabhängigkeiten).

interface ParsedRow {
  rang: number;
  teamName: string;
  spiele: number;
  siege: number;
  niederlagen: number;
  punkte: number;
  koerbeErzielt: number;
  koerbeErhalten: number;
  diff: number;
  isOwnTeam: boolean;
}

// Buchstaben-only-Vergleich statt direktem String-Vergleich: macht den
// Abgleich robust gegen eine mögliche falsche Zeichenkodierung der alten
// JSP-Seite (Umlaute könnten als Mojibake ankommen) — nicht-Buchstaben
// (inkl. eines falsch kodierten "ü") fallen dabei einfach weg.
function normalizeTeamKey(name: string): string {
  return name.replace(/[^a-zA-Z]/g, '').toLowerCase();
}

// Nur für die Fehlersuche am "no_rows_parsed"-Fall (siehe Kommentar oben):
// zeigt, wie viele Tabellen die Seite tatsächlich enthält und was in deren
// erster Zeile steht, damit sich parseStandings() ohne Netzwerkzugriff aus
// der Entwicklungsumgebung heraus anhand echter Antworten nachschärfen lässt.
function debugTables(html: string): { tableCount: number; iframeCount: number; samples: string[] } {
  const $ = cheerio.load(html);
  const samples: string[] = [];
  $('table').each((i, tbl) => {
    if (i >= 10) return;
    const texts = $(tbl).find('tr').first().children('td, th').map((__, el) => $(el).text().trim()).get();
    samples.push(`#${i} (${texts.length} Zellen): ${texts.join(' | ')}`.slice(0, 300));
  });
  return { tableCount: $('table').length, iframeCount: $('iframe').length, samples };
}

function parseStandings(html: string): ParsedRow[] {
  const $ = cheerio.load(html);
  let headerCells: ReturnType<typeof $> | null = null;
  let dataTable: ReturnType<typeof $> | null = null;

  $('table').each((_, tbl) => {
    if (dataTable) return;
    const $tbl = $(tbl);
    // Bewusst .children() statt .find(): jede Kopfzeilen-Zelle der echten
    // DBB-Seite verschachtelt ihr Label in eine eigene kleine Tabelle
    // (<td><table><tr><td>Rang</td></tr></table></td>) — .find('td') würde
    // sowohl die äußere als auch die innere Zelle treffen und die
    // Spaltenzuordnung dadurch verdoppeln/verschieben (live so aufgefallen:
    // "Name" landete auf den Werten der "Spiele"-Spalte usw.). .children()
    // bleibt bei den direkten Kind-Zellen der Zeile, .text() liest trotzdem
    // den kompletten (verschachtelten) Zellinhalt korrekt aus.
    const firstRowCells = $tbl.find('tr').first().children('td, th');
    const headerTexts = firstRowCells.map((__, el) => $(el).text().trim().toLowerCase()).get();
    if (headerTexts.some((t) => t.includes('rang')) && headerTexts.some((t) => t.includes('name'))) {
      dataTable = $tbl;
      headerCells = firstRowCells;
    }
  });

  if (!dataTable || !headerCells) return [];

  const headerTexts = (headerCells as ReturnType<typeof $>).map((_, el) => $(el).text().trim().toLowerCase()).get();
  const colIndex = (needle: string) => headerTexts.findIndex((t) => t.includes(needle));
  const idxRang = colIndex('rang');
  const idxName = colIndex('name');
  const idxSpiele = colIndex('spiele');
  const idxWL = colIndex('w/l');
  const idxPkte = colIndex('pkte');
  const idxKoerbe = colIndex('körbe') !== -1 ? colIndex('körbe') : colIndex('korbe');
  const idxDiff = colIndex('diff');

  const rows: ParsedRow[] = [];
  (dataTable as ReturnType<typeof $>)
    .find('tr')
    .slice(1)
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cellText = (i: number) => (i >= 0 && i < cells.length ? $(cells.get(i)).text().trim() : '');

      const rang = parseInt(cellText(idxRang), 10);
      const teamName = cellText(idxName);
      if (!teamName || Number.isNaN(rang)) return;

      const spiele = parseInt(cellText(idxSpiele), 10) || 0;
      const [siegeStr, niederlagenStr] = cellText(idxWL).split('/');
      const siege = parseInt(siegeStr ?? '', 10) || 0;
      const niederlagen = parseInt(niederlagenStr ?? '', 10) || 0;
      const punkte = parseInt(cellText(idxPkte), 10) || 0;
      const [erzieltStr, erhaltenStr] = cellText(idxKoerbe).split(':').map((s) => s.trim());
      const koerbeErzielt = parseInt(erzieltStr ?? '', 10) || 0;
      const koerbeErhalten = parseInt(erhaltenStr ?? '', 10) || 0;
      const parsedDiff = parseInt(cellText(idxDiff), 10);
      const diff = Number.isNaN(parsedDiff) ? koerbeErzielt - koerbeErhalten : parsedDiff;

      rows.push({
        rang,
        teamName,
        spiele,
        siege,
        niederlagen,
        punkte,
        koerbeErzielt,
        koerbeErhalten,
        diff,
        isOwnTeam: normalizeTeamKey(teamName).includes('wlfrath')
      });
    });

  return rows;
}

// Synchronisiert GENAU EINE Mannschaft (eigene Liga-ID, eigene
// league_standings-Zeilen) — seit Migration 0084/0081 ist "die eine
// globale Liga-Tabelle" keine gültige Annahme mehr, jede Mannschaft hat
// ihre eigene standings_sync_status-Zeile (team_id statt der früheren
// Singleton-Zeile mit id=1).
async function syncTeam(
  supabase: SupabaseClient,
  teamId: string
): Promise<
  | { ok: true; updated: number; ligaId: string }
  | { ok: true; skipped: string; diag: ReturnType<typeof debugTables> }
  | { ok: false; status: number; error: string; details?: string }
> {
  // Liga-ID kommt seit Migration 0066 aus der Datenbank (im Adminbereich
  // editierbar) statt aus der Vercel-Env-Var DBB_LIGA_ID — die Env-Var
  // bleibt nur als Fallback, falls die Sync-Status-Zeile unerwartet fehlt.
  const { data: statusRow } = await supabase
    .from('standings_sync_status')
    .select('liga_id')
    .eq('team_id', teamId)
    .maybeSingle();
  const ligaId = (statusRow as { liga_id: string } | null)?.liga_id || process.env.DBB_LIGA_ID || '54636';

  // Element 10 "Spielplan/Ergebnisse/Tabelle": jeder Lauf trägt sich hier
  // ein (Erfolg oder Fehler), damit der Tabellen-Reiter einen "letzte
  // Aktualisierung fehlgeschlagen"-Hinweis zeigen kann, ohne den letzten
  // guten Stand in league_standings selbst zu verlieren.
  const nowIso = new Date().toISOString();
  await supabase.from('standings_sync_status').update({ last_attempt_at: nowIso }).eq('team_id', teamId);

  async function fail(message: string) {
    await supabase.from('standings_sync_status').update({ last_error: message }).eq('team_id', teamId);
  }

  let html: string;
  try {
    const response = await fetch(`https://www.basketball-bund.net/index.jsp?Action=102&liga_id=${ligaId}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TBWTeamApp/1.0)' }
    });
    if (!response.ok) {
      await fail(`DBB-Seite antwortete mit Status ${response.status}.`);
      return { ok: false, status: 502, error: 'DBB-Seite nicht erreichbar.', details: String(response.status) };
    }
    html = await response.text();
  } catch (err) {
    await fail((err as Error).message);
    return { ok: false, status: 502, error: 'DBB-Seite nicht erreichbar.', details: (err as Error).message };
  }

  const rows = parseStandings(html);
  if (rows.length === 0) {
    const diag = debugTables(html);
    await fail('Keine Zeilen aus der DBB-Seite geparst.');
    return { ok: true, skipped: 'no_rows_parsed', diag };
  }

  const { error: deleteError } = await supabase.from('league_standings').delete().eq('team_id', teamId);
  if (deleteError) {
    await fail(deleteError.message);
    return { ok: false, status: 500, error: 'Alte Tabelle konnte nicht gelöscht werden.', details: deleteError.message };
  }

  const { error: insertError } = await supabase.from('league_standings').insert(
    rows.map((r) => ({
      team_id: teamId,
      liga_id: ligaId,
      rang: r.rang,
      team_name: r.teamName,
      is_own_team: r.isOwnTeam,
      spiele: r.spiele,
      siege: r.siege,
      niederlagen: r.niederlagen,
      punkte: r.punkte,
      koerbe_erzielt: r.koerbeErzielt,
      koerbe_erhalten: r.koerbeErhalten,
      diff: r.diff
    }))
  );
  if (insertError) {
    await fail(insertError.message);
    return { ok: false, status: 500, error: 'Tabelle konnte nicht gespeichert werden.', details: insertError.message };
  }

  await supabase.from('standings_sync_status').update({ last_success_at: nowIso, last_error: null }).eq('team_id', teamId);
  return { ok: true, updated: rows.length, ligaId };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    res.status(500).json({ error: 'Server ist nicht vollständig konfiguriert.' });
    return;
  }

  // Zwei Aufrufer: der tägliche pg_cron-Job (Webhook-Secret, wie bei den
  // anderen api/-Functions) UND der "Jetzt aktualisieren"-Button im
  // Adminbereich (echte Trainer/Admin-Session statt eines dem Client
  // bekannten Secrets). Für Letzteres wird der mitgeschickte
  // Supabase-Access-Token gegen is_trainer() UND can_access_team(teamId)
  // geprüft — dieselben security-definer Funktionen, die auch die
  // Admin-Unterseiten für Mehrfach-Team-Trainer absichern (Migration 0084).
  const webhookSecret = process.env.PUSH_WEBHOOK_SECRET;
  const hasValidWebhookSecret = !!webhookSecret && req.headers['x-webhook-secret'] === webhookSecret;

  const bodyTeamId = typeof req.body?.teamId === 'string' ? req.body.teamId : null;

  let isAdminRequest = false;
  if (!hasValidWebhookSecret) {
    const authHeader = req.headers.authorization;
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
    if (authHeader?.startsWith('Bearer ') && anonKey && bodyTeamId) {
      const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
      const [{ data: isTrainer }, { data: canAccess }] = await Promise.all([
        userClient.rpc('is_trainer'),
        userClient.rpc('can_access_team', { p_team_id: bodyTeamId })
      ]);
      isAdminRequest = isTrainer === true && canAccess === true;
    }
  }

  if (!hasValidWebhookSecret && !isAdminRequest) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Admin-Button kennt die aktive Mannschaft (teamId im Request-Body) und
  // synchronisiert nur diese. Der Webhook/pg_cron-Aufruf kennt dagegen
  // keine bestimmte Mannschaft (ruft dieselbe URL ohne Body auf wie vor
  // der Mehrfach-Mannschaften-Umstellung) — läuft deshalb über jede
  // Mannschaft, die überhaupt eine Liga-ID hinterlegt hat.
  if (isAdminRequest && bodyTeamId) {
    const result = await syncTeam(supabase, bodyTeamId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, details: result.details });
      return;
    }
    res.status(200).json('skipped' in result ? { skipped: result.skipped, diag: result.diag } : { updated: result.updated, ligaId: result.ligaId });
    return;
  }

  const { data: teamRows, error: teamsError } = await supabase.from('standings_sync_status').select('team_id');
  if (teamsError) {
    res.status(500).json({ error: 'Mannschaften konnten nicht geladen werden.', details: teamsError.message });
    return;
  }

  const results: Record<string, unknown> = {};
  for (const row of (teamRows as { team_id: string }[] | null) ?? []) {
    results[row.team_id] = await syncTeam(supabase, row.team_id);
  }
  res.status(200).json({ teams: results });
}
