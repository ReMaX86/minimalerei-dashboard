import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { LoadingSpinner } from '../../components/LoadingSpinner';
import { ErrorNote } from '../../components/ErrorNote';
import { useTipoffLoader } from '../../hooks/useTipoffLoader';
import { PasswordInput } from '../../components/PasswordInput';
import { useAuth } from '../../context/AuthContext';
import type { Team } from '../../types/database';

interface ClubTrainerRow {
  id: string;
  name: string;
  email: string;
  team_id: string | null;
}

interface MembershipRow {
  trainer_id: string;
  team_id: string;
}

// Neuer Reiter nur für Vereins-Admins (trainers.is_club_admin): Mannschaften
// anlegen und pro Mannschaft einen eigenen Trainer-Login dafür erzeugen.
// Der laufende Betrieb jeder Mannschaft bleibt bewusst beim jeweils eigenen
// Trainer-Account — hier geht es nur ums Anlegen, siehe README.

function CreateTeamForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { error: rpcError } = await supabase.rpc('create_team', { p_name: name.trim() });
      if (rpcError) throw rpcError;
      setName('');
      onCreated();
    } catch {
      setError('Mannschaft konnte nicht angelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-to-xl border border-to-border bg-to-surface p-4">
      <span className="to-data text-[10px] tracking-[0.12em] text-to-text3">NEUE MANNSCHAFT ANLEGEN</span>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        className="flex gap-2"
      >
        <input
          className="h-11 min-w-0 flex-1 rounded-to-md border border-to-line bg-to-bg px-3.5 text-sm text-to-text placeholder:text-to-textDisabled"
          placeholder="z. B. U14"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={busy || !name.trim()} className="btn-primary h-11 shrink-0 px-4.5 text-sm">
          Anlegen
        </button>
      </form>
      {error && <span className="text-[12px] text-to-dangerText">{error}</span>}
      <span className="text-[11px] leading-relaxed text-to-textDisabled">
        Danach kannst du direkt den ersten Trainer-Login für diese Mannschaft anlegen.
      </span>
    </div>
  );
}

function AddTrainerForm({
  team,
  allTeams,
  clubTrainers,
  memberships,
  onChanged,
  onClose
}: {
  team: Team;
  allTeams: Team[];
  clubTrainers: ClubTrainerRow[];
  memberships: MembershipRow[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);

  const teamNameById = useMemo(() => new Map(allTeams.map((t) => [t.id, t.name])), [allTeams]);

  // Wer ist für DIESE Mannschaft schon hinterlegt (eigener Login oder per
  // Mitgliedschaft) — die werden aus der Auswahlliste unten ausgeblendet,
  // für die bleibt nur noch "Neuen Trainer anlegen" übrig.
  const alreadyHereIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of clubTrainers) if (t.team_id === team.id) ids.add(t.id);
    for (const m of memberships) if (m.team_id === team.id) ids.add(m.trainer_id);
    return ids;
  }, [clubTrainers, memberships, team.id]);

  // Für jeden Bestandstrainer: bei welchen anderen Mannschaften ist er schon
  // hinterlegt — als Hinweis in der Auswahlliste ("schon bei U14-1").
  const otherTeamNamesByTrainer = useMemo(() => {
    const map = new Map<string, string[]>();
    const add = (trainerId: string, teamId: string) => {
      const teamName = teamNameById.get(teamId);
      if (!teamName) return;
      const existing = map.get(trainerId) ?? [];
      if (!existing.includes(teamName)) map.set(trainerId, [...existing, teamName]);
    };
    for (const t of clubTrainers) if (t.team_id) add(t.id, t.team_id);
    for (const m of memberships) add(m.trainer_id, m.team_id);
    return map;
  }, [clubTrainers, memberships, teamNameById]);

  const existingOptions = useMemo(
    () =>
      clubTrainers
        .filter((t) => !alreadyHereIds.has(t.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [clubTrainers, alreadyHereIds]
  );

  async function attachExisting(t: ClubTrainerRow) {
    setAttachingId(t.id);
    setError(null);
    try {
      const { error: attachError } = await supabase.rpc('club_admin_attach_trainer_to_team', {
        p_email: t.email,
        p_team_id: team.id
      });
      if (attachError) throw attachError;
      setSuccess(`${t.name} ist jetzt auch mit ${team.name} verknüpft.`);
      onChanged();
    } catch {
      setError(`${t.name} konnte nicht verknüpft werden.`);
    } finally {
      setAttachingId(null);
    }
  }

  async function submit() {
    if (!email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // Existiert schon ein Trainer-Login mit dieser E-Mail (z. B. Co-Trainer
      // einer anderen Mannschaft im selben Verein)? Dann nur verknüpfen,
      // ohne zweiten Login anzulegen — siehe Mehrfach-Team-Trainer-Feature.
      const { data: attachData, error: attachError } = await supabase.rpc('club_admin_attach_trainer_to_team', {
        p_email: email.trim(),
        p_team_id: team.id
      });
      if (!attachError) {
        const row = (attachData as { trainer_name: string }[] | null)?.[0];
        setEmail('');
        setSuccess(`${row?.trainer_name ?? 'Trainer'} ist jetzt auch mit ${team.name} verknüpft.`);
        onChanged();
        return;
      }
      if (attachError.message !== 'trainer_not_found') throw attachError;

      if (!name.trim() || password.length < 8) {
        setError('Für einen neuen Login bitte Name und Passwort (mind. 8 Zeichen) angeben.');
        return;
      }

      const {
        data: { session }
      } = await supabase.auth.getSession();
      if (!session) throw new Error('no_session');

      const res = await fetch('/api/admin-create-trainer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ teamId: team.id, name: name.trim(), email: email.trim(), password })
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'unknown_error');

      setName('');
      setEmail('');
      setPassword('');
      setSuccess('Neuer Trainer-Login angelegt.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error && err.message !== 'unknown_error' ? err.message : 'Trainer konnte nicht angelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-col gap-2 border-t border-to-surface2 px-3.5 py-3"
    >
      <span className="to-data text-[9px] tracking-[0.12em] text-to-text3">TRAINER FÜR {team.name.toUpperCase()}</span>

      {!success && existingOptions.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] leading-relaxed text-to-textDisabled">
            Schon im Verein hinterlegt — antippen verknüpft direkt, ohne neuen Login oder Passwort.
          </span>
          <div className="flex flex-col overflow-hidden rounded-to-md border border-to-line">
            {existingOptions.map((t) => {
              const otherTeams = otherTeamNamesByTrainer.get(t.id) ?? [];
              return (
                <div key={t.id} className="flex min-h-11 items-center gap-2.5 border-t border-to-surface2 bg-to-bg px-3 py-1.5 first:border-t-0">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-medium text-to-text">{t.name}</span>
                    {otherTeams.length > 0 && (
                      <span className="truncate text-[11px] text-to-textDisabled">schon bei {otherTeams.join(', ')}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={attachingId !== null}
                    onClick={() => attachExisting(t)}
                    className="btn-secondary h-8 shrink-0 px-3 text-[12px]"
                  >
                    {attachingId === t.id ? 'Verknüpfe…' : 'Hinzufügen'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!success && existingOptions.length > 0 && !showNewForm && (
        <button type="button" onClick={() => setShowNewForm(true)} className="self-start text-[12px] font-semibold text-to-accent">
          Oder neuen Trainer-Login anlegen
        </button>
      )}

      {!success && (showNewForm || existingOptions.length === 0) && (
        <>
          <span className="text-[11px] leading-relaxed text-to-textDisabled">
            Name, E-Mail und ein erstes Passwort für einen neuen Login (mind. 8 Zeichen) — die Person muss es beim ersten
            Anmelden ändern.
          </span>
          <input
            className="h-10 rounded-to-md border border-to-line bg-to-bg px-3 text-sm text-to-text placeholder:text-to-textDisabled"
            placeholder="E-Mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            className="h-10 rounded-to-md border border-to-line bg-to-bg px-3 text-sm text-to-text placeholder:text-to-textDisabled"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <PasswordInput
            className="h-10 rounded-to-md border border-to-line bg-to-bg px-3 text-sm text-to-text placeholder:text-to-textDisabled"
            placeholder="Erstes Passwort (mind. 8 Zeichen)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" disabled={busy || !email.trim()} className="btn-primary h-10 shrink-0 text-sm">
            Trainer hinzufügen
          </button>
        </>
      )}

      {success && (
        <div className="flex flex-col gap-2 rounded-to-lg border border-to-accent/40 bg-to-accent/10 p-3">
          <span className="text-[13px] font-medium text-to-accent">{success}</span>
          <button type="button" onClick={onClose} className="btn-secondary h-9 shrink-0 text-[13px]">
            Fertig
          </button>
        </div>
      )}
      {error && <span className="text-[12px] text-to-dangerText">{error}</span>}
    </form>
  );
}

// Liste der aktuell einer Mannschaft zugeordneten Trainer (Heimat-Mannschaft
// + Mitgliedschaften) mit "Entfernen"-Button — Gegenstück zum Hinzufügen
// oben. Drei mögliche Ausgänge der RPC club_admin_remove_trainer_from_team
// (0097): 'unlinked'/'promoted'/'cleared' sind sofort fertig; nur wenn die
// entfernte Mannschaft die letzte eines normalen Trainers war
// ('last_team_needs_full_removal'), braucht es die Bestätigung unten und
// den Aufruf von api/admin-remove-trainer.ts (Login komplett löschen).
function CurrentTrainers({
  team,
  clubTrainers,
  memberships,
  selfId,
  onChanged
}: {
  team: Team;
  clubTrainers: ClubTrainerRow[];
  memberships: MembershipRow[];
  selfId: string | undefined;
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const current = useMemo(() => {
    const ids = new Set<string>();
    const list: ClubTrainerRow[] = [];
    for (const t of clubTrainers) {
      if (t.team_id === team.id && !ids.has(t.id)) {
        ids.add(t.id);
        list.push(t);
      }
    }
    for (const m of memberships) {
      if (m.team_id !== team.id || ids.has(m.trainer_id)) continue;
      const t = clubTrainers.find((ct) => ct.id === m.trainer_id);
      if (t) {
        ids.add(t.id);
        list.push(t);
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [clubTrainers, memberships, team.id]);

  async function remove(t: ClubTrainerRow) {
    setBusyId(t.id);
    setError(null);
    const { error: rpcError } = await supabase.rpc('club_admin_remove_trainer_from_team', {
      p_trainer_id: t.id,
      p_team_id: team.id
    });
    if (rpcError) {
      if (rpcError.message === 'last_team_needs_full_removal') {
        setBusyId(null);
        setConfirmId(t.id);
        return;
      }
      setError(`${t.name} konnte nicht entfernt werden.`);
      setBusyId(null);
      return;
    }
    setBusyId(null);
    onChanged();
  }

  async function fullyDelete(t: ClubTrainerRow) {
    setBusyId(t.id);
    setError(null);
    try {
      const {
        data: { session }
      } = await supabase.auth.getSession();
      if (!session) throw new Error('no_session');
      const res = await fetch('/api/admin-remove-trainer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ trainerId: t.id })
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? 'unknown_error');
      setConfirmId(null);
      onChanged();
    } catch {
      setError(`${t.name} konnte nicht entfernt werden.`);
    } finally {
      setBusyId(null);
    }
  }

  if (current.length === 0) return null;

  const confirmTrainer = current.find((t) => t.id === confirmId) ?? null;

  return (
    <div className="flex flex-col gap-1.5 border-t border-to-surface2 px-3.5 pb-3 pt-3">
      <span className="to-data text-[9px] tracking-[0.12em] text-to-text3">AKTUELL HINTERLEGT</span>
      <div className="flex flex-col overflow-hidden rounded-to-md border border-to-line">
        {current.map((t) => (
          <div
            key={t.id}
            className="flex min-h-11 items-center gap-2.5 border-t border-to-surface2 bg-to-bg px-3 py-1.5 first:border-t-0"
          >
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-to-text">
              {t.name}
              {t.id === selfId && <span className="ml-1.5 text-[11px] text-to-textDisabled">(du)</span>}
            </span>
            {t.id !== selfId && (
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => remove(t)}
                className="btn-secondary h-8 shrink-0 px-3 text-[12px] text-to-dangerText"
              >
                {busyId === t.id ? 'Entferne…' : 'Entfernen'}
              </button>
            )}
          </div>
        ))}
      </div>
      {error && <span className="text-[12px] text-to-dangerText">{error}</span>}

      {confirmTrainer && (
        <div className="flex flex-col gap-2 rounded-to-lg border border-to-dangerText/40 bg-to-dangerSoft p-3">
          <span className="text-[13px] font-medium text-to-dangerText">
            {confirmTrainer.name} ist bei keiner anderen Mannschaft mehr hinterlegt — der komplette Login wird
            gelöscht. Fortfahren?
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => fullyDelete(confirmTrainer)}
              className="btn-secondary h-9 flex-1 text-[13px] text-to-dangerText"
            >
              {busyId === confirmTrainer.id ? 'Lösche…' : 'Ja, Login löschen'}
            </button>
            <button type="button" onClick={() => setConfirmId(null)} className="btn-secondary h-9 flex-1 text-[13px]">
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ClubAdmin() {
  const { trainer } = useAuth();
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [clubTrainers, setClubTrainers] = useState<ClubTrainerRow[]>([]);
  const [memberships, setMemberships] = useState<MembershipRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openTeamId, setOpenTeamId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [teamsRes, trainersRes, membershipsRes] = await Promise.all([
      supabase.from('teams').select('*').order('name'),
      supabase.from('trainers').select('id, name, email, team_id').order('name'),
      supabase.from('trainer_team_memberships').select('trainer_id, team_id')
    ]);
    if (teamsRes.error || trainersRes.error || membershipsRes.error) {
      setError('Mannschaften konnten nicht geladen werden.');
      return;
    }
    setTeams((teamsRes.data as Team[]) ?? []);
    setClubTrainers((trainersRes.data as ClubTrainerRow[]) ?? []);
    setMemberships((membershipsRes.data as MembershipRow[]) ?? []);
  }, []);

  useEffect(() => {
    load().catch(() => setError('Mannschaften konnten nicht geladen werden.'));
  }, [load]);

  // Pro Mannschaft: eigener Trainer (team_id) + per Mitgliedschaft
  // zusätzlich zugeordnete — für die Anzeige "wer ist hier schon hinterlegt"
  // im Verein-Reiter (siehe Rückmeldung: man sah bisher nicht, ob das
  // Hinzufügen geklappt hat).
  const trainerNamesByTeam = useMemo(() => {
    const byId = new Map(clubTrainers.map((t) => [t.id, t.name]));
    const result = new Map<string, string[]>();
    for (const t of clubTrainers) {
      if (!t.team_id) continue;
      result.set(t.team_id, [...(result.get(t.team_id) ?? []), t.name]);
    }
    for (const m of memberships) {
      const name = byId.get(m.trainer_id);
      if (!name) continue;
      const existing = result.get(m.team_id) ?? [];
      if (!existing.includes(name)) result.set(m.team_id, [...existing, name]);
    }
    return result;
  }, [clubTrainers, memberships]);

  const showLoader = useTipoffLoader(!teams);

  if (error) return <ErrorNote message={error} />;
  if (showLoader) return <LoadingSpinner />;
  if (!teams) return null;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-2.5 rounded-to-xl border border-to-border bg-to-surface p-4">
        <span className="to-data text-[10px] tracking-[0.12em] text-to-textDisabled">VEREINSVERWALTUNG</span>
        <span className="text-[12px] leading-relaxed text-to-text3">
          Hier legst du neue Mannschaften an und gibst jeder einen eigenen Trainer-Login. Dein eigener Login ({trainer?.email})
          bleibt unverändert für deine bisherige Mannschaft gültig.
        </span>
      </div>

      <CreateTeamForm onCreated={load} />

      <div className="flex items-center gap-3">
        <span className="to-data text-[10px] tracking-[0.12em] text-to-textDisabled">MANNSCHAFTEN · {teams.length}</span>
        <span className="h-px flex-1 bg-to-divider" />
      </div>

      {teams.length > 0 ? (
        <div className="flex flex-col overflow-hidden rounded-to-2xl border border-to-border bg-to-surface">
          {teams.map((team) => {
            const names = trainerNamesByTeam.get(team.id) ?? [];
            return (
              <div key={team.id} className="border-t border-to-surface2 first:border-t-0">
                <button
                  type="button"
                  onClick={() => setOpenTeamId(openTeamId === team.id ? null : team.id)}
                  className="flex min-h-[56px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm font-semibold -tracking-[0.01em] text-to-text">{team.name}</span>
                    <span className="truncate text-[11px] text-to-textDisabled">
                      {names.length > 0 ? names.join(', ') : 'Noch kein Trainer hinterlegt'}
                    </span>
                  </span>
                  <span className="to-data ml-auto shrink-0 text-[11px] text-to-accent">
                    {openTeamId === team.id ? 'Schließen' : 'Trainer hinzufügen'}
                  </span>
                </button>
                {openTeamId === team.id && (
                  <>
                    <CurrentTrainers
                      team={team}
                      clubTrainers={clubTrainers}
                      memberships={memberships}
                      selfId={trainer?.id}
                      onChanged={load}
                    />
                    <AddTrainerForm
                      team={team}
                      allTeams={teams}
                      clubTrainers={clubTrainers}
                      memberships={memberships}
                      onChanged={load}
                      onClose={() => setOpenTeamId(null)}
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1.5 rounded-to-xl border border-dashed border-to-line bg-to-surface p-6 text-center">
          <span className="text-sm font-semibold text-to-text">Noch keine Mannschaft</span>
          <span className="text-xs leading-relaxed text-to-textDisabled">Leg oben die erste neue Mannschaft an.</span>
        </div>
      )}
    </div>
  );
}
