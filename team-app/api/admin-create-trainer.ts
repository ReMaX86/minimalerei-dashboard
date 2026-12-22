import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

// Einziger Weg, einen neuen Trainer-Login für eine (neu angelegte) Mannschaft
// zu erzeugen: legt den Supabase-Auth-User UND die trainers-Zeile per
// Service-Role an (RLS erlaubt Trainern keinen eigenen INSERT in trainers,
// und auth.admin.createUser gibt es nur server-seitig) — es gibt dafür
// bewusst keine RPC, weil "einen Auth-User anlegen" nur mit dem Service-Role-
// Key geht, nicht per SQL/RPC.
//
// Anders als api/notify.ts (webhook-secret-gated) prüft diese Function die
// Berechtigung des aufrufenden Nutzers selbst: der Browser schickt sein
// eigenes Supabase-Access-Token mit, das hier per Service-Role-Client
// verifiziert wird (supabase.auth.getUser(token)), und dessen trainers-Zeile
// muss is_club_admin sein und zum selben club_id gehören wie die Ziel-
// Mannschaft.

interface RequestBody {
  teamId?: string;
  name?: string;
  email?: string;
  password?: string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    res.status(500).json({ error: 'Server ist nicht vollständig konfiguriert.' });
    return;
  }

  const authHeader = req.headers.authorization;
  const accessToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (!accessToken) {
    res.status(401).json({ error: 'Nicht angemeldet.' });
    return;
  }

  const { teamId, name, email, password } = (req.body ?? {}) as RequestBody;
  if (!teamId || !name?.trim() || !email?.trim() || !password) {
    res.status(400).json({ error: 'teamId, name, email und password werden benötigt.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Das Passwort muss mindestens 8 Zeichen haben.' });
    return;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const {
    data: { user: callingUser },
    error: callerError
  } = await supabase.auth.getUser(accessToken);
  if (callerError || !callingUser) {
    res.status(401).json({ error: 'Sitzung ungültig oder abgelaufen.' });
    return;
  }

  const { data: callerTrainer, error: callerTrainerError } = await supabase
    .from('trainers')
    .select('club_id, is_club_admin')
    .eq('id', callingUser.id)
    .maybeSingle();
  if (callerTrainerError) {
    res.status(500).json({ error: 'Berechtigung konnte nicht geprüft werden.', details: callerTrainerError.message });
    return;
  }
  if (!callerTrainer?.is_club_admin) {
    res.status(403).json({ error: 'Nur Vereins-Admins dürfen Trainer anlegen.' });
    return;
  }

  const { data: team, error: teamError } = await supabase.from('teams').select('id, club_id').eq('id', teamId).maybeSingle();
  if (teamError) {
    res.status(500).json({ error: 'Mannschaft konnte nicht geladen werden.', details: teamError.message });
    return;
  }
  if (!team || team.club_id !== callerTrainer.club_id) {
    res.status(403).json({ error: 'Diese Mannschaft gehört nicht zu deinem Verein.' });
    return;
  }

  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email: email.trim(),
    password,
    email_confirm: true
  });
  if (createError || !created?.user) {
    const msg = createError?.message?.includes('already been registered')
      ? 'Diese E-Mail-Adresse wird bereits verwendet.'
      : 'Login konnte nicht angelegt werden.';
    res.status(400).json({ error: msg, details: createError?.message });
    return;
  }

  const { error: insertError } = await supabase.from('trainers').insert({
    id: created.user.id,
    name: name.trim(),
    email: email.trim(),
    club_id: team.club_id,
    team_id: team.id,
    is_club_admin: false,
    must_change_password: true
  });
  if (insertError) {
    // Ohne diese Zeile wäre der Auth-User verwaist (kann sich anmelden, hat
    // aber keine Rolle) — also den Auth-User wieder löschen, statt ihn hängen
    // zu lassen.
    await supabase.auth.admin.deleteUser(created.user.id);
    res.status(500).json({ error: 'Trainer-Eintrag konnte nicht angelegt werden.', details: insertError.message });
    return;
  }

  res.status(200).json({ ok: true });
}
