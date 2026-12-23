import type { TeamCashCategory } from '../types/database';

// Ein Icon je Kategorie fürs Ledger (TeamCashCard.tsx/TeamCash.tsx) — gleiche
// Strich-Optik wie die übrigen Icons der App (viewBox 24x24, strokeWidth
// ~1.8, runde Enden), bewusst sechs einzelne Funktionen statt einer
// generischen "iconProps"-Abstraktion, damit jedes Icon frei bleibt, wo
// Fill statt Stroke gebraucht wird (Punkte/Sparkle).
function BeitragIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.3 9.2a2.6 2.6 0 0 0-2.1-1c-1.7 0-3 1.3-3 3.3s1.3 3.3 3 3.3c.9 0 1.6-.4 2.1-1" />
      <path d="M8.3 11h4M8.3 13.3h4" />
    </svg>
  );
}
function StrafeIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3v18" />
      <path d="M6 4.2 16 7l-10 2.8z" />
    </svg>
  );
}
function AusruestungIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v17M3.5 12h17M5.7 5.7c2 2 2 10.6 0 12.6M18.3 5.7c-2 2-2 10.6 0 12.6" />
    </svg>
  );
}
function EventIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2 13.6 8.6 19 10.2 13.6 11.8 12 17.2 10.4 11.8 5 10.2 10.4 8.6z" />
    </svg>
  );
}
function FahrtkostenIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 16h15" />
      <path d="M5.5 16l1.4-4.6A2 2 0 0 1 8.8 10h6.4a2 2 0 0 1 1.9 1.4L18.5 16" />
      <circle cx="8" cy="18" r="1.6" />
      <circle cx="16" cy="18" r="1.6" />
    </svg>
  );
}
function SonstigesIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="7" cy="12" r="1.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" />
      <circle cx="17" cy="12" r="1.3" fill="currentColor" />
    </svg>
  );
}

export function TeamCashCategoryIcon({ category, size = 18 }: { category: TeamCashCategory; size?: number }) {
  switch (category) {
    case 'beitrag':
      return <BeitragIcon size={size} />;
    case 'strafe':
      return <StrafeIcon size={size} />;
    case 'ausruestung':
      return <AusruestungIcon size={size} />;
    case 'event':
      return <EventIcon size={size} />;
    case 'fahrtkosten':
      return <FahrtkostenIcon size={size} />;
    case 'sonstiges':
      return <SonstigesIcon size={size} />;
  }
}
