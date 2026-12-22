-- Gleiches Muster wie 0090 (clubs/teams): bei der produktiven
-- Mehr-Mannschafts-Migration fehlten der service_role auch auf viewers,
-- viewer_auth_links, carpool_offers und carpool_seekers die GRANTs.
-- Folge: api/notify.ts konnte per Service-Role-Client nicht mehr daraus
-- lesen -> Push an Betrachter-Accounts sowie Fahrgemeinschafts-Push
-- (Ein-/Austragen, Mitfahr-Suche-Match) liefen seit dem Go-Live still ins
-- Leere ("permission denied", vom Trigger abgefangen und verschluckt).
grant select, insert, update, delete on public.viewers to service_role;
grant select, insert, update, delete on public.viewer_auth_links to service_role;
grant select, insert, update, delete on public.carpool_offers to service_role;
grant select, insert, update, delete on public.carpool_seekers to service_role;
