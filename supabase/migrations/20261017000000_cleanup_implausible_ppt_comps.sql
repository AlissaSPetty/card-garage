-- ---------------------------------------------------------------------------
-- One-off data correction: delete grossly-contaminated PPT/observed sold comps
-- (name-collision contamination), paired with the write-guard hardening in
-- ppt_sold_guard.ts the same change.
-- ---------------------------------------------------------------------------
-- PokemonPriceTracker looks up sold data by card, but for cards it cannot
-- disambiguate — numberless promo/energy cards, jumbo/V-UNION *lots*, some
-- vintage promos — its ungraded aggregate picks up rare/graded/lot look-alikes,
-- so a $3.50 bulk "Fire Energy" comes back with a $1,125 "sold" average. These
-- values are servable (in card_price_history) and render on tiles + the price
-- history chart, so they are a real user-visible correctness defect.
--
-- Why they persist despite the 2026-07-08 write guard: (1) no-overwrite
-- semantics — a guard rejection returns the clean-empty shape, which KEEPS the
-- last-known-good value, so the guard blocks NEW bad writes but can never clear
-- one already stored; and (2) many are finish-DRIFTED (a Normal comp on a card
-- whose only active finish is now Holo), so the worker no longer refreshes them
-- at all. Neither self-corrects. This migration removes the stored values; the
-- hardened guard prevents re-accumulation on the next refresh.
--
-- Selection mirrors the guard exactly:
--   * per-finish TCG baseline (market/low/high) from tcgplayer_prices_by_finish,
--     falling back to the card-level tcgplayer_price_cents when the finish has
--     no per-finish detail — the same fallback tcgFinishBaselineForFinish() /
--     pptSoldAcceptable() now use (this is what catches the drifted Normal rows,
--     which the 20260720000000 observed cleanup's finish-keyed lookup missed).
--   * SELF-CONSISTENT baselines only (market inside its own low..high). Against
--     a self-contradictory baseline TCG's own number is the suspect one and PPT
--     may be correct (e.g. Pikachu (Corocoro Grey Star): TCG market $10 but its
--     own low/high $700, PPT $710) — those are KEPT and stay visible in the
--     outliers panel, same posture as ppt_sold_guard.ts and 20260720000000.
--   * ratio > 8x — DELIBERATELY well above the guard's 4x write band. DELETE is
--     destructive and irreversible ("discarded good data is invisible"), so the
--     floor targets only GROSS contamination (measured 8.2x–321x, 17 rows at
--     migration time: League-promo/unnumbered energies, V-UNION lots, promo
--     Dedenne/Dragonair, graded-lookalike Charmanders). The ambiguous 4x–8x
--     tail (some legitimately TCG-underpriced, e.g. Eevee-173 at 4.5x on n=204)
--     is left for the write guard to re-evaluate on refresh — a separate PPT
--     band-calibration question, not this defect.
--
-- The matched pair's PPT/observed snapshot rows are deleted too so
-- card_price_history stops forward-filling the junk flat line (same rationale
-- as 20260720000000). market_observed_sales events are permanent by policy and
-- untouched. The sweep re-enqueues these cards; the hardened guard now refuses
-- the same aggregate, so they fall through to clean-empty (card shows "—",
-- which is correct) rather than re-storing the bad value.
--
-- market_sold_comps is normally single-writer (queue worker, invariant #1);
-- migration-borne one-off corrections have precedent (20260702150000,
-- 20260720000000).
-- ---------------------------------------------------------------------------

do $$
declare
  v_pair record;
  v_comps int := 0;
  v_snaps int := 0;
  n int;
begin
  for v_pair in
    with cand as (
      select msc.pokemon_card_image_id as card_id,
             msc.card_type,
             msc.average_price_cents   as avg_cents,
             case msc.card_type::text
               when 'Holo'         then 'Holofoil'
               when 'Reverse Holo' then 'Reverse Holofoil'
               else msc.card_type::text            -- 'Normal' -> 'Normal'
             end as finish_key,
             pci.tcgplayer_prices_by_finish as bf,
             pci.tcgplayer_price_cents      as card_cents
        from public.market_sold_comps   msc
        join public.pokemon_card_images pci on pci.id = msc.pokemon_card_image_id
       where msc.source in ('pokemonpricetracker', 'observed')
         and msc.sample_size > 0
         and msc.average_price_cents is not null
    ),
    resolved as (
      select c.card_id, c.card_type, c.avg_cents,
             coalesce(
               (c.bf -> c.finish_key ->> 'market_cents')::numeric,
               c.card_cents::numeric
             ) as market,
             -- low/high only apply to a real per-finish detail; a card-level
             -- fallback has no range (mirrors tcgFinishBaselineForFinish).
             case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                  then (c.bf -> c.finish_key ->> 'low_cents')::numeric end as low,
             case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                  then (c.bf -> c.finish_key ->> 'high_cents')::numeric end as high
        from cand c
    )
    select card_id, card_type
      from resolved
     where market is not null and market > 0
       and (low  is null or low  <= 0 or market >= low)
       and (high is null or high <= 0 or market <= high)
       and avg_cents > 8 * market
  loop
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = v_pair.card_id
       and s.card_type = v_pair.card_type
       and s.source in ('pokemonpricetracker', 'pokemonpricetracker_history', 'observed');
    get diagnostics n = row_count;
    v_snaps := v_snaps + n;

    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = v_pair.card_id
       and c.card_type = v_pair.card_type;
    get diagnostics n = row_count;
    v_comps := v_comps + n;
  end loop;

  raise notice 'cleanup_implausible_ppt_comps: deleted % comps, % snapshots',
    v_comps, v_snaps;
end $$;
