import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ClubAdmin } from './admin/ClubAdmin';

// Eigenständige Oberfläche für Vereins-Admins (trainers.is_club_admin),
// bewusst losgelöst von der normalen App (Shell/Header/BottomNav aus
// App.tsx) — kein eigener Reiter mehr unter /admin, sondern eine eigene
// Route ohne deren Chrome, siehe App.tsx. Jemand, der zusätzlich eine
// eigene Mannschaft trainiert/spielt (z. B. Marc bei Herren), wechselt über
// den "Zur App"-Link oben zwischen beiden Welten; ein reiner
// Abteilungsleiter ohne eigene Mannschaft landet über App.tsx direkt und
// ausschließlich hier.

type Tab = 'start' | 'verein' | 'abo';

const TABS: { id: Tab; label: string }[] = [
  { id: 'start', label: 'Start' },
  { id: 'verein', label: 'Mannschaften & Trainer' },
  { id: 'abo', label: 'Abo & Zahlung' }
];

function VerwaltungStart() {
  return (
    <div className="flex flex-col gap-3.5">
      <div className="rounded-to-xl border border-to-border bg-to-surface p-4">
        <span className="to-data text-[10px] tracking-[0.12em] text-to-textDisabled">WAS IST TIPOFF?</span>
        <p className="mt-2 text-[13px] leading-relaxed text-to-text2">
          Tipoff ist die App für den täglichen Trainings- und Spielbetrieb eurer Mannschaften: Trainingszusagen,
          Spielplan &amp; Tabelle, Kader, Trikotverwaltung und Kampfgericht-Einteilung — alles an einem Ort, für
          Spieler:innen, Trainer:innen und Eltern/Betrachter.
        </p>
      </div>
      <div className="rounded-to-xl border border-to-border bg-to-surface p-4">
        <span className="to-data text-[10px] tracking-[0.12em] text-to-textDisabled">DEINE AUFGABEN HIER</span>
        <ul className="mt-2 flex flex-col gap-1.5 text-[13px] leading-relaxed text-to-text2">
          <li>· Neue Mannschaften anlegen</li>
          <li>· Trainer-Logins pro Mannschaft hinterlegen, mit weiteren Mannschaften verknüpfen oder entfernen</li>
          <li>· (bald) Abo &amp; Zahlungsdaten für den Verein verwalten</li>
        </ul>
        <p className="mt-3 text-[12px] leading-relaxed text-to-textDisabled">
          Den laufenden Betrieb einer einzelnen Mannschaft — Training, Spiele, Kader, Trikots — übernimmt weiterhin
          der jeweilige Trainer-Login dieser Mannschaft in der normalen App.
        </p>
      </div>
    </div>
  );
}

function AboPlaceholder() {
  return (
    <div className="rounded-to-xl border border-to-border bg-to-surface p-4 text-[13px] leading-relaxed text-to-text2">
      Abo- und Zahlungsverwaltung für den Verein folgt hier demnächst.
    </div>
  );
}

export function Verwaltung() {
  const { trainer, player, clubName } = useAuth();
  const [tab, setTab] = useState<Tab>('start');
  const hasOwnTeam = !!(trainer?.team_id ?? player?.team_id);

  return (
    <div className="min-h-screen bg-to-bg">
      <header className="bg-to-text text-to-bg">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-4">
          <div className="flex flex-col gap-0.5">
            <span className="to-data text-[10px] tracking-[0.14em] opacity-70">VEREINSVERWALTUNG</span>
            <span className="text-base font-semibold -tracking-[0.01em]">{clubName ?? 'Tipoff'}</span>
          </div>
          {hasOwnTeam && (
            <Link
              to="/"
              className="shrink-0 rounded-to-md border border-current/30 px-3 py-1.5 text-[12px] font-medium"
            >
              Zur App
            </Link>
          )}
        </div>
      </header>

      <nav className="border-b border-to-border bg-to-surface">
        <div
          className="mx-auto flex max-w-2xl gap-5 overflow-x-auto px-5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{ scrollSnapType: 'x proximity' }}
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap border-b-2 py-3 text-[13px] font-medium transition ${
                tab === t.id ? 'border-to-accent text-to-text' : 'border-transparent text-to-text3'
              }`}
              style={{ scrollSnapAlign: 'start' }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <main className="mx-auto max-w-2xl px-5 py-5">
        {tab === 'start' && <VerwaltungStart />}
        {tab === 'verein' && <ClubAdmin />}
        {tab === 'abo' && <AboPlaceholder />}
      </main>
    </div>
  );
}
