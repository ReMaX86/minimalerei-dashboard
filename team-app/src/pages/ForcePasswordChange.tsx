import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { ErrorNote } from '../components/ErrorNote';
import { PasswordInput } from '../components/PasswordInput';

// Beim Anlegen eines neuen Trainers (api/admin-create-trainer.ts) vergibt
// der Vereins-Admin das erste Passwort — der neue Trainer muss es vor der
// ersten Nutzung durch ein nur ihm bekanntes ersetzen. Anders als
// ResetPassword.tsx (Link aus einer E-Mail, kann abgebrochen/übersprungen
// werden) gibt es hier bewusst keinen Weg, den Dialog zu schließen oder
// zur App zurückzuspringen, bevor das neue Passwort gespeichert ist.
export function ForcePasswordChange() {
  const { refreshTrainer, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('Das Passwort muss mindestens 8 Zeichen lang sein.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }

    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      const {
        data: { user }
      } = await supabase.auth.getUser();
      if (!user) throw new Error('not_authenticated');

      const { error: flagError } = await supabase
        .from('trainers')
        .update({ must_change_password: false })
        .eq('id', user.id);
      if (flagError) throw flagError;

      await refreshTrainer();
    } catch {
      setError('Passwort konnte nicht gespeichert werden. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-tbw-navyDark to-tbw-navy text-white">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-10">
        <h2 className="to-display-lg text-white">Neues Passwort festlegen</h2>
        <p className="mt-4 text-sm leading-relaxed text-white/70">
          Du wurdest neu als Trainer hinzugefügt. Bevor es weitergeht, leg bitte ein eigenes Passwort fest, das nur
          du kennst.
        </p>
        <form onSubmit={submit} className="mt-6 space-y-3">
          <PasswordInput
            required
            autoComplete="new-password"
            placeholder="Neues Passwort"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input"
          />
          <PasswordInput
            required
            autoComplete="new-password"
            placeholder="Neues Passwort wiederholen"
            value={passwordConfirm}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            className="input"
          />
          {error && <ErrorNote message={error} />}
          <button type="submit" disabled={busy} className="btn-accent w-full">
            {busy ? 'Speichere…' : 'Passwort speichern und weiter'}
          </button>
        </form>
        <button type="button" onClick={() => logout()} className="mt-5 text-sm text-white/50 underline">
          Abmelden
        </button>
      </div>
    </div>
  );
}
