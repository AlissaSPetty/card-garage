ALTER TABLE public.market_sold_comps
  ADD COLUMN IF NOT EXISTS last_verified_empty_at TIMESTAMPTZ;

COMMENT ON COLUMN public.market_sold_comps.last_verified_empty_at IS
  'Set when fetchSoldCompsAverageCents returns ack=Success with 0 results
   (a verified clean empty, not a 503/error). Null means we have never
   received a clean empty for this card+finish, or real data arrived after
   the last empty. Distinct from last_checked_at (which updates on any
   non-error outcome).';
