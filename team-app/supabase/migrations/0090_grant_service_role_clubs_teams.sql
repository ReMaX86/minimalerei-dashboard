-- Beim produktiven Anwenden von 0080 (clubs/teams-Fundament) ging ein Teil
-- der ursprünglich vorgesehenen GRANTs verloren, weil die Migration dort
-- aus einem echten Abhängigkeitsgrund in mehrere einzelne apply_migration-
-- Schritte aufgeteilt werden musste (siehe README zur Mehr-Mannschafts-
-- Umstellung) — dabei fehlte am Ende ein GRANT für die service_role auf
-- clubs/teams. Alle anderen Tabellen haben diesen Grant (siehe z. B.
-- players/trainers/games), clubs/teams als einzige neuen Tabellen aus 0080
-- nicht. service_role braucht ihn direkt (nicht nur über RLS), weil
-- api/admin-create-trainer.ts und die Erinnerungs-Functions (api/send-
-- *-reminders.ts) per Service-Role-Client direkt auf clubs/teams selektieren
-- — ohne diesen Grant schlug das seit dem Go-Live mit
-- "permission denied for table teams/clubs" (42501) fehl: sichtbar u. a.
-- als "Mannschaft konnte nicht geladen werden." beim Anlegen eines neuen
-- Trainers, und als stiller Fehlschlag der automatischen Trainings-/Kader-/
-- Kampfgericht-Erinnerungen seit dem Go-Live.
grant select, insert, update, delete on public.clubs to service_role;
grant select, insert, update, delete on public.teams to service_role;
