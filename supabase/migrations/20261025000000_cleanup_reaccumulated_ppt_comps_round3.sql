-- ---------------------------------------------------------------------------
-- One-off data correction (round 3): delete any gross PPT/observed sold comps
-- the worker stored during the guard-deploy gap.
-- ---------------------------------------------------------------------------
-- Same defect class and the SAME selection as 20261017000000 (round 1) and
-- 20261019000000 (round 2) — see those headers for the full name-collision /
-- no-overwrite / finish-drift rationale. Nothing new is introduced here; this
-- is a third pass of an already-sanctioned cleanup.
--
-- Why a third pass: the hardened guard (ppt_sold_guard.ts) only went live with
-- the worker redeploy on ~2026-08-23. It blocks NEW writes, but no-overwrite
-- semantics mean a rejection returns the clean-empty shape and KEEPS the
-- last-known-good value — so the guard can never clear a gross row the worker
-- had already stored in the window before it deployed. Those rows need a
-- migration-borne delete, exactly as in rounds 1 and 2.
--
-- Selection is byte-for-byte the same as 20261019000000: PPT/observed source,
-- sample_size > 0, per-finish TCG baseline (Holo -> 'Holofoil', Reverse Holo ->
-- 'Reverse Holofoil') with a card-level tcgplayer_price_cents fallback,
-- SELF-CONSISTENT baselines ONLY (market inside its own low..high; low/high
-- apply only to a real per-finish detail, a card-level fallback has neither),
-- and ratio > 8x.
--
-- Deliberately NOT widened, and a later change must not widen it:
--   * the 4x-8x band stays — that is the write guard's territory, and the
--     well-sampled TCG-is-lagging cases live there (Eevee-173, $59 on n=204 at
--     4.5x). Deleting them is invisible harm.
--   * self-CONTRADICTORY baselines stay — there TCG's own number is the suspect
--     one and PPT may well be right (Pikachu (Corocoro Grey Star) class).
--   Both tails remain visible to operators in admin_sold_comp_outliers.
--
-- The matched PPT/observed snapshot rows go too, so card_price_history stops
-- forward-filling the junk flat line. market_observed_sales events are
-- permanent by policy and untouched.
--
-- Properties: self-selecting (no hardcoded ids — it deletes whatever currently
-- matches), data-only (no schema, no function, no cron change), and no-op-safe
-- (re-running deletes nothing once the rows are gone). It may legitimately
-- delete ZERO comps: that means the hardened guard prevented re-accumulation
-- outright, which is the desired outcome, not a failure of this migration.
--
-- market_sold_comps is single-writer (queue worker, invariant #1); this is the
-- sanctioned migration-borne one-off correction (precedents 20260702150000,
-- 20260720000000, 20261017000000, 20261019000000).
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

  raise notice 'cleanup_reaccumulated_ppt_comps_round3: deleted % comps, % snapshots',
    v_comps, v_snaps;
end $$;
