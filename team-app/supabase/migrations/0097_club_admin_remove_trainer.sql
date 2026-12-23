-- Gegenstück zu club_admin_attach_trainer_to_team (0084/0085): ein
-- Club-Admin konnte einen Trainer zu einer weiteren Mannschaft hinzufügen,
-- aber nirgends wieder entfernen. Drei Fälle, je nachdem WAS entfernt wird:
--
-- 1) Der Trainer ist dieser Mannschaft nur per trainer_team_memberships
--    zugeordnet (eine seiner "weiteren" Mannschaften) -> einfach die
--    Mitgliedschaft löschen, Login/Heimat-Mannschaft bleiben unberührt.
-- 2) Die Mannschaft ist seine Heimat-Mannschaft (trainers.team_id), er hat
--    aber noch mindestens eine weitere Mitgliedschaft -> eine davon wird
--    zur neuen Heimat-Mannschaft befördert (Mitgliedschaft dafür gelöscht).
-- 3) Die Mannschaft ist seine einzige -> trainers_team_or_club_admin
--    (Migration 0082) verbietet team_id=null für einen normalen Trainer.
--    Ohne eine andere Mannschaft bliebe ein Login übrig, der nirgends mehr
--    Zugriff hätte — das macht nur als vollständiges Löschen des Logins
--    Sinn. Das braucht die Supabase Auth-Admin-API (service_role, nicht per
--    SQL erreichbar), daher hier nur als eigene Fehlermeldung
--    ('last_team_needs_full_removal'), die das Frontend abfängt und dafür
--    api/admin-remove-trainer.ts aufruft. Ist der Trainer selbst Club-Admin,
--    darf team_id dagegen leer bleiben (gleicher CHECK erlaubt das) — dann
--    reicht ein einfaches Leeren der Spalte, der Login bleibt für die
--    Vereinsverwaltung nutzbar.
create or replace function public.club_admin_remove_trainer_from_team(p_trainer_id uuid, p_team_id uuid)
returns table(status text)
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_club_id uuid := public.current_club_id();
  v_trainer public.trainers;
  v_other_team_id uuid;
begin
  if not public.is_club_admin() then
    raise exception 'not_authorized';
  end if;
  if p_trainer_id = auth.uid() then
    raise exception 'cannot_remove_self';
  end if;
  if not exists (select 1 from public.teams t where t.id = p_team_id and t.club_id = v_club_id) then
    raise exception 'not_authorized';
  end if;

  select * into v_trainer from public.trainers where id = p_trainer_id and club_id = v_club_id;
  if v_trainer.id is null then
    raise exception 'not_authorized';
  end if;

  if v_trainer.team_id is distinct from p_team_id then
    delete from public.trainer_team_memberships where trainer_id = p_trainer_id and team_id = p_team_id;
    status := 'unlinked';
    return next;
    return;
  end if;

  select team_id into v_other_team_id
  from public.trainer_team_memberships
  where trainer_id = p_trainer_id
  order by created_at
  limit 1;

  if v_other_team_id is not null then
    update public.trainers set team_id = v_other_team_id where id = p_trainer_id;
    delete from public.trainer_team_memberships where trainer_id = p_trainer_id and team_id = v_other_team_id;
    status := 'promoted';
    return next;
    return;
  end if;

  if not v_trainer.is_club_admin then
    raise exception 'last_team_needs_full_removal';
  end if;

  update public.trainers set team_id = null where id = p_trainer_id;
  status := 'cleared';
  return next;
end;
$$;
