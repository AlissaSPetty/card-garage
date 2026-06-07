-- Allow authenticated users to read the hot movers list.
-- RLS was enabled on this table but no policies existed, causing all selects
-- to return 0 rows and the Hot 24 widget to never render.
create policy "authenticated users can read hot movers"
  on public.dashboard_hot_movers
  for select
  to authenticated
  using (true);
