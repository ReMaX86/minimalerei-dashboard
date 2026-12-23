import { useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { ErrorNote } from '../components/ErrorNote';

// Letzter Schritt der Selbstanmeldung: die Supabase-Auth-Sitzung besteht
// bereits (E-Mail bestätigt), aber es gibt noch keinen Verein/Trainer dazu
// (AuthContext erkennt das als role === 'unprovisioned'). Legt beides in
// einem Rutsch per signup_create_club() an und landet danach automatisch
// in der Vereinsverwaltung (App.tsx leitet einen Vereins-Admin ohne eigene
// Mannschaft dorthin weiter).
export function CreateClub() {
  const { createClub, logout } = useAuth();
  const [clubName, setClubName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createClub(clubName, displayName);
    } catch (err) {
      setError('Verein konnte nicht angelegt werden. Bitte Angaben prüfen und erneut versuchen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-to-bg text-to-text">
      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-10">
        <p className="to-label text-to-accent">Letzter Schritt</p>
        <h1 className="to-display-xl mt-3 text-to-text">Euer Verein in tipoff.</h1>
        <p className="mt-3 text-base leading-relaxed text-to-text2">
          Gib eurem Verein einen Namen und wie du selbst heißen sollst — danach kannst du direkt eure erste Mannschaft
          und Trainer anlegen.
        </p>

        <form onSubmit={submit} className="mt-8 space-y-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="create-club-name" className="to-label">
              Vereinsname
            </label>
            <input
              id="create-club-name"
              required
              autoFocus
              placeholder="z. B. TuS Musterstadt"
              value={clubName}
              onChange={(e) => setClubName(e.target.value)}
              className="input"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="create-club-display-name" className="to-label">
              Dein Name
            </label>
            <input
              id="create-club-display-name"
              required
              placeholder="z. B. Marc Rewald"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="input"
            />
          </div>
          {error && <ErrorNote message={error} />}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Lege an…' : 'Verein anlegen'}
          </button>
          <button type="button" onClick={logout} className="w-full text-center text-xs font-semibold text-to-text3">
            Abmelden
          </button>
        </form>
      </div>
    </div>
  );
}
