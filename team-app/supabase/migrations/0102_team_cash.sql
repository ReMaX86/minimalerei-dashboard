-- Mannschaftskasse: freies Einnahmen-/Ausgaben-Ledger pro Team, hinter dem
-- neuen Feature-Flag 'team_cash' einzeln aktivierbar (siehe FEATURE_LABELS in
-- types/database.ts) — Default false für alle bestehenden Teams UND für
-- künftig neu angelegte (bewusst NICHT in create_team() aufgenommen, anders
-- als die meisten anderen Funktionen dort: ein Geld-Feature soll ein Verein
-- bewusst anschalten, nicht automatisch mitbekommen).
--
-- category ist eine feste Liste fürs Icon/Label (siehe TEAM_CASH_CATEGORY_
-- LABELS im Frontend) — 'strafe' ist schon mit dabei für den geplanten
-- zweiten Schritt (Strafenkatalog), auch wenn der noch nicht existiert: eine
-- Strafe wird später einfach eine Buchung mit category='strafe' sein.
--
-- player_id ist optional (z. B. "wessen Beitrag"/"wer wurde bestraft") und
-- bleibt beim Löschen des Spielers erhalten (on delete set null), damit die
-- Kassenhistorie nicht rückwirkend verzerrt wird. booked_by_name folgt dem
-- Muster von announcements.author_name (Migration 0012) — Klartext statt
-- FK auf auth.users, einfacher und ausreichend für reine Anzeige.
create table public.team_cash_transactions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id),
  booked_on date not null default current_date,
  type text not null check (type in ('income', 'expense')),
  category text not null check (category in ('beitrag', 'strafe', 'ausruestung', 'event', 'fahrtkosten', 'sonstiges')),
  amount numeric(8,2) not null check (amount > 0),
  description text not null default '',
  player_id uuid references public.players (id) on delete set null,
  booked_by_name text not null,
  created_at timestamptz not null default now()
);

create index team_cash_transactions_team_id_idx on public.team_cash_transactions (team_id, booked_on desc, created_at desc);

alter table public.team_cash_transactions enable row level security;

-- "Alle sehen alles" — wie bei anderen teaminternen Übersichten (Spiele,
-- Kader) kein weiteres Sichtbarkeits-Gate nach Rolle.
create policy "team_cash_transactions select" on public.team_cash_transactions for select
  using (public.can_access_team(team_id));

create policy "team_cash_transactions write trainer" on public.team_cash_transactions for all
  using (public.is_trainer() and public.can_access_team(team_id))
  with check (public.is_trainer() and public.can_access_team(team_id));

insert into public.feature_flags (team_id, key, enabled)
select id, 'team_cash', false from public.teams
on conflict (team_id, key) do nothing;
