-- Codify the project's legacy Supabase default privileges so `supabase db diff`
-- (schema-drift CI) stops reporting phantom grant drift.
--
-- Background: this project predates Supabase's removal of the permissive
-- default API-role grants. In prod, `pg_default_acl` grants ALL on tables (and
-- rwU on sequences, execute on functions) in schema public to anon /
-- authenticated / service_role, and every existing table/view carries those
-- grants — row security (RLS) is the actual access gate throughout this
-- codebase. Newer CLI shadow databases are initialised with the NEW baseline
-- (no data-access default grants), so the schema-drift diff flagged a
-- `grant select/insert/update/delete` on nearly every table, and
-- drop/recreated four views whose ACLs differed for the same reason
-- (admin_sold_comp_outliers, admin_sold_source_summary,
-- pokemon_card_images_with_market_activity, pokemon_sealed_products_browse).
--
-- This migration makes the grant posture explicit so any freshly-replayed
-- database matches prod. Applying it to prod is a pure no-op re-grant:
-- verified before writing (2026-07-08) that prod has NO table/view privilege
-- ever revoked in any migration (only `revoke execute` on functions, which
-- this migration does not touch), so the blanket grants below reproduce
-- exactly the privileges prod already has.
--
-- This deliberately does NOT weaken or strengthen security: access control
-- remains RLS + operator gating (invariant #8). If we ever migrate to the new
-- restrictive-grant baseline, that is its own project — remove this file's
-- defaults, add per-table grants, and audit every RLS policy first.

begin;

-- Existing objects: mirror prod's legacy grants (includes views).
grant all on all tables    in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;

-- Future objects created by migrations (which run as postgres): keep replayed
-- databases on the same defaults prod has in pg_default_acl, so tables added
-- by later migrations don't reintroduce the same phantom drift.
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;

commit;
