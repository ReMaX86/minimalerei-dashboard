-- Trainer sollen Strafen (offen wie bezahlt) wieder löschen können, u. a.
-- um Testeinträge zu entfernen. Ein reines "delete from fine_assignments"
-- würde bei einer bereits bezahlten Strafe die zugehörige
-- team_cash_transactions-Buchung verwaist zurücklassen (kein FK in dieser
-- Richtung) — die RPC löscht beides atomar.
create or replace function public.delete_fine_assignment(p_fine_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fine public.fine_assignments;
begin
  if not public.is_trainer() then
    raise exception 'Nur Trainer können Strafen löschen.';
  end if;

  select * into v_fine from public.fine_assignments where id = p_fine_id;
  if v_fine.id is null then
    return;
  end if;
  if not public.can_access_team(v_fine.team_id) then
    raise exception 'Kein Zugriff auf dieses Team.';
  end if;

  if v_fine.team_cash_transaction_id is not null then
    delete from public.team_cash_transactions where id = v_fine.team_cash_transaction_id;
  end if;

  delete from public.fine_assignments where id = p_fine_id;
end;
$$;

grant execute on function public.delete_fine_assignment(uuid) to authenticated;
