-- Zwei echte (aber kleine) Lücken, gefunden beim Durchsehen von pg_policies
-- vor der geplanten Selbstanmeldung-Funktion: alles andere ist bereits
-- korrekt über can_access_team()/can_access_club() auf den eigenen
-- Verein/die eigene Mannschaft eingeschränkt.

-- 1) trainers: "insert self" erlaubte einem frisch angemeldeten Nutzer,
-- sich selbst eine Trainer-Zeile für eine beliebige club_id/team_id
-- anzulegen (nur is_club_admin=false war verboten) — wird nirgends
-- gebraucht, jede echte Trainer-Anlage läuft über admin-create-trainer.ts
-- (service role) oder eine SECURITY DEFINER-RPC
-- (club_admin_attach_trainer_to_team, künftig signup_create_club).
-- Ersatzlos schließen.
drop policy if exists "trainers insert self" on public.trainers;
create policy "trainers insert blocked" on public.trainers for insert
  with check (false);

-- 2) storage.objects (player-photos): "insert/update/delete trainer" prüften
-- nur is_trainer(), nicht ob der/die Trainer:in überhaupt Zugriff auf das
-- Team des abgebildeten Spielers hat — ein Trainer aus Verein B konnte so
-- Fotos aus Verein A überschreiben/löschen. Dateiname ist "<player.id>-…"
-- (siehe PlayersAdmin.tsx/MyProfileModal.tsx) — Helper extrahiert die
-- Spieler-ID robust (Exception-Handler statt riskantem ungeschütztem
-- ::uuid-Cast, der sonst bei einem Dateinamen ohne gültige UUID die ganze
-- Policy-Auswertung mit einem Fehler abbrechen würde).
create or replace function public._player_photo_owner_team_ok(p_name text)
returns boolean
language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  v_id := substring(p_name from '^[0-9a-fA-F-]{36}')::uuid;
  return exists (select 1 from public.players pl where pl.id = v_id and public.can_access_team(pl.team_id));
exception when others then
  return false;
end;
$$;

drop policy if exists "player photos insert trainer" on storage.objects;
create policy "player photos insert trainer" on storage.objects for insert
  with check (
    bucket_id = 'player-photos'
    and public.is_trainer()
    and public._player_photo_owner_team_ok(name)
  );

drop policy if exists "player photos update trainer" on storage.objects;
create policy "player photos update trainer" on storage.objects for update
  using (
    bucket_id = 'player-photos'
    and public.is_trainer()
    and public._player_photo_owner_team_ok(name)
  );

drop policy if exists "player photos delete trainer" on storage.objects;
create policy "player photos delete trainer" on storage.objects for delete
  using (
    bucket_id = 'player-photos'
    and public.is_trainer()
    and public._player_photo_owner_team_ok(name)
  );
