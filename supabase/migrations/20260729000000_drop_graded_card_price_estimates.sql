-- Corrective cleanup: an alternate, simpler graded-price-estimate table was
-- built and pushed directly to this project during development, in parallel
-- with (and superseded by) the more complete graded-cards implementation
-- merged in this same batch (graded_card_sold_summaries + graded_card_sold_comps
-- daily buckets — see 20260724000000_graded_ppt_ingest.sql). Dropping the
-- superseded table; nothing reads it going forward.
drop table if exists public.graded_card_price_estimates;
