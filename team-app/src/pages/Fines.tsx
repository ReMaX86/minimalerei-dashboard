import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorNote } from '../components/ErrorNote';
import { Dropdown } from '../components/Dropdown';
import { fmtDateShort, fmtEuro } from '../lib/format';
import type { FineAssignment, FineCatalogEntry, Player } from '../types/database';

// Strafenkatalog (Migration 0103) — zweiter Schritt nach der Mannschaftskasse.
// Vergeben/Katalog pflegen/als bezahlt markieren nur für Trainer/Admin
// (isAdmin), Ansicht für alle mit Teamzugriff ("Alle sehen alles", gleiche
// Linie wie bei der Mannschaftskasse). Eine Strafe landet NICHT sofort in
// der Teamkasse — erst "Als bezahlt markieren" (mark_fine_paid RPC) erzeugt
// die Buchung, bis dahin stapeln sich offene Strafen beim Spieler.

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />
    </svg>
  );
}
function BackChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

function AssignFineSheet({
  players,
  catalog,
  bookedByName,
  teamId,
  onCancel,
  onSaved
}: {
  players: Player[];
  catalog: FineCatalogEntry[];
  bookedByName: string;
  teamId: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [playerId, setPlayerId] = useState('');
  const [catalogId, setCatalogId] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function selectCatalogEntry(id: string) {
    setCatalogId(id);
    const entry = catalog.find((c) => c.id === id);
    if (entry) {
      setLabel(entry.label);
      setAmount(String(entry.default_amount));
    }
  }

  async function submit() {
    const value = Number(amount.replace(',', '.'));
    if (!playerId) {
      setError('Bitte einen Spieler auswählen.');
      return;
    }
    if (!label.trim()) {
      setError('Bitte einen Grund angeben.');
      return;
    }
    if (!Number.isFinite(value) || value <= 0) {
      setError('Bitte einen gültigen Betrag eingeben.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: insertError } = await supabase.from('fine_assignments').insert({
        team_id: teamId,
        player_id: playerId,
        label: label.trim(),
        amount: value,
        note: note.trim(),
        assigned_by_name: bookedByName
      });
      if (insertError) throw insertError;
      onSaved();
    } catch {
      setError('Strafe konnte nicht gespeichert werden.');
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
        <h2 className="text-[19px] font-semibold -tracking-[0.01em] text-to-text">Strafe vergeben</h2>

        <Dropdown value={playerId} onChange={setPlayerId} placeholder="Spieler auswählen…" options={players.map((p) => ({ value: p.id, label: p.name }))} />

        {catalog.length > 0 && (
          <Dropdown
            value={catalogId}
            onChange={selectCatalogEntry}
            placeholder="Vorlage auswählen (optional)"
            options={[{ value: '', label: 'Freier Grund …' }, ...catalog.map((c) => ({ value: c.id, label: `${c.label} · ${fmtEuro(c.default_amount)}` }))]}
          />
        )}

        <input
          type="text"
          className="input"
          placeholder="Grund"
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            setCatalogId('');
          }}
        />
        <input type="text" inputMode="decimal" className="input" placeholder="Betrag in €" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input type="text" className="input" placeholder="Notiz (optional)" value={note} onChange={(e) => setNote(e.target.value)} />

        {error && <ErrorNote message={error} />}

        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" disabled={saving} className="btn-primary !h-[50px] text-[15px]" onClick={submit}>
            {saving ? 'Speichere…' : 'Vergeben'}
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

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 text-to-textDisabled transition-transform duration-150 ${className ?? ''}`}
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function CatalogSection({ catalog, teamId, onChange }: { catalog: FineCatalogEntry[]; teamId: string; onChange: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);

  async function addEntry() {
    const value = Number(amount.replace(',', '.'));
    if (!label.trim() || !Number.isFinite(value) || value <= 0) return;
    setSaving(true);
    await supabase.from('fine_catalog').insert({ team_id: teamId, label: label.trim(), default_amount: value });
    setLabel('');
    setAmount('');
    setAdding(false);
    setSaving(false);
    onChange();
  }

  async function deleteEntry(id: string) {
    await supabase.from('fine_catalog').delete().eq('id', id);
    onChange();
  }

  return (
    <div className="card flex flex-col gap-3 !p-4">
      <button type="button" className="flex items-center justify-between gap-2" onClick={() => setExpanded((e) => !e)}>
        <span className="flex items-center gap-1.5 to-label">
          KATALOG
          <span className="text-to-text3">({catalog.length})</span>
        </span>
        <ChevronDownIcon className={expanded ? 'rotate-180' : ''} />
      </button>

      {expanded && (
        <>
          <div className="flex justify-end">
            <button type="button" className="text-[13px] font-semibold text-to-accent" onClick={() => setAdding((a) => !a)}>
              {adding ? 'Fertig' : '+ Vorlage'}
            </button>
          </div>
          {catalog.length === 0 && !adding && <p className="text-[13px] text-to-text3">Noch keine Vorlagen — Strafen lassen sich auch ohne Vorlage frei vergeben.</p>}
          {catalog.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="truncate text-[14px] text-to-text">{c.label}</span>
              <div className="flex shrink-0 items-center gap-3">
                <span className="to-data text-[13px] text-to-text2">{fmtEuro(c.default_amount)}</span>
                <button type="button" onClick={() => deleteEntry(c.id)} className="text-to-text3" aria-label="Vorlage löschen">
                  <TrashIcon />
                </button>
              </div>
            </div>
          ))}
          {adding && (
            <div className="flex flex-col gap-2 border-t border-to-divider pt-3">
              <input className="input" placeholder="Bezeichnung" value={label} onChange={(e) => setLabel(e.target.value)} />
              <input className="input" inputMode="decimal" placeholder="Betrag in €" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <button type="button" disabled={saving} className="btn-secondary !h-[42px] text-[14px]" onClick={addEntry}>
                Hinzufügen
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Fines() {
  const navigate = useNavigate();
  const { activeTeamId, isAdmin, trainer, player } = useAuth();
  const { flags } = useFeatureFlags();
  const [assignments, setAssignments] = useState<FineAssignment[]>([]);
  const [catalog, setCatalog] = useState<FineCatalogEntry[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeTeamId) return;
    const [assignmentsRes, catalogRes, playersRes] = await Promise.all([
      supabase.from('fine_assignments').select('*').eq('team_id', activeTeamId).order('assigned_at', { ascending: false }),
      supabase.from('fine_catalog').select('*').eq('team_id', activeTeamId).order('label'),
      supabase.from('players').select('*').eq('team_id', activeTeamId).eq('is_active', true).order('name')
    ]);
    setAssignments((assignmentsRes.data as FineAssignment[] | null) ?? []);
    setCatalog((catalogRes.data as FineCatalogEntry[] | null) ?? []);
    setPlayers((playersRes.data as Player[] | null) ?? []);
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

  async function markPaid(fineId: string) {
    setBusyId(fineId);
    try {
      const { error: rpcError } = await supabase.rpc('mark_fine_paid', {
        p_fine_id: fineId,
        p_booked_by_name: trainer?.name ?? player?.name ?? 'Trainer'
      });
      if (rpcError) throw rpcError;
      await load();
    } catch {
      setError('Strafe konnte nicht als bezahlt markiert werden.');
    } finally {
      setBusyId(null);
    }
  }

  async function markAllPaidForPlayer(fineIds: string[]) {
    setBusyId(fineIds[0]);
    try {
      for (const id of fineIds) {
        const { error: rpcError } = await supabase.rpc('mark_fine_paid', {
          p_fine_id: id,
          p_booked_by_name: trainer?.name ?? player?.name ?? 'Trainer'
        });
        if (rpcError) throw rpcError;
      }
      await load();
    } catch {
      setError('Nicht alle Strafen konnten als bezahlt markiert werden.');
    } finally {
      setBusyId(null);
    }
  }

  async function deleteFine(fineId: string) {
    setBusyId(fineId);
    try {
      const { error: rpcError } = await supabase.rpc('delete_fine_assignment', { p_fine_id: fineId });
      if (rpcError) throw rpcError;
      await load();
    } catch {
      setError('Strafe konnte nicht gelöscht werden.');
    } finally {
      setBusyId(null);
    }
  }

  const playersById = new Map(players.map((p) => [p.id, p]));
  const open = assignments.filter((a) => !a.paid_at);
  const paid = assignments.filter((a) => a.paid_at);

  const openByPlayer: { playerId: string; rows: FineAssignment[] }[] = [];
  for (const a of open) {
    const group = openByPlayer.find((g) => g.playerId === a.player_id);
    if (group) group.rows.push(a);
    else openByPlayer.push({ playerId: a.player_id, rows: [a] });
  }
  openByPlayer.sort((a, b) => (playersById.get(a.playerId)?.name ?? '').localeCompare(playersById.get(b.playerId)?.name ?? ''));

  return (
    <div className="min-h-screen bg-to-bg pb-10">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-to-divider bg-to-surface px-4 py-3">
        <button type="button" onClick={() => navigate(-1)} className="flex shrink-0 items-center gap-1 text-sm font-semibold text-to-text2">
          <BackChevronIcon />
          Zurück
        </button>
        <p className="min-w-0 flex-1 truncate text-right text-sm font-bold text-to-text">Strafenkatalog</p>
      </div>

      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-4">
        {error && <ErrorNote message={error} />}
        {loading && <LoadingSpinner label />}

        {!loading && (
          <>
            {flags.team_cash && (
              <Link to="/kasse" className="self-start text-[13px] font-semibold text-to-accent">
                Mannschaftskasse ansehen →
              </Link>
            )}

            {isAdmin && <CatalogSection catalog={catalog} teamId={activeTeamId!} onChange={load} />}

            {isAdmin && (
              <button type="button" className="btn-primary w-full text-base" onClick={() => setSheetOpen(true)}>
                + Strafe vergeben
              </button>
            )}

            <span className="to-label px-1">{isAdmin ? 'OFFENE STRAFEN' : 'DEINE OFFENEN STRAFEN'}</span>
            {openByPlayer.length === 0 ? (
              <p className="py-6 text-center text-sm text-to-text3">Keine offenen Strafen.</p>
            ) : (
              openByPlayer.map(({ playerId, rows }) => {
                const total = rows.reduce((sum, r) => sum + Number(r.amount), 0);
                return (
                  <div key={playerId} className="card flex flex-col gap-2.5 !p-4">
                    <div className="flex items-center justify-between gap-2">
                      {isAdmin ? (
                        <span className="truncate text-[15px] font-semibold text-to-text">{playersById.get(playerId)?.name ?? '?'}</span>
                      ) : (
                        <span className="truncate text-[15px] font-semibold text-to-text">Gesamt offen</span>
                      )}
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="to-data text-[14px] font-semibold text-to-dangerText">{fmtEuro(total)}</span>
                        {isAdmin && rows.length > 1 && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            className="text-[12px] font-semibold text-to-accent disabled:opacity-40"
                            onClick={() => markAllPaidForPlayer(rows.map((r) => r.id))}
                          >
                            Alle bezahlen
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col divide-y divide-to-divider">
                      {rows.map((r) => (
                        <div key={r.id} className="flex items-center gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] text-to-text">{r.label}</p>
                            {r.note && <p className="truncate text-[12px] text-to-text3">{r.note}</p>}
                          </div>
                          <span className="to-data shrink-0 text-[13px] text-to-text2">{fmtEuro(Number(r.amount))}</span>
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => markPaid(r.id)}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-to-surface2 text-to-text2 disabled:opacity-40"
                                aria-label="Als bezahlt markieren"
                              >
                                <CheckIcon />
                              </button>
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => deleteFine(r.id)}
                                className="flex h-8 w-8 shrink-0 items-center justify-center text-to-text3 disabled:opacity-40"
                                aria-label="Strafe löschen"
                              >
                                <TrashIcon />
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}

            {paid.length > 0 && (
              <>
                <span className="to-label px-1">{isAdmin ? 'BEZAHLTE STRAFEN' : 'DEINE BEZAHLTEN STRAFEN'}</span>
                <div className="card flex flex-col divide-y divide-to-divider !p-0">
                  {paid.map((r) => (
                    <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] text-to-text">
                          {r.label}
                          {isAdmin && (
                            <>
                              {' · '}
                              <span className="text-to-text2">{playersById.get(r.player_id)?.name ?? '?'}</span>
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="to-data text-[13px] text-to-text2">{fmtEuro(Number(r.amount))}</span>
                        <span className="text-[11px] text-to-text3">{fmtDateShort(r.paid_at!.slice(0, 10))}</span>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => deleteFine(r.id)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center text-to-text3 disabled:opacity-40"
                          aria-label="Strafe löschen"
                        >
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {sheetOpen && activeTeamId && (
        <AssignFineSheet
          players={players}
          catalog={catalog}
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
