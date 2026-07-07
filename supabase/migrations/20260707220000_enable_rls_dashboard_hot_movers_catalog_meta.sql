-- Both dashboard_hot_movers and listing_catalog_meta already have a
-- "select to authenticated" policy (migrations 20260607213126 and
-- 20260608044707 respectively), added under the belief that RLS was already
-- enabled on these tables. It never was — no migration ever ran ENABLE ROW
-- LEVEL SECURITY for either table, so the policies have been dormant since
-- creation and both tables have been fully readable/writable by anon and
-- authenticated alike (found via the DB advisor, 2026-07-07). Writers are
-- unaffected: the only code that writes either table is
-- finalize_listing_catalog_generation_bump() / set_listing_catalog_ingest_running(),
-- both `security definer`, which bypasses RLS.
alter table public.dashboard_hot_movers enable row level security;
alter table public.listing_catalog_meta enable row level security;
