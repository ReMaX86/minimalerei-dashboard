-- Ein Gerät kann im Lauf der Zeit zu verschiedenen Accounts gehören (Account-
-- Wechsel auf demselben Handy, Eltern/Kind teilen sich ein Gerät). Die
-- Browser-Push-Subscription (eindeutig über "endpoint") bleibt dabei gleich,
-- nur wer sie besitzen soll ändert sich. Ein einfaches
-- "upsert(..., {onConflict: 'endpoint'})" scheitert dabei an der RLS-Regel
-- "push_subscriptions own" (user_id = auth.uid()): die bestehende Zeile
-- gehört noch dem alten Account, die Update-Seite des Upserts wird deshalb
-- blockiert. Diese SECURITY-DEFINER-Funktion übernimmt den Besitzwechsel
-- gezielt und sicher (nur für den jeweils aufrufenden, eingeloggten Nutzer).
create or replace function public.claim_push_subscription(p_endpoint text, p_p256dh text, p_auth_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_endpoint is null or trim(p_endpoint) = '' then
    raise exception 'invalid_input';
  end if;

  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth_key);
end;
$$;

grant execute on function public.claim_push_subscription(text, text, text) to authenticated;
