import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import { supabase } from '../lib/supabase';
import type { ClubSummary, Player, Trainer, Viewer } from '../types/database';

// 'unprovisioned': eine echte (nicht-anonyme) Supabase-Auth-Sitzung besteht,
// aber es gibt noch keine trainers/players/viewers-Zeile dazu — der Fall
// direkt nach der Selbstanmeldung (E-Mail bestätigt), bevor der neue Verein
// angelegt wurde. Ein anonymer Nutzer (Zugangscode-Login) landet weiterhin
// auf 'guest', wenn der Code noch nicht eingelöst ist.
type Role = 'loading' | 'guest' | 'unprovisioned' | 'trainer' | 'player' | 'viewer';

export interface MyTeam {
  team_id: string;
  team_name: string;
  is_primary: boolean;
}

interface AuthState {
  role: Role;
  trainer: Trainer | null;
  player: Player | null;
  viewer: Viewer | null;
  isAdmin: boolean;
  isClubAdmin: boolean;
  // Mannschaften, für die der aktuelle Trainer handeln darf (eigene
  // Mannschaft, als Vereins-Admin alle Mannschaften des Vereins, oder per
  // trainer_team_memberships zusätzlich zugeordnete) — für einen Trainer mit
  // nur einer Mannschaft ein Array mit genau einem Eintrag.
  myTeams: MyTeam[];
  activeTeamId: string | null;
  setActiveTeamId: (teamId: string) => void;
  clubName: string | null;
  club: ClubSummary | null;
  isPlatformAdmin: boolean;
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  loginTrainer: (email: string, password: string) => Promise<void>;
  redeemCode: (code: string) => Promise<void>;
  signUpForClubCreation: (email: string, password: string) => Promise<{ hasSession: boolean }>;
  createClub: (clubName: string, displayName: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshPlayer: () => Promise<void>;
  refreshTrainer: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

const ACTIVE_TEAM_STORAGE_KEY = 'tipoff_active_team_id';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<Role>('loading');
  const [trainer, setTrainer] = useState<Trainer | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [myTeams, setMyTeams] = useState<MyTeam[]>([]);
  const [activeTeamId, setActiveTeamIdState] = useState<string | null>(null);
  const [clubName, setClubName] = useState<string | null>(null);
  const [club, setClub] = useState<ClubSummary | null>(null);

  const setActiveTeamId = useCallback((teamId: string) => {
    setActiveTeamIdState(teamId);
    try {
      localStorage.setItem(ACTIVE_TEAM_STORAGE_KEY, teamId);
    } catch {
      // localStorage kann in manchen Kontexten (privates Fenster, o. ä.)
      // nicht verfügbar sein — die Auswahl gilt dann nur für diese Sitzung.
    }
  }, []);

  // Gemeinsam für Trainer/Spieler/Betrachter: list_my_teams() liefert für
  // alle drei Rollen etwas Sinnvolles zurück (Trainer: eigene + ggf. über
  // Vereins-Admin/Mitgliedschaft zusätzliche Mannschaften; Spieler/
  // Betrachter: immer genau die eigene, einzige Mannschaft, da die
  // Funktion intern über current_team_id() auch deren Auth-Link auflöst) —
  // ebenso liefert die clubs-Select-Policy (id = current_club_id()) für
  // alle drei automatisch genau die eigene Vereins-Zeile ohne Filter.
  const loadTeamsAndClub = useCallback(async () => {
    const [{ data: teamsData }, { data: clubRow }] = await Promise.all([
      supabase.rpc('list_my_teams'),
      supabase.from('clubs').select('name, plan_status, trial_ends_at').maybeSingle()
    ]);
    return {
      teams: (teamsData ?? []) as MyTeam[],
      club: clubRow as ClubSummary | null
    };
  }, []);

  const pickActiveTeamId = useCallback((teams: MyTeam[]) => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(ACTIVE_TEAM_STORAGE_KEY);
    } catch {
      // localStorage kann in manchen Kontexten (privates Fenster, o. ä.)
      // nicht verfügbar sein — die Auswahl gilt dann nur für diese Sitzung.
    }
    const storedIsValid = !!stored && teams.some((t) => t.team_id === stored);
    const primary = teams.find((t) => t.is_primary);
    return storedIsValid ? stored! : (primary?.team_id ?? teams[0]?.team_id ?? null);
  }, []);

  const resolveSession = useCallback(async () => {
    const {
      data: { session }
    } = await supabase.auth.getSession();

    if (!session) {
      setRole('guest');
      setTrainer(null);
      setPlayer(null);
      setViewer(null);
      setMyTeams([]);
      setActiveTeamIdState(null);
      setClubName(null);
      setClub(null);
      return;
    }

    const { data: trainerRow } = await supabase
      .from('trainers')
      .select('id, name, email, club_id, team_id, is_club_admin, must_change_password, is_platform_admin')
      .eq('id', session.user.id)
      .maybeSingle();

    if (trainerRow) {
      setTrainer(trainerRow as Trainer);
      setPlayer(null);
      setViewer(null);
      setRole('trainer');

      const { teams, club: clubRow } = await loadTeamsAndClub();
      setMyTeams(teams);
      setClubName(clubRow?.name ?? null);
      setClub(clubRow);
      setActiveTeamIdState(pickActiveTeamId(teams));
      return;
    }

    // player_auth_links / viewer_auth_links have no client-facing RLS
    // policy by design (see migration 0001) — resolve via the
    // security-definer current_player_id()/current_viewer_id() functions
    // instead of querying the tables directly.
    const { data: playerId } = await supabase.rpc('current_player_id');

    if (playerId) {
      const { data: playerRow } = await supabase
        .from('players')
        .select('*')
        .eq('id', playerId)
        .maybeSingle();
      if (playerRow) {
        setPlayer(playerRow as Player);
        setTrainer(null);
        setViewer(null);
        setRole('player');
        // Spieler sind nie mehreren Mannschaften zugeordnet (list_my_teams()
        // liefert hier immer genau einen Eintrag) — kein Team-Wechsler
        // nötig, aber Admin-Unterseiten brauchen trotzdem ein aktives Team
        // (für einen spielenden Co-Trainer, is_admin).
        const { teams, club: clubRow } = await loadTeamsAndClub();
        setMyTeams(teams);
        setClubName(clubRow?.name ?? null);
        setClub(clubRow);
        setActiveTeamIdState(teams[0]?.team_id ?? (playerRow as Player).team_id);
        return;
      }
    }

    const { data: viewerId } = await supabase.rpc('current_viewer_id');

    if (viewerId) {
      const { data: viewerRow } = await supabase
        .from('viewers')
        .select('*')
        .eq('id', viewerId)
        .maybeSingle();
      if (viewerRow) {
        setViewer(viewerRow as Viewer);
        setTrainer(null);
        setPlayer(null);
        setRole('viewer');
        const { teams, club: clubRow } = await loadTeamsAndClub();
        setMyTeams(teams);
        setClubName(clubRow?.name ?? null);
        setClub(clubRow);
        setActiveTeamIdState(teams[0]?.team_id ?? (viewerRow as Viewer).team_id);
        return;
      }
    }

    setTrainer(null);
    setPlayer(null);
    setViewer(null);
    setMyTeams([]);
    setActiveTeamIdState(null);
    setClubName(null);
    setClub(null);
    // Eine echte (nicht-anonyme) Sitzung ohne jede Rolle ist eine frisch
    // bestätigte Selbstanmeldung, die noch keinen Verein angelegt hat — ein
    // anonymer Nutzer (Zugangscode-Login) ohne eingelösten Code bleibt
    // dagegen 'guest' und sieht weiterhin das normale Anmelde-Formular.
    setRole(session.user.is_anonymous ? 'guest' : 'unprovisioned');
  }, [loadTeamsAndClub, pickActiveTeamId]);

  useEffect(() => {
    resolveSession();
    // Supabase fires PASSWORD_RECOVERY when a recovery link's session is picked up
    // from the URL, regardless of which page it landed on (e.g. if the redirect URL
    // isn't set up exactly right and it falls back to the site root) — so this is a
    // more reliable trigger for the reset-password screen than checking the path.
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
      }
      resolveSession();
    });
    return () => sub.subscription.unsubscribe();
  }, [resolveSession]);

  const clearPasswordRecovery = useCallback(() => setPasswordRecovery(false), []);

  const loginTrainer = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const redeemCode = useCallback(async (code: string) => {
    const {
      data: { session }
    } = await supabase.auth.getSession();

    if (!session) {
      const { error: anonError } = await supabase.auth.signInAnonymously();
      if (anonError) throw anonError;
    }

    const { error: playerError } = await supabase.rpc('redeem_access_code', { p_code: code.trim() });
    if (playerError) {
      if (!playerError.message.includes('invalid_code')) throw playerError;

      // Not a player code — the same "Zugangscode" field also accepts a
      // read-only viewer code (e.g. for an Abteilungsleiter), so try that
      // before giving up.
      const { error: viewerError } = await supabase.rpc('redeem_viewer_code', { p_code: code.trim() });
      if (viewerError) {
        if (viewerError.message.includes('invalid_code')) {
          throw new Error('Code nicht erkannt. Bitte beim Trainer nachfragen.');
        }
        throw viewerError;
      }
    }
    await resolveSession();
  }, [resolveSession]);

  const signUpForClubCreation = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) throw error;
    return { hasSession: !!data.session };
  }, []);

  const createClub = useCallback(
    async (newClubName: string, displayName: string) => {
      const { error } = await supabase.rpc('signup_create_club', {
        p_club_name: newClubName,
        p_display_name: displayName
      });
      if (error) throw error;
      await resolveSession();
    },
    [resolveSession]
  );

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setRole('guest');
    setTrainer(null);
    setPlayer(null);
    setViewer(null);
    setMyTeams([]);
    setActiveTeamIdState(null);
    setClubName(null);
    setClub(null);
  }, []);

  const refreshPlayer = useCallback(async () => {
    if (!player) return;
    const { data } = await supabase.from('players').select('*').eq('id', player.id).maybeSingle();
    if (data) setPlayer(data as Player);
  }, [player]);

  const refreshTrainer = useCallback(async () => {
    if (!trainer) return;
    const { data } = await supabase
      .from('trainers')
      .select('id, name, email, club_id, team_id, is_club_admin, must_change_password, is_platform_admin')
      .eq('id', trainer.id)
      .maybeSingle();
    if (data) setTrainer(data as Trainer);
  }, [trainer]);

  // A player can be flagged as an admin (e.g. a playing coach) — they keep
  // the normal player role/home screen, but get trainer-only permissions too.
  const isAdmin = role === 'trainer' || (role === 'player' && !!player?.is_admin);
  const isClubAdmin = role === 'trainer' && !!trainer?.is_club_admin;
  const isPlatformAdmin = role === 'trainer' && !!trainer?.is_platform_admin;

  const value = useMemo(
    () => ({
      role,
      trainer,
      player,
      viewer,
      isAdmin,
      isClubAdmin,
      myTeams,
      activeTeamId,
      setActiveTeamId,
      clubName,
      club,
      isPlatformAdmin,
      passwordRecovery,
      clearPasswordRecovery,
      loginTrainer,
      redeemCode,
      signUpForClubCreation,
      createClub,
      logout,
      refreshPlayer,
      refreshTrainer
    }),
    [
      role,
      trainer,
      player,
      viewer,
      isAdmin,
      isClubAdmin,
      myTeams,
      activeTeamId,
      setActiveTeamId,
      clubName,
      club,
      isPlatformAdmin,
      passwordRecovery,
      clearPasswordRecovery,
      loginTrainer,
      redeemCode,
      signUpForClubCreation,
      createClub,
      logout,
      refreshPlayer,
      refreshTrainer
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
