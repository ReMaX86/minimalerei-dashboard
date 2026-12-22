-- Nachbesserungen aus der ersten echten Nutzung von Migration 0084
-- (Mehrfach-Team-Trainer): nach dem Hinzufügen eines Trainers in
-- ClubAdmin.tsx gab es keine sichtbare Bestätigung und keine Liste, wer
-- einer Mannschaft bereits zugeordnet ist, und der App-weite
-- Mannschafts-Umschalter (AuthContext.activeTeamId) war nur als
-- Übergangslösung in Admin.tsx verbaut statt an der naheliegenden Stelle
-- (Team-Pille im Start-Header, dort schon als TeamOption/onOpenSwitcher
-- vorbereitet). Die UI-Änderungen brauchten dafür zwei Ergänzungen:

-- 1) Club-Admins durften bisher nur ihre EIGENEN
--    trainer_team_memberships-Zeilen sehen (Policy "trainer_team_memberships
--    select own", siehe 0084) — für die neue "wer ist hier schon
--    hinterlegt"-Liste pro Mannschaft in ClubAdmin.tsx müssen sie aber alle
--    Mitgliedschaften innerhalb ihres eigenen Vereins sehen können.
create policy "trainer_team_memberships select club admin" on public.trainer_team_memberships
  for select using (
    public.is_club_admin() and exists (
      select 1 from public.trainers t
      where t.id = trainer_team_memberships.trainer_id and t.club_id = public.current_club_id()
    )
  );

-- 2) club_admin_attach_trainer_to_team() verglich E-Mails bisher
--    case-sensitiv und ohne zu trimmen (einfaches "=") — eine
--    Groß-/Kleinschreibungs- oder Leerzeichen-Abweichung zwischen der
--    eingegebenen und der gespeicherten E-Mail ließ die Funktion fälschlich
--    'trainer_not_found' werfen (vermuteter Grund für den ersten,
--    gescheiterten Versuch in der Praxis). E-Mails werden jetzt
--    unabhängig von Groß-/Kleinschreibung und führenden/folgenden
--    Leerzeichen verglichen.
create or replace function public.club_admin_attach_trainer_to_team(p_email text, p_team_id uuid)
returns table(trainer_name text)
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_trainer_id uuid;
  v_trainer_name text;
begin
  if not public.is_club_admin() then
    raise exception 'not_authorized';
  end if;
  if not exists (select 1 from public.teams t where t.id = p_team_id and t.club_id = public.current_club_id()) then
    raise exception 'not_authorized';
  end if;

  select id, name into v_trainer_id, v_trainer_name
  from public.trainers
  where lower(trim(email)) = lower(trim(p_email)) and club_id = public.current_club_id();

  if v_trainer_id is null then
    raise exception 'trainer_not_found';
  end if;

  insert into public.trainer_team_memberships (trainer_id, team_id)
  values (v_trainer_id, p_team_id)
  on conflict do nothing;

  trainer_name := v_trainer_name;
  return next;
end;
$$;
