-- ---------------------------------------------------------------------------
-- 20261081000000_unfreeze_mee_24461.sql
--
-- One-off data correction: unfreeze tcgcsv group 24461 "MEE: Mega Evolution
-- Energies" by clearing its stored TCGplayer prices, so the next nightly
-- ingest writes the real ones.
-- ---------------------------------------------------------------------------
-- WHY. 24461 is an OLD group (publishedOn 2025-09-26) that received new
-- "(30th Celebration)" energies on 2026-08-29. Their real prices dropped
-- 96.9-99.0% from the presale prices we stored, so every night the run-level
-- plausibility gate (tcgcsvGroupPricePlausibility, _shared/listing/
-- tcgcsv_product.ts) refuses the whole group: "10/16 existing non-null prices
-- would ... shift > 50% (10)" on 2026-10-26. The release-window relaxation
-- (2026-09-21) does not reach it — the group's release date is a year old —
-- and widening relChangeThreshold to cover 99% moves would destroy the
-- unit-shift protection (CLAUDE.md, TCGplayer catalog sync row: "Fix that
-- class with a curated price row, not by loosening this").
--
-- The operator ACK (20261027000000) is pinned to last_error, so it expires
-- every time one more energy's price moves (8/16 -> 9/16 -> 10/16), and
-- catalog_failed_groups has been red on most digests since. The group's other
-- products have not updated since 2026-08-29 either.
--
-- HOW. The gate compares incoming prices only against EXISTING NON-NULL
-- stored prices (the ingest loads them with .not("tcgplayer_price_cents",
-- "is", null)). With this group's stored prices NULL, the gate has nothing to
-- judge, the next ingest passes, writes the real tcgcsv prices for every
-- product, and DELETEs the 24461 failed-groups row (clearing the WARN).
-- No override row, no follow-up migration, and the gate itself is unchanged.
--
-- The WHOLE group is cleared, not just the shifted products: SQL cannot see
-- tcgcsv's live prices to tell which 10 moved, and the other 6 are equally
-- stale (frozen since 08-29). Clearing both the legacy scalar AND the
-- per-finish JSON matches the suppress shape of pokemon_card_price_override
-- (20261028000000): a NULL JSON is the "TCG data hasn't arrived" state, so
-- tcgplayer_active_finishes() keeps all finishes (nothing drops out of a sold
-- enqueuer). Until the next ingest these products read as UNPRICED — the
-- state ~4.3% of the catalog is normally in — instead of showing a stale
-- presale price, which is the more honest of the two.
--
-- Side effects checked:
--   * trg_pokemon_card_images_clear_low_value_exclusion fires only on a move
--     from < 99c / NULL to >= 99c, so this UPDATE does not fire it; the
--     ingest's later write of a real >= 99c price does, which is correct.
--   * trg_apply_pokemon_card_price_override / _set_release_date_override:
--     no rows for this group's products, so they are no-ops here.
--   * Hot movers: the recovering ingest reads the deleted failed-groups row's
--     _plausibility: error and writes a catalog_group_freeze_recovery marker
--     (20261070000000), so the freeze-spanning delta is suppressed rather than
--     published as an overnight crash. The amounts are tiny regardless.
--   * No market_sold_comps / snapshots are touched (invariant #1 n/a).
--
-- Safety: if the next payload were itself bad (the truncated/empty /prices
-- case the gate exists for), the worst outcome is that these products STAY
-- unpriced, never wrongly priced — the gate is bypassed for this one group's
-- first run only, because there is nothing stored to compare against.
--
-- Self-selecting and no-op-safe: it acts only while 24461 is still in
-- tcgcsv_ingest_failed_groups with a _plausibility: error, and selects the
-- group's products by card_set = that row's name (the tcgcsv group name).
-- If the group has already recovered, it updates zero rows.
--
-- Precedent: 20260531140000 (one-time catalog data correction). Expected on
-- prod 2026-10-26: ~16 priced products.
-- ---------------------------------------------------------------------------

do $$
declare
  v_set  text;
  v_rows int := 0;
begin
  select g.name into v_set
    from public.tcgcsv_ingest_failed_groups g
   where g.group_id = 24461
     and g.last_error like '%_plausibility:%';

  if v_set is null then
    raise notice 'unfreeze_mee_24461: group 24461 is not refused on plausibility — nothing to do';
    return;
  end if;

  update public.pokemon_card_images p
     set tcgplayer_price_cents      = null,
         tcgplayer_prices_by_finish = null
   where p.card_set = v_set
     and (p.tcgplayer_price_cents is not null or p.tcgplayer_prices_by_finish is not null);
  get diagnostics v_rows = row_count;

  raise notice 'unfreeze_mee_24461: cleared stored TCGplayer prices on % products in "%"', v_rows, v_set;
end $$;
