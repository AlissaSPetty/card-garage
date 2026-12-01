-- 20261087000000_drop_ppt_cheap_inflated.sql
--
-- Workstream sold-source-corroboration, Part 1: retire the inert SQL copy of
-- the cheap-inflated PokemonPriceTracker rule (20261074000000).
--
-- Why it is dead: PPT is graded-only (its API dropped raw eBay sales on
-- 2026-10-14), the worker no longer writes a PPT raw comp, and 20261084000000
-- deleted the frozen ones, so the predicate could never fire. Its only caller,
-- due_sold_threshold_alerts(), stopped using it in 20261086000000 (replaced by
-- the TCG-corroboration gate). Checked before dropping (prod, read-only,
-- 2026-12-01): no other function body and no view references it; no repo
-- migration after 20261074000000 calls it. The frontend and Edge copies are
-- removed in the same change (soldCompSource.ts; _shared/listing/
-- ppt_cheap_inflated.ts -> sold_comp_cap.ts, which keeps only the asking cap).
--
-- `restrict` (the default) on purpose: if anything did still depend on it,
-- the migration should fail loudly rather than cascade.

drop function if exists public.ppt_cheap_inflated(text, integer, integer) restrict;
