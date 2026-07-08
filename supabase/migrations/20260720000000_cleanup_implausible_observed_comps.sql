-- ---------------------------------------------------------------------------
-- One-off data correction (2026-07-08 audit follow-up), paired with the
-- observed-leg write guard added to the queue worker the same day: delete
-- observed-source sold comps that fail the sold_comp_ratio_ok band against a
-- SELF-CONSISTENT per-finish TCG baseline (market inside its own low..high —
-- the same precondition ppt_sold_guard.ts uses; against an inconsistent
-- baseline the TCG number is the suspect one and the comp is kept visible in
-- the outliers panel instead).
--
-- At migration time this matches exactly two card+finish pairs, both Reverse
-- Holo medians from disappearance-inferred events (wrong-card / damaged-copy
-- contamination — the underlying observation titles are already pruned, so
-- per-listing attribution can't be audited retroactively):
--   Rattata - 071/109  RH: $1.99  vs TCG RH market $43.17 (low $25, high $470)
--   Gengar (16)        RH: $33.20 vs TCG RH market $182.65 (low $140, high $2,010)
--
-- The other five observed RH outliers in the audit (Gengar 011/110, Eevee
-- 068/113, Crobat Delta Species, Houndoom (12), Gyarados (11)) are NOT
-- deleted: their TCG baselines are self-inconsistent thin vintage markets
-- (often a single TCGplayer listing) where the eBay-observed median may well
-- be the truer price.
--
-- market_observed_sales events are permanent by policy and untouched. The
-- observed-source snapshot rows for the matched pairs are deleted too — a
-- data correction per the 20260702150000 precedent, not a prune policy
-- change — so card_price_history stops forward-filling a junk flat line.
-- The sweep will re-enqueue these cards; the worker's new observed guard
-- refuses the same summary, falling through to the Browse-estimate leg
-- (which has its own guard).
--
-- market_sold_comps is normally single-writer (queue worker, invariant #1);
-- migration-borne one-off corrections have precedent (20260702150000).
-- ---------------------------------------------------------------------------

do $$
declare
  v_pairs record;
  v_comps int := 0;
  v_snaps int := 0;
  n int;
begin
  for v_pairs in
    with obs as (
      select msc.pokemon_card_image_id, msc.card_type,
             msc.average_price_cents,
             case msc.card_type::text
               when 'Holo'         then 'Holofoil'
               when 'Reverse Holo' then 'Reverse Holofoil'
               else msc.card_type::text
             end as finish_key,
             pci.tcgplayer_prices_by_finish as bf
        from public.market_sold_comps msc
        join public.pokemon_card_images pci on pci.id = msc.pokemon_card_image_id
       where msc.source = 'observed'
         and msc.average_price_cents is not null
    ),
    b as (
      select o.*,
             (o.bf -> o.finish_key ->> 'market_cents')::int as market,
             (o.bf -> o.finish_key ->> 'low_cents')::int    as low,
             (o.bf -> o.finish_key ->> 'high_cents')::int   as high
        from obs o
    )
    select pokemon_card_image_id, card_type
      from b
     where market is not null and market > 0
       and (low  is null or low  <= 0 or market >= low)
       and (high is null or high <= 0 or market <= high)
       and not public.sold_comp_ratio_ok(average_price_cents, market)
  loop
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = v_pairs.pokemon_card_image_id
       and s.card_type = v_pairs.card_type
       and s.source = 'observed';
    get diagnostics n = row_count;
    v_snaps := v_snaps + n;

    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = v_pairs.pokemon_card_image_id
       and c.card_type = v_pairs.card_type;
    get diagnostics n = row_count;
    v_comps := v_comps + n;
  end loop;

  raise notice 'cleanup_implausible_observed_comps: deleted % comps, % observed snapshots',
    v_comps, v_snaps;
end $$;
