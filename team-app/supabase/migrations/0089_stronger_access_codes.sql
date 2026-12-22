-- Der bisherige Zugangscode (3 Buchstaben aus dem Namen + 2 zufällige
-- Ziffern, z. B. "LOU72") ist zu leicht zu erraten: wer den Namen des
-- Spielers/Betrachters kennt (oft öffentlich, z. B. im Mannschaftskader),
-- muss nur noch 100 zweistellige Kombinationen durchprobieren.
--
-- Neu: 6 komplett zufällige Zeichen aus einem Alphabet ohne leicht zu
-- verwechselnde Zeichen (kein 0/O, 1/I/L) — keine Ableitung mehr aus dem
-- Namen, dadurch ~7*10^8 statt ~100 mögliche Codes, bei weiterhin nur 6
-- statt bisher 5 einzutippenden Zeichen. CodeInput.tsx erlaubt bereits bis
-- zu 8 Zeichen, es ist also keine Frontend-Änderung nötig.
--
-- Wichtig: das ändert nur, welche Codes ab jetzt NEU vergeben werden.
-- Bereits vergebene (eingelöste oder noch nicht eingelöste) Codes bleiben
-- unverändert in player_access_codes/viewer_access_codes stehen und
-- funktionieren weiter — niemand wird durch diese Migration ausgeloggt
-- oder braucht einen neuen Code.
create or replace function public.generate_access_code(p_name text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alphabet text := 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  v_code text;
  v_attempt int := 0;
  i int;
begin
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.player_access_codes where access_code = v_code)
      and not exists (select 1 from public.viewer_access_codes where access_code = v_code);
    v_attempt := v_attempt + 1;
    if v_attempt > 50 then
      v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      exit;
    end if;
  end loop;

  return v_code;
end;
$$;
