import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { useFeatureFlags } from './context/FeatureFlagsContext';
import { LoadingSpinner } from './components/LoadingSpinner';
import { useTipoffLoader } from './hooks/useTipoffLoader';
import { Splash } from './components/Splash';
import { BottomNav } from './components/BottomNav';
import { Header } from './components/Header';
import { Onboarding } from './pages/Onboarding';
import { CreateClub } from './pages/CreateClub';
import { ResetPassword } from './pages/ResetPassword';
import { ForcePasswordChange } from './pages/ForcePasswordChange';
import { Dashboard } from './pages/Dashboard';
import { Trikots } from './pages/Trikots';
import { Kampfgericht } from './pages/Kampfgericht';
import { Spiele } from './pages/Spiele';
import { Admin } from './pages/Admin';
import { Verwaltung } from './pages/Verwaltung';
import { PlayerProfiles } from './pages/PlayerProfiles';
import { GameStatsTracker } from './pages/GameStatsTracker';
import { LiveGame } from './pages/LiveGame';
import { TeamCash } from './pages/TeamCash';
import { Fines } from './pages/Fines';

// Abstand unten — DESIGN.md/elements/08-menueleiste/PROMPT.md: die Leiste
// selbst ist 60px hoch (padding:7px + 44px-Ziele + Rand), + 34px Luft, damit
// nichts unter der schwebenden Kapsel verschwindet; env(safe-area-inset-
// bottom) zusätzlich zur Vorlagen-Formel, da die Leiste ihren eigenen
// bottom-Abstand ja ebenfalls per Safe-Area verschiebt (sonst würde der
// Inhalt auf Geräten mit Home-Indicator zu knapp enden).
function Shell({ title, hideHeader, children }: { title: string; hideHeader?: boolean; children: ReactNode }) {
  return (
    <div className="min-h-screen pb-[calc(60px+34px+env(safe-area-inset-bottom))]">
      {!hideHeader && <Header title={title} />}
      <main className="mx-auto max-w-lg px-5 py-5">{children}</main>
      <BottomNav />
    </div>
  );
}

function ClubBlockedNotice() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <p className="to-label text-to-accent">Verein pausiert</p>
      <h1 className="to-display-lg mt-3 text-to-text">Der Zugang ist gerade nicht aktiv.</h1>
      <p className="mt-3 max-w-xs text-sm leading-relaxed text-to-text2">
        Bitte wende dich an euren Vereins-Admin — der sieht den genauen Status in der Vereinsverwaltung.
      </p>
    </div>
  );
}

const SPLASH_SESSION_KEY = 'tipoff:splash-shown';

export default function App() {
  const { role, isAdmin, isClubAdmin, trainer, player, viewer, club, passwordRecovery } = useAuth();
  const { flags, loading: flagsLoading } = useFeatureFlags();
  const location = useLocation();

  // Splash beim Kaltstart — genau einmal pro Sitzung (nicht bei jedem
  // Seitenwechsel, nicht beim Zurückkehren aus dem Hintergrund): der
  // Startwert wird einmalig aus sessionStorage gelesen, danach bleibt der
  // Flag für den Rest der Sitzung gesetzt.
  const [showSplash, setShowSplash] = useState(() => {
    try {
      return sessionStorage.getItem(SPLASH_SESSION_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const dataReady = role !== 'loading' && !flagsLoading;
  const showLoader = useTipoffLoader(!dataReady);
  const dismissSplash = useCallback(() => {
    try {
      sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
    } catch {
      // Privater Modus o. Ä. — dann läuft die Splash im Zweifel öfter als
      // einmal, statt die App zu blockieren.
    }
    setShowSplash(false);
  }, []);

  // On mobile, logging in from the Onboarding form can leave the page
  // scrolled down (the on-screen keyboard shifted the viewport while the
  // form was focused) — reset to the top once we switch into the app so the
  // dashboard's greeting isn't hidden above the fold.
  useEffect(() => {
    if (role === 'trainer' || role === 'player') {
      window.scrollTo(0, 0);
    }
  }, [role]);

  // React Router doesn't reset scroll on navigation the way a full page load
  // does — switching tabs in the bottom nav otherwise leaves the new page
  // scrolled to wherever the previous one was left.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Ergebnis der Routing-Entscheidungen, getrennt von der Splash-Overlay
  // darüber (siehe finales Return unten) — die Splash blendet unabhängig
  // davon, was hier gerade gerendert würde, über allem anderen ein.
  function renderBody(): ReactNode {
    if (location.pathname === '/reset-password' || passwordRecovery) {
      return <ResetPassword />;
    }

    if (role === 'trainer' && trainer?.must_change_password) {
      return <ForcePasswordChange />;
    }

    if (role === 'loading') {
      if (!showLoader) return null;
      return (
        <div className="flex min-h-screen items-center justify-center">
          <LoadingSpinner />
        </div>
      );
    }

    if (role === 'guest') {
      return <Onboarding />;
    }

    if (role === 'unprovisioned') {
      return <CreateClub />;
    }

    // Verein pausiert (gesperrt oder Testphase abgelaufen): die normale
    // App-Oberfläche setzt überall einen funktionierenden Verein voraus, bei
    // einer Sperre soll hier aber nichts mehr nutzbar sein. Der Vereins-Admin
    // landet stattdessen in der Vereinsverwaltung (dort sieht er im
    // Abo-Reiter den echten Status und kann sich melden) — alle anderen
    // sehen nur einen kurzen Hinweis.
    const clubBlocked =
      !!club &&
      (club.plan_status === 'suspended' ||
        (club.plan_status === 'trial' && !!club.trial_ends_at && new Date(club.trial_ends_at) < new Date()));

    if (clubBlocked) {
      return isClubAdmin ? <Navigate to="/verwaltung" replace /> : <ClubBlockedNotice />;
    }

    // Route decisions below depend on which optional features are enabled
    // (e.g. /team only exists if player_profiles is on) — wait for the flags
    // to load first, otherwise a direct link/refresh on such a route would
    // redirect away before we actually know whether it should be visible.
    if (flagsLoading) {
      if (!showLoader) return null;
      return (
        <div className="flex min-h-screen items-center justify-center">
          <LoadingSpinner />
        </div>
      );
    }

    // Ein reiner Vereins-Admin ohne eigene Mannschaft (team_id null) hat in
    // der normalen App nichts zu sehen — Dashboard & Co. setzen überall eine
    // activeTeamId voraus. Der landet daher direkt und ausschließlich in der
    // eigenständigen Vereinsverwaltung (siehe Verwaltung.tsx).
    const clubAdminWithoutTeam = isClubAdmin && !(trainer?.team_id ?? player?.team_id);

    return (
      <Routes>
        <Route
          path="/"
          element={
            clubAdminWithoutTeam ? (
              <Navigate to="/verwaltung" replace />
            ) : (
              <Shell title="Start" hideHeader>
                <Dashboard />
              </Shell>
            )
          }
        />
        <Route path="/verwaltung" element={isClubAdmin ? <Verwaltung /> : <Navigate to="/" replace />} />
        <Route
          path="/trikots"
          element={
            role === 'viewer' || !flags.kits ? (
              <Navigate to="/" replace />
            ) : (
              <Shell title="Trikots">
                <Trikots />
              </Shell>
            )
          }
        />
        <Route
          path="/kampfgericht"
          element={
            flags.officiating && (role !== 'viewer' || viewer?.show_officiating) ? (
              <Shell title="Kampfgericht">
                <Kampfgericht />
              </Shell>
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/spiele"
          element={
            <Shell title="Spiele & Kader">
              <Spiele />
            </Shell>
          }
        />
        <Route path="/kader" element={<Navigate to="/spiele" replace />} />
        <Route
          path="/team"
          element={
            flags.player_profiles && (role !== 'viewer' || viewer?.show_team) ? (
              <Shell title="Team">
                <PlayerProfiles />
              </Shell>
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route path="/stats/:gameId" element={<GameStatsTracker />} />
        <Route path="/live/:gameId" element={<LiveGame />} />
        <Route path="/kasse" element={flags.team_cash ? <TeamCash /> : <Navigate to="/" replace />} />
        <Route path="/strafen" element={flags.fines ? <Fines /> : <Navigate to="/" replace />} />
        <Route
          path="/admin"
          element={
            isAdmin ? (
              <Shell title="Admin">
                <Admin />
              </Shell>
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  return (
    <>
      {renderBody()}
      {showSplash && <Splash ready={dataReady} onDone={dismissSplash} />}
    </>
  );
}
