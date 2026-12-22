import { createPortal } from 'react-dom';
import type { MyTeam } from '../context/AuthContext';

// Team-Wechsler: öffnet sich über die Team-Pille im Start-Header (siehe
// TeamPill.tsx, war dort als "onOpenSwitcher" schon vorbereitet, aber noch
// ohne eigentliche Auswahl). Wechselt AuthContext.activeTeamId, das app-weit
// gilt (Admin-Unterseiten filtern/schreiben danach, siehe Mehrfach-Team-
// Trainer-Feature) — betrifft also nicht nur die Startseite.
export function TeamSwitcherSheet({
  teams,
  activeTeamId,
  onSelect,
  onClose
}: {
  teams: MyTeam[];
  activeTeamId: string | null;
  onSelect: (teamId: string) => void;
  onClose: () => void;
}) {
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex w-full max-w-lg flex-col gap-2 rounded-t-[24px] border border-to-border bg-to-surface p-5 sm:rounded-b-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="mx-auto h-1 w-9 rounded-full bg-to-line" />
        <span className="to-display-sm text-to-text">Mannschaft wechseln</span>
        <p className="mb-1 text-[12px] leading-relaxed text-to-textDisabled">
          Gilt für die ganze App, bis du wieder wechselst oder dich neu anmeldest.
        </p>
        <div className="flex flex-col gap-1.5">
          {teams.map((t) => {
            const isActive = t.team_id === activeTeamId;
            return (
              <button
                key={t.team_id}
                type="button"
                onClick={() => {
                  onSelect(t.team_id);
                  onClose();
                }}
                className={`flex min-h-[52px] items-center gap-2.5 rounded-to-lg border px-3.5 text-left text-[15px] ${
                  isActive
                    ? 'border-to-accent bg-to-accent/10 font-semibold text-to-accent'
                    : 'border-to-line bg-to-surface2 text-to-text'
                }`}
              >
                <span className="flex-1 truncate">{t.team_name}</span>
                {t.is_primary && (
                  <span className="to-data shrink-0 text-[10px] text-to-textDisabled">EIGENE</span>
                )}
                {isActive && (
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={onClose} className="btn-secondary mt-1 h-[46px] w-full rounded-to-pill text-[15px]">
          Schließen
        </button>
      </div>
    </div>,
    document.body
  );
}
