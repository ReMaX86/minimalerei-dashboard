import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ClubAdmin } from './admin/ClubAdmin';
import { PlatformAdmin } from './admin/PlatformAdmin';
import nextGameShot from '../assets/verwaltung/next-game.png';
import lastResultShot from '../assets/verwaltung/last-result.png';
import officiatingShot from '../assets/verwaltung/officiating.png';

// Eigenständige Oberfläche für Vereins-Admins (trainers.is_club_admin),
// bewusst losgelöst von der normalen App (Shell/Header/BottomNav aus
// App.tsx) — kein eigener Reiter mehr unter /admin, sondern eine eigene
// Route ohne deren Chrome, siehe App.tsx. Jemand, der zusätzlich eine
// eigene Mannschaft trainiert/spielt (z. B. Marc bei Herren), wechselt über
// den "Zur App"-Link oben zwischen beiden Welten; ein reiner
// Abteilungsleiter ohne eigene Mannschaft landet über App.tsx direkt und
// ausschließlich hier.

type Tab = 'start' | 'verein' | 'abo' | 'plattform';

const TABS: { id: Tab; label: string }[] = [
  { id: 'start', label: 'Start' },
  { id: 'verein', label: 'Mannschaften & Trainer' },
  { id: 'abo', label: 'Abo & Zahlung' }
];

function FeatureShowcase({
  eyebrow,
  title,
  description,
  image,
  imageAlt,
  reverse
}: {
  eyebrow: string;
  title: string;
  description: string;
  image: string;
  imageAlt: string;
  reverse?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-5 overflow-hidden rounded-to-2xl border border-to-border bg-to-surface p-5 sm:flex-row sm:items-center ${
        reverse ? 'sm:flex-row-reverse' : ''
      }`}
    >
      <div className="mx-auto w-full max-w-[240px] shrink-0 overflow-hidden rounded-to-xl border border-to-line shadow-[0_12px_30px_-14px_rgba(0,0,0,0.5)] sm:mx-0">
        <img src={image} alt={imageAlt} className="block w-full" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="to-label text-to-accent">{eyebrow}</span>
        <h3 className="to-display-sm text-to-text">{title}</h3>
        <p className="text-[13px] leading-relaxed text-to-text2">{description}</p>
      </div>
    </div>
  );
}

function MiniFeature({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-to-xl border border-to-border bg-to-surface p-4">
      <span className="text-[14px] font-semibold -tracking-[0.01em] text-to-text">{title}</span>
      <p className="text-[12px] leading-relaxed text-to-text2">{description}</p>
    </div>
  );
}

function RoleChip({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-1 flex-col gap-1 rounded-to-lg bg-to-surface2 px-3.5 py-3">
      <span className="to-data text-[10px] tracking-[0.1em] text-to-accent">{title}</span>
      <span className="text-[12px] leading-snug text-to-text2">{description}</span>
    </div>
  );
}

function VerwaltungStart() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 rounded-to-2xl border border-to-border bg-to-surface p-5">
        <span className="to-label text-to-accent">WAS IST TIPOFF?</span>
        <h2 className="to-display-xl text-to-text">
          Der ganze
          <br />
          Spielbetrieb.
          <br />
          Eine App.
        </h2>
        <p className="text-[13px] leading-relaxed text-to-text2">
          Trainingszusagen, Spielplan &amp; Tabelle, Kader, Trikots und Kampfgericht — alles live, alles an einem
          Ort. Was du hier für den Verein einrichtest, sehen Spieler:innen, Trainer:innen und Eltern sofort in
          ihrer eigenen App.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <RoleChip title="SPIELER:INNEN" description="Zu- & Absagen, Kader, eigenes Profil" />
          <RoleChip title="TRAINER:INNEN" description="Kader aufstellen, Spiele tracken, Kampfgericht einteilen" />
          <RoleChip title="ELTERN" description="Spielplan, Fahrten, alles auf einen Blick" />
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <FeatureShowcase
          eyebrow="SPIELPLAN & ZUSAGEN"
          title="Nie wieder Nachfragen, wer kommt."
          description="Jedes Spiel mit Treffpunkt, Trikotfarbe und Route — der Kader sagt direkt in der App zu oder ab, inklusive Begründung. Wer dabei ist, sieht es sofort."
          image={nextGameShot}
          imageAlt="Kartenansicht eines bevorstehenden Spiels mit Zusage-Status"
        />
        <FeatureShowcase
          eyebrow="ERGEBNISSE & FORM"
          title="Die Formkurve immer im Blick."
          description="Endstand, Serie und die letzten fünf Ergebnisse auf einen Blick — für jede Mannschaft automatisch aus den eingetragenen Spielen berechnet."
          image={lastResultShot}
          imageAlt="Kartenansicht des letzten Spielergebnisses mit Formkurve"
          reverse
        />
        <FeatureShowcase
          eyebrow="KAMPFGERICHT"
          title="Einteilung, die niemand vergisst."
          description="24-Sekunden-Uhr, Anschreiben, Zeit & Punkte — automatisch eingeteilt, mit Countdown, Ort und Kalender-Export. Jede:r sieht nur die eigenen Einsätze."
          image={officiatingShot}
          imageAlt="Kartenansicht eines Kampfgericht-Einsatzes mit Rollenverteilung"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MiniFeature
          title="Training mit Gästen"
          description="Spieler:innen sagen pro Einheit zu oder ab — optional mit +1-Gästen, die in der Liste direkt mit Namen auftauchen."
        />
        <MiniFeature
          title="Kader, Profile & Trikots"
          description="Spielerprofile, Rückennummern und wer welches Trikot gerade hat — immer aktuell, ohne Zettelwirtschaft."
        />
      </div>

      <div className="rounded-to-xl border border-to-border bg-to-surface p-4">
        <span className="to-label text-to-textDisabled">DEINE AUFGABEN HIER</span>
        <ul className="mt-2.5 flex flex-col gap-1.5 text-[13px] leading-relaxed text-to-text2">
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

function daysUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

function AboStatus() {
  const { club } = useAuth();

  if (!club) {
    return (
      <div className="rounded-to-xl border border-to-border bg-to-surface p-4 text-[13px] leading-relaxed text-to-text2">
        Status konnte nicht geladen werden.
      </div>
    );
  }

  if (club.plan_status === 'active') {
    return (
      <div className="flex flex-col gap-3 rounded-to-xl border border-to-border bg-to-surface p-5">
        <span className="to-label text-to-accent">STATUS</span>
        <p className="text-[14px] font-semibold text-to-text">Aktiv</p>
        <p className="text-[13px] leading-relaxed text-to-text2">
          Euer Zugang ist uneingeschränkt aktiv. Abrechnung erfolgt aktuell manuell per Überweisung oder PayPal —
          bei Fragen dazu einfach melden.
        </p>
      </div>
    );
  }

  if (club.plan_status === 'suspended') {
    return (
      <div className="flex flex-col gap-3 rounded-to-xl border border-to-border bg-to-surface p-5">
        <span className="to-label text-to-accent">STATUS</span>
        <p className="text-[14px] font-semibold text-to-text">Gesperrt</p>
        <p className="text-[13px] leading-relaxed text-to-text2">
          Der Zugang für euren Verein ist aktuell pausiert — eure Trainer:innen, Spieler:innen und Eltern können die
          App gerade nicht nutzen. Bitte meldet euch, um das wieder freizuschalten.
        </p>
      </div>
    );
  }

  const daysLeft = club.trial_ends_at ? daysUntil(club.trial_ends_at) : null;
  return (
    <div className="flex flex-col gap-3 rounded-to-xl border border-to-border bg-to-surface p-5">
      <span className="to-label text-to-accent">STATUS</span>
      <p className="text-[14px] font-semibold text-to-text">
        Testphase{daysLeft !== null ? ` · noch ${daysLeft} ${daysLeft === 1 ? 'Tag' : 'Tage'}` : ''}
      </p>
      <p className="text-[13px] leading-relaxed text-to-text2">
        Ihr könnt tipoff bis zum Ende der Testphase komplett kostenlos nutzen. Danach meldet euch einfach, um auf
        eine bezahlte Nutzung umzustellen — Abrechnung läuft aktuell manuell per Überweisung oder PayPal.
      </p>
    </div>
  );
}

export function Verwaltung() {
  const { trainer, player, clubName, isPlatformAdmin } = useAuth();
  const [tab, setTab] = useState<Tab>('start');
  const hasOwnTeam = !!(trainer?.team_id ?? player?.team_id);
  const tabs = isPlatformAdmin ? [...TABS, { id: 'plattform' as const, label: 'Alle Vereine' }] : TABS;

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
          {tabs.map((t) => (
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
        {tab === 'abo' && <AboStatus />}
        {tab === 'plattform' && isPlatformAdmin && <PlatformAdmin />}
      </main>
    </div>
  );
}
