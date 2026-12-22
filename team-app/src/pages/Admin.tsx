import { useEffect, useState } from 'react';
import { useScrollResetOnChange } from '../hooks/useScrollResetOnChange';
import { PlayersAdmin } from './admin/PlayersAdmin';
import { GamesAdmin } from './admin/GamesAdmin';
import { OfficiatingAdmin } from './admin/OfficiatingAdmin';
import { TrainingsAdmin } from './admin/TrainingsAdmin';
import { TrikotsAdmin } from './admin/TrikotsAdmin';
import { ViewersAdmin } from './admin/ViewersAdmin';
import { AnnouncementsAdmin } from './admin/AnnouncementsAdmin';
import { FeatureFlagsAdmin } from './admin/FeatureFlagsAdmin';
import { ClubAdmin } from './admin/ClubAdmin';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { useAuth } from '../context/AuthContext';

const CORE_TABS = [
  { id: 'players', label: 'Spieler' },
  { id: 'games', label: 'Spiele' },
  { id: 'trainings', label: 'Training' },
  { id: 'viewers', label: 'Betrachter' }
] as const;

// "officiating"/"trikots" waren bis Element 23 feste Reiter (CORE_TABS) —
// jetzt genau wie "announcements" hinter einem feature_flags-Eintrag
// (Kampfgericht/Trikots in FeatureFlagsAdmin abschaltbar, siehe
// Migration 0072), deshalb hier zu FEATURE_TABS verschoben.
const FEATURE_TABS = [
  { id: 'officiating', label: 'Kampfgericht' },
  { id: 'trikots', label: 'Trikots' },
  { id: 'announcements', label: 'Meldungen' }
] as const;

type TabId = (typeof CORE_TABS)[number]['id'] | (typeof FEATURE_TABS)[number]['id'] | 'features' | 'verein';

// "trikots" hat historisch eine andere Tab-Id als sein feature_flags-Key
// ("kits", siehe Migration 0072) — daher diese kleine Zuordnung statt
// direkt flags[t.id].
const FEATURE_TAB_FLAG: Record<(typeof FEATURE_TABS)[number]['id'], keyof ReturnType<typeof useFeatureFlags>['flags']> = {
  officiating: 'officiating',
  trikots: 'kits',
  announcements: 'announcements'
};

export function Admin() {
  const { flags } = useFeatureFlags();
  const { trainer, player, isClubAdmin, myTeams, activeTeamId, setActiveTeamId } = useAuth();
  // Ein reiner Vereins-Admin ohne eigene Mannschaft (team_id null — z. B. ein
  // Abteilungsleiter) hat keinen Team-Kontext, den CORE_TABS/FEATURE_TABS
  // voraussetzen (Spieler, Spiele, Training, …) — für den gibt es nur den
  // "Verein"-Reiter. Ein Vereins-Admin mit eigener Mannschaft (der Normalfall,
  // z. B. Marc bei Herren) sieht zusätzlich zu allen gewohnten Reitern den
  // neuen "Verein"-Reiter. Ein spielender Co-Trainer (is_admin auf der
  // players-Zeile statt auf trainers) hat seinen Team-Kontext über `player`,
  // nicht über `trainer` — beide Fälle zählen für "eigene Mannschaft".
  const hasOwnTeam = !!(trainer?.team_id ?? player?.team_id);
  const tabs = [
    ...(hasOwnTeam ? CORE_TABS : []),
    ...(hasOwnTeam ? FEATURE_TABS.filter((t) => flags[FEATURE_TAB_FLAG[t.id]]) : []),
    ...(hasOwnTeam ? [{ id: 'features', label: 'Funktionen' } as const] : []),
    ...(isClubAdmin ? [{ id: 'verein', label: 'Verein' } as const] : [])
  ];
  const defaultTab: TabId = hasOwnTeam ? 'players' : isClubAdmin ? 'verein' : 'players';
  const [tab, setTab] = useState<TabId>(defaultTab);

  useScrollResetOnChange(tab);

  // Falls der gerade aktive Reiter durch einen deaktivierten Flag verschwindet
  // (z. B. Trainer schaltet "Meldungen" aus, während er dort ist).
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab(defaultTab);
  }, [tabs, tab, defaultTab]);

  return (
    <div className="space-y-4">
      {/* Nur sichtbar, wenn ein Trainer tatsächlich mehr als eine Mannschaft
          verwalten kann (Vereins-Admin oder zusätzliche Mitgliedschaft) —
          im häufigen Einzel-Team-Fall bleibt die Oberfläche unverändert. */}
      {hasOwnTeam && myTeams.length > 1 && (
        <label className="flex items-center gap-2 text-[13px] text-to-text2">
          <span className="shrink-0">Mannschaft</span>
          <select
            value={activeTeamId ?? ''}
            onChange={(e) => setActiveTeamId(e.target.value)}
            className="h-9 w-full rounded-to-pill border border-to-border bg-to-surface px-3 text-to-text"
          >
            {myTeams.map((t) => (
              <option key={t.team_id} value={t.team_id}>
                {t.team_name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="relative -mx-5">
        <div
          className="flex gap-1.5 overflow-x-auto px-5 pb-2 pt-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{ scrollSnapType: 'x proximity' }}
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`h-[34px] shrink-0 whitespace-nowrap rounded-to-pill border px-3.5 text-[13px] transition ${
                tab === t.id
                  ? 'border-to-accent bg-to-accent font-semibold text-to-onAccent'
                  : 'border-to-border bg-to-surface font-medium text-to-text2'
              }`}
              style={{ scrollSnapAlign: 'start' }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="pointer-events-none absolute inset-y-0 right-0 w-11 bg-gradient-to-r from-transparent to-to-bg" />
      </div>

      {tab === 'players' && <PlayersAdmin />}
      {tab === 'games' && <GamesAdmin />}
      {tab === 'officiating' && <OfficiatingAdmin />}
      {tab === 'trainings' && <TrainingsAdmin />}
      {tab === 'trikots' && <TrikotsAdmin />}
      {tab === 'viewers' && <ViewersAdmin />}
      {tab === 'announcements' && <AnnouncementsAdmin />}
      {tab === 'features' && <FeatureFlagsAdmin />}
      {tab === 'verein' && isClubAdmin && <ClubAdmin />}
    </div>
  );
}
