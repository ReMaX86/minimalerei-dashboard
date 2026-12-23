import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorNote } from '../components/ErrorNote';
import { Sparkline } from '../components/TeamCashCard';
import { TeamCashCategoryIcon } from '../components/TeamCashIcons';
import { fmtDateShort, fmtEuro } from '../lib/format';
import {
  TEAM_CASH_CATEGORIES,
  TEAM_CASH_CATEGORY_LABELS,
  type Player,
  type TeamCashCategory,
  type TeamCashTransaction
} from '../types/database';

// Reine Buchungsliste + Kassenstand für alle (RLS "team_cash_transactions
// select" erlaubt jedem mit Teamzugriff) — Erfassen/Löschen nur für
// Trainer/Admin (isAdmin, siehe AuthContext), RLS deckt das serverseitig
// ohnehin ab. Kein eigener Bottom-Nav-Reiter (siehe Migration 0102-Kommentar
// bzw. Konzept-Absprache) — Einstieg über die Dashboard-Karte TeamCashCard.

function BackChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}
function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

// Eigenes Dropdown statt <select> fürs Kategorie-Feld: ein natives <select>
// lässt sich per Klick nicht zuverlässig wieder zuklappen (Browser-/
// OS-Picker regeln das Öffnen/Schließen selbst) — hier übernimmt der
// Backdrop-Klick das Schließen, ein erneuter Klick auf den Button landet
// (da der Backdrop während offenem Zustand alles überlagert) ebenfalls auf
// dem Backdrop und klappt zu.
function CategoryPicker({ value, onChange }: { value: TeamCashCategory; onChange: (category: TeamCashCategory) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" className="input flex items-center justify-between gap-2" onClick={() => setOpen((o) => !o)}>
        <span className="flex items-center gap-2 text-to-text">
          <TeamCashCategoryIcon category={value} size={16} />
          {TEAM_CASH_CATEGORY_LABELS[value]}
        </span>
        <ChevronDownIcon className={`shrink-0 text-to-text3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-[71] overflow-hidden rounded-to-md border border-to-line bg-to-surface2 shadow-lg">
            {TEAM_CASH_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                className={`flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-[15px] ${c === value ? 'font-semibold text-to-accent' : 'text-to-text'}`}
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
              >
                <TeamCashCategoryIcon category={c} size={16} />
                {TEAM_CASH_CATEGORY_LABELS[c]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function monthLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  const label = d.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function signedAmount(r: Pick<TeamCashTransaction, 'type' | 'amount'>): number {
  return r.type === 'income' ? Number(r.amount) : -Number(r.amount);
}

function BookingSheet({
  players,
  bookedByName,
  teamId,
  onCancel,
  onSaved
}: {
  players: Player[];
  bookedByName: string;
  teamId: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [type, setType] = useState<'income' | 'expense'>('income');
  const [category, setCategory] = useState<TeamCashCategory>('beitrag');
  const [amount, setAmount] = useState('');
  const [bookedOn, setBookedOn] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [playerId, setPlayerId] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const value = Number(amount.replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) {
      setError('Bitte einen gültigen Betrag eingeben.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: insertError } = await supabase.from('team_cash_transactions').insert({
        team_id: teamId,
        booked_on: bookedOn,
        type,
        category,
        amount: value,
        description: description.trim(),
        player_id: playerId || null,
        booked_by_name: bookedByName
      });
      if (insertError) throw insertError;
      onSaved();
    } catch {
      setError('Buchung konnte nicht gespeichert werden.');
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onCancel}>
      <div
        className="flex w-full max-w-lg flex-col gap-3.5 rounded-t-[24px] border border-to-line bg-to-surface2 p-5 sm:rounded-b-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-[19px] font-semibold -tracking-[0.01em] text-to-text">Buchung erfassen</h2>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            className={`h-11 rounded-to-md text-sm font-semibold transition ${type === 'income' ? 'bg-to-accent text-to-onAccent' : 'bg-to-surface text-to-text2'}`}
            onClick={() => setType('income')}
          >
            Einnahme
          </button>
          <button
            type="button"
            className={`h-11 rounded-to-md text-sm font-semibold transition ${type === 'expense' ? 'bg-to-danger text-to-onAccent' : 'bg-to-surface text-to-text2'}`}
            onClick={() => setType('expense')}
          >
            Ausgabe
          </button>
        </div>

        <CategoryPicker value={category} onChange={setCategory} />

        <div className="grid grid-cols-2 gap-2.5">
          <input
            type="text"
            inputMode="decimal"
            className="input text-right"
            placeholder="Betrag in €"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <input type="date" className="input" value={bookedOn} onChange={(e) => setBookedOn(e.target.value)} />
        </div>

        <select className="input" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
          <option value="">Kein Spieler verknüpft</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          className="input"
          placeholder="Notiz (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        {error && <ErrorNote message={error} />}

        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" disabled={saving} className="btn-primary !h-[50px] text-[15px]" onClick={submit}>
            {saving ? 'Speichere…' : 'Speichern'}
          </button>
          <button type="button" disabled={saving} className="btn-secondary !h-[50px] text-[15px]" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function TeamCash() {
  const navigate = useNavigate();
  const { activeTeamId, isAdmin, trainer, player } = useAuth();
  const [rows, setRows] = useState<TeamCashTransaction[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeTeamId) return;
    const [txRes, playersRes] = await Promise.all([
      supabase
        .from('team_cash_transactions')
        .select('*')
        .eq('team_id', activeTeamId)
        .order('booked_on', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase.from('players').select('*').eq('team_id', activeTeamId).eq('is_active', true).order('name')
    ]);
    setRows((txRes.data as TeamCashTransaction[]) ?? []);
    setPlayers((playersRes.data as Player[]) ?? []);
  }, [activeTeamId]);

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

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      const { error: deleteError } = await supabase.from('team_cash_transactions').delete().eq('id', id);
      if (deleteError) throw deleteError;
      await load();
    } catch {
      setError('Buchung konnte nicht gelöscht werden.');
    } finally {
      setDeletingId(null);
    }
  }

  const playersById = new Map(players.map((p) => [p.id, p]));
  const balance = rows.reduce((sum, r) => sum + signedAmount(r), 0);

  // Sparkline über die gesamte Historie (chronologisch pro Buchung, nicht
  // monatlich wie auf der Startseite — hier ist Platz für mehr Detail).
  const chronological = [...rows].sort(
    (a, b) => a.booked_on.localeCompare(b.booked_on) || a.created_at.localeCompare(b.created_at)
  );
  let running = 0;
  const sparkline = chronological.map((r) => {
    running += signedAmount(r);
    return running;
  });

  const groups: { monthKey: string; rows: TeamCashTransaction[] }[] = [];
  for (const r of rows) {
    const monthKey = r.booked_on.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last?.monthKey === monthKey) last.rows.push(r);
    else groups.push({ monthKey, rows: [r] });
  }

  return (
    <div className="min-h-screen bg-to-bg pb-10">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-to-divider bg-to-surface px-4 py-3">
        <button type="button" onClick={() => navigate(-1)} className="flex shrink-0 items-center gap-1 text-sm font-semibold text-to-text2">
          <BackChevronIcon />
          Zurück
        </button>
        <p className="min-w-0 flex-1 truncate text-right text-sm font-bold text-to-text">Mannschaftskasse</p>
      </div>

      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-4">
        {error && <ErrorNote message={error} />}
        {loading && <LoadingSpinner label />}

        {!loading && (
          <>
            <div className="card flex flex-col gap-4 !p-5">
              <span className="to-label">KASSENSTAND</span>
              <div className="flex items-end justify-between gap-3.5">
                <span className="to-data text-[40px] font-semibold leading-none text-to-text">{fmtEuro(balance)}</span>
                <Sparkline values={sparkline} width={140} height={52} />
              </div>
            </div>

            {isAdmin && (
              <button type="button" className="btn-primary w-full text-base" onClick={() => setSheetOpen(true)}>
                + Buchung erfassen
              </button>
            )}

            {rows.length === 0 ? (
              <p className="py-10 text-center text-sm text-to-text3">Noch keine Buchungen.</p>
            ) : (
              groups.map((group) => (
                <div key={group.monthKey} className="flex flex-col gap-2">
                  <span className="to-label px-1">{monthLabel(group.rows[0].booked_on)}</span>
                  <div className="card flex flex-col divide-y divide-to-divider !p-0">
                    {group.rows.map((r) => {
                      const linkedPlayer = r.player_id ? playersById.get(r.player_id) : undefined;
                      return (
                        <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-to-surface2 text-to-text2">
                            <TeamCashCategoryIcon category={r.category} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-semibold text-to-text">
                              {TEAM_CASH_CATEGORY_LABELS[r.category]}
                              {linkedPlayer ? ` · ${linkedPlayer.name}` : ''}
                            </p>
                            {r.description && <p className="truncate text-[12px] text-to-text3">{r.description}</p>}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-0.5">
                            <span className={`to-data text-[14px] font-semibold ${r.type === 'income' ? 'text-to-accent' : 'text-to-dangerText'}`}>
                              {r.type === 'income' ? '+' : '−'}
                              {fmtEuro(Number(r.amount))}
                            </span>
                            <span className="text-[11px] text-to-text3">{fmtDateShort(r.booked_on)}</span>
                          </div>
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={deletingId === r.id}
                              onClick={() => handleDelete(r.id)}
                              className="shrink-0 text-to-text3 disabled:opacity-40"
                              aria-label="Buchung löschen"
                            >
                              <TrashIcon />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </>
        )}
      </div>

      {sheetOpen && activeTeamId && (
        <BookingSheet
          players={players}
          bookedByName={trainer?.name ?? player?.name ?? 'Trainer'}
          teamId={activeTeamId}
          onCancel={() => setSheetOpen(false)}
          onSaved={() => {
            setSheetOpen(false);
            load();
          }}
        />
      )}
    </div>
  );
}
