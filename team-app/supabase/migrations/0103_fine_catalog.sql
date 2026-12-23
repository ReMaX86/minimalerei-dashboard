-- Strafenkatalog (Migration 0103), zweiter Schritt nach der Mannschaftskasse
-- (0102) — eigenes Feature-Flag 'fines', unabhängig von 'team_cash'
-- aktivierbar (Default false, auch für neue Teams).
--
-- Zwei Tabellen statt einer, weil zwei unterschiedliche Dinge gebraucht
-- werden:
--   fine_catalog      – pro Team frei verwaltbare WIEDERVERWENDBARE Vorlagen
--                       ("Zu spät zum Training – 2€"), nur zum schnelleren
--                       Vergeben, keine Historie.
--   fine_assignments  – die tatsächlich an einen Spieler VERGEBENEN Strafen,
--                       mit eigenem offen/bezahlt-Status (anders als eine
--                       normale Teamkassen-Buchung landet eine Strafe NICHT
--                       sofort in der Kasse, sondern erst wenn sie bezahlt
--                       wurde — bis dahin soll sie sich beim Spieler stapeln
--                       können). label/amount sind hier bewusst eine Kopie
--                       (nicht FK auf fine_catalog): eine später bearbeitete
--                       oder gelöschte Vorlage darf die Historie bereits
--                       vergebener Strafen nicht verändern.
create table public.fine_catalog (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id),
  label text not null,
  default_amount numeric(8,2) not null check (default_amount > 0),
  created_at timestamptz not null default now()
);

alter table public.fine_catalog enable row level security;

create policy "fine_catalog select" on public.fine_catalog for select
  using (public.can_access_team(team_id));

create policy "fine_catalog write trainer" on public.fine_catalog for all
  using (public.is_trainer() and public.can_access_team(team_id))
  with check (public.is_trainer() and public.can_access_team(team_id));

create table public.fine_assignments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id),
  player_id uuid not null references public.players (id),
  label text not null,
  amount numeric(8,2) not null check (amount > 0),
  note text not null default '',
  assigned_by_name text not null,
  assigned_at timestamptz not null default now(),
  paid_at timestamptz,
  team_cash_transaction_id uuid references public.team_cash_transactions (id) on delete set null
);

create index fine_assignments_team_id_idx on public.fine_assignments (team_id, assigned_at desc);
create index fine_assignments_open_idx on public.fine_assignments (player_id) where paid_at is null;

alter table public.fine_assignments enable row level security;

create policy "fine_assignments select" on public.fine_assignments for select
  using (public.can_access_team(team_id));

create policy "fine_assignments write trainer" on public.fine_assignments for all
  using (public.is_trainer() and public.can_access_team(team_id))
  with check (public.is_trainer() and public.can_access_team(team_id));

-- "Als bezahlt markieren": erzeugt atomar die zugehörige Teamkassen-Buchung
-- (category='strafe', booked_on=heute – das Zahlungsdatum, nicht das
-- Vergabedatum) UND setzt paid_at/team_cash_transaction_id in einem Schritt,
-- statt zwei unabhängiger Client-Writes, die bei einem Fehler zwischen
-- beiden auseinanderlaufen könnten.
create or replace function public.mark_fine_paid(p_fine_id uuid, p_booked_by_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fine public.fine_assignments;
  v_tx_id uuid;
begin
  if not public.is_trainer() then
    raise exception 'Nur Trainer können Strafen als bezahlt markieren.';
  end if;

  select * into v_fine from public.fine_assignments where id = p_fine_id for update;
  if v_fine.id is null then
    raise exception 'Strafe nicht gefunden.';
  end if;
  if not public.can_access_team(v_fine.team_id) then
    raise exception 'Kein Zugriff auf dieses Team.';
  end if;
  if v_fine.paid_at is not null then
    return;
  end if;

  insert into public.team_cash_transactions (team_id, booked_on, type, category, amount, description, player_id, booked_by_name)
  values (v_fine.team_id, current_date, 'income', 'strafe', v_fine.amount, v_fine.label, v_fine.player_id, p_booked_by_name)
  returning id into v_tx_id;

  update public.fine_assignments set paid_at = now(), team_cash_transaction_id = v_tx_id where id = p_fine_id;
end;
$$;

grant execute on function public.mark_fine_paid(uuid, text) to authenticated;

insert into public.feature_flags (team_id, key, enabled)
select id, 'fines', false from public.teams
on conflict (team_id, key) do nothing;
