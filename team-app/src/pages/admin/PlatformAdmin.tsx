import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { PlatformClub } from '../../types/database';

// Nur für trainers.is_platform_admin (aktuell Marc) sichtbar — vereinsweite
// Sicht über alle Vereine, unabhängig von der eigenen club_id (die normale
// RLS auf "clubs" lässt jeden sonst nur die eigene Zeile sehen). Abrechnung
// läuft manuell (Überweisung/PayPal), daher hier nur ein einfacher
// Status-Schalter statt echter Zahlungsintegration.
export function PlatformAdmin() {
  const [clubs, setClubs] = useState<PlatformClub[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    const { data, error: loadError } = await supabase.rpc('platform_list_clubs');
    if (loadError) {
      setError('Vereine konnten nicht geladen werden.');
      return;
    }
    setClubs((data ?? []) as PlatformClub[]);
  }

  useEffect(() => {
    load();
  }, []);

  async function setPlan(clubId: string, planStatus: 'trial' | 'active' | 'suspended', trialEndsAt: string | null) {
    setBusyId(clubId);
    setError(null);
    try {
      const { error: rpcError } = await supabase.rpc('platform_set_club_plan', {
        p_club_id: clubId,
        p_plan_status: planStatus,
        p_trial_ends_at: trialEndsAt
      });
      if (rpcError) throw rpcError;
      await load();
    } catch {
      setError('Status konnte nicht geändert werden.');
    } finally {
      setBusyId(null);
    }
  }

  function extendTrial(clubId: string) {
    const trialEndsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    setPlan(clubId, 'trial', trialEndsAt);
  }

  if (!clubs) {
    return (
      <div className="rounded-to-xl border border-to-border bg-to-surface p-4 text-[13px] text-to-text2">
        Lade Vereine…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="to-label text-to-textDisabled">ALLE VEREINE ({clubs.length})</p>
      {error && <p className="text-[13px] text-to-danger">{error}</p>}
      {clubs.map((c) => (
        <div key={c.id} className="flex flex-col gap-3 rounded-to-xl border border-to-border bg-to-surface p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-semibold text-to-text">{c.name}</span>
              <span className="text-[12px] text-to-text3">
                {c.team_count} {c.team_count === 1 ? 'Mannschaft' : 'Mannschaften'} · {c.trainer_count}{' '}
                {c.trainer_count === 1 ? 'Trainer-Login' : 'Trainer-Logins'}
              </span>
            </div>
            <span
              className={`shrink-0 rounded-to-sm px-2 py-1 text-[11px] font-semibold ${
                c.plan_status === 'active'
                  ? 'bg-to-accentSoft text-to-accent'
                  : c.plan_status === 'suspended'
                    ? 'bg-to-dangerSoft text-to-danger'
                    : 'bg-to-surface2 text-to-text2'
              }`}
            >
              {c.plan_status === 'active' ? 'Aktiv' : c.plan_status === 'suspended' ? 'Gesperrt' : 'Testphase'}
            </span>
          </div>
          {c.plan_status === 'trial' && c.trial_ends_at && (
            <p className="text-[12px] text-to-text3">Testphase endet am {new Date(c.trial_ends_at).toLocaleDateString('de-DE')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {c.plan_status !== 'active' && (
              <button
                type="button"
                disabled={busyId === c.id}
                onClick={() => setPlan(c.id, 'active', null)}
                className="rounded-to-sm border border-to-line px-3 py-1.5 text-[12px] font-medium text-to-text"
              >
                Aktivieren
              </button>
            )}
            {c.plan_status !== 'suspended' && (
              <button
                type="button"
                disabled={busyId === c.id}
                onClick={() => setPlan(c.id, 'suspended', null)}
                className="rounded-to-sm border border-to-line px-3 py-1.5 text-[12px] font-medium text-to-text"
              >
                Sperren
              </button>
            )}
            {c.plan_status === 'trial' && (
              <button
                type="button"
                disabled={busyId === c.id}
                onClick={() => extendTrial(c.id)}
                className="rounded-to-sm border border-to-line px-3 py-1.5 text-[12px] font-medium text-to-text"
              >
                Testphase +30 Tage
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
