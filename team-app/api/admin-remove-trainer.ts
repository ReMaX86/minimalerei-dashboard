import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

// Gegenstück zu admin-create-trainer.ts: wird vom Frontend nur dann
// aufgerufen, wenn club_admin_remove_trainer_from_team() (0097) mit
// 'last_team_needs_full_removal' fehlschlägt — also wenn die entfernte
// Mannschaft die letzte eines normalen (nicht Club-Admin-)Trainers war und
// ohne sie kein gültiger team_id mehr übrig bliebe. In dem Fall bleibt nur
// das vollständige Löschen des Logins, was auth.admin.deleteUser() und
// damit den Service-Role-Key braucht (nicht per SQL/RPC möglich). Die
// trainers-Zeile (und darüber trainer_team_memberships) hängt per
// ON DELETE CASCADE an auth.users, verschwindet also automatisch mit.
interface RequestBody {
  trainerId?: string;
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

  const { trainerId } = (req.body ?? {}) as RequestBody;
  if (!trainerId) {
    res.status(400).json({ error: 'trainerId wird benötigt.' });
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
  if (callingUser.id === trainerId) {
    res.status(400).json({ error: 'Du kannst deinen eigenen Login nicht entfernen.' });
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
    res.status(403).json({ error: 'Nur Vereins-Admins dürfen Trainer entfernen.' });
    return;
  }

  const { data: targetTrainer, error: targetError } = await supabase
    .from('trainers')
    .select('id, club_id')
    .eq('id', trainerId)
    .maybeSingle();
  if (targetError) {
    res.status(500).json({ error: 'Trainer konnte nicht geladen werden.', details: targetError.message });
    return;
  }
  if (!targetTrainer || targetTrainer.club_id !== callerTrainer.club_id) {
    res.status(403).json({ error: 'Dieser Trainer gehört nicht zu deinem Verein.' });
    return;
  }

  const { error: deleteError } = await supabase.auth.admin.deleteUser(trainerId);
  if (deleteError) {
    res.status(500).json({ error: 'Login konnte nicht gelöscht werden.', details: deleteError.message });
    return;
  }

  res.status(200).json({ ok: true });
}
