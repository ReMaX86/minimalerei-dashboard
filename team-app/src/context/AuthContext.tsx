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
import type { Player, Trainer, Viewer } from '../types/database';

type Role = 'loading' | 'guest' | 'trainer' | 'player' | 'viewer';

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
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  loginTrainer: (email: string, password: string) => Promise<void>;
  redeemCode: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshPlayer: () => Promise<void>;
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

  const setActiveTeamId = useCallback((teamId: string) => {
    setActiveTeamIdState(teamId);
    try {
      localStorage.setItem(ACTIVE_TEAM_STORAGE_KEY, teamId);
    } catch {
      // localStorage kann in manchen Kontexten (privates Fenster, o. ä.)
      // nicht verfügbar sein — die Auswahl gilt dann nur für diese Sitzung.
    }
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
      return;
    }

    const { data: trainerRow } = await supabase
      .from('trainers')
      .select('id, name, email, club_id, team_id, is_club_admin')
      .eq('id', session.user.id)
      .maybeSingle();

    if (trainerRow) {
      setTrainer(trainerRow as Trainer);
      setPlayer(null);
      setViewer(null);
      setRole('trainer');

      const { data: teamsData } = await supabase.rpc('list_my_teams');
      const teams = (teamsData ?? []) as MyTeam[];
      setMyTeams(teams);

      let stored: string | null = null;
      try {
        stored = localStorage.getItem(ACTIVE_TEAM_STORAGE_KEY);
      } catch {
        // s. o. — localStorage kann fehlen.
      }
      const storedIsValid = !!stored && teams.some((t) => t.team_id === stored);
      const primary = teams.find((t) => t.is_primary);
      setActiveTeamIdState(storedIsValid ? stored! : (primary?.team_id ?? teams[0]?.team_id ?? null));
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
        // Spieler sind nie mehreren Mannschaften zugeordnet — kein
        // Team-Wechsler nötig, aber Admin-Unterseiten brauchen trotzdem
        // ein aktives Team (für einen spielenden Co-Trainer, is_admin).
        setMyTeams([]);
        setActiveTeamIdState((playerRow as Player).team_id);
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
        setMyTeams([]);
        setActiveTeamIdState(null);
        return;
      }
    }

    setRole('guest');
    setTrainer(null);
    setPlayer(null);
    setViewer(null);
    setMyTeams([]);
    setActiveTeamIdState(null);
  }, []);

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

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setRole('guest');
    setTrainer(null);
    setPlayer(null);
    setViewer(null);
    setMyTeams([]);
    setActiveTeamIdState(null);
  }, []);

  const refreshPlayer = useCallback(async () => {
    if (!player) return;
    const { data } = await supabase.from('players').select('*').eq('id', player.id).maybeSingle();
    if (data) setPlayer(data as Player);
  }, [player]);

  // A player can be flagged as an admin (e.g. a playing coach) — they keep
  // the normal player role/home screen, but get trainer-only permissions too.
  const isAdmin = role === 'trainer' || (role === 'player' && !!player?.is_admin);
  const isClubAdmin = role === 'trainer' && !!trainer?.is_club_admin;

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
      passwordRecovery,
      clearPasswordRecovery,
      loginTrainer,
      redeemCode,
      logout,
      refreshPlayer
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
      passwordRecovery,
      clearPasswordRecovery,
      loginTrainer,
      redeemCode,
      logout,
      refreshPlayer
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
