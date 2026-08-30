-- Curated TCGplayer price overrides, round 2: suppress 12 implausible SEALED
-- joke listings.
--
-- This is a DATA-ONLY migration. The mechanism — the
-- public.pokemon_card_price_override table, the
-- apply_pokemon_card_price_override() BEFORE INSERT/UPDATE trigger, and the
-- no-op-assignment backfill pattern — all shipped in
-- 20261028000000_price_override_suppress_implausible.sql (which seeded the one
-- SINGLES joke, the $100k Eevee). Nothing structural changes here; we add 12
-- rows to the existing curation table and let the existing trigger rewrite the
-- stored values.
--
-- WHY THESE 12. The 2026-08-29 anomaly work was singles-scoped and deliberately
-- left sealed for a separate review (recorded in AGENT_STATUS
-- uncomped-highvalue-query-fix + SESSION_HANDOFF). Reviewed 2026-08-30: the
-- sealed price-high sort was topped by joke/placeholder TCGplayer listings, the
-- same class as the Eevee. Every row below shares the joke signature:
--   * market_cents IS NULL   — no TCGplayer market average (no real sales), and
--   * low_cents == high_cents — a SINGLE listing sets the whole price, and
--   * the price sits ~15x-90x the product's real secondary-market range.
-- Several also carry giveaway vanity prices (repeating-8 "prosperity" numbers,
-- or $X,999.99 ambitious rounding) — e.g. the Burning Shadows Case at
-- $188,888.88.
--
-- Only this HIGH-CONFIDENCE tier is suppressed. Genuinely-valuable WOTC-era
-- boxes (Base Set Unlimited $100k with 2+ listings, Jungle 1st Ed $15k, Base
-- Set Shadowless) and the borderline 2-listing modern packs were deliberately
-- LEFT ALONE — the operator's call, because wrongly nulling a real rare box is
-- invisible harm. The next joke listing is one more INSERT here; nothing alarms
-- on it (same known limit the singles fix has).
--
-- SUPPRESS-TO-NULL TRADEOFF (unchanged from 20261028000000, accepted per card):
-- nulling both tcgplayer_price_cents and tcgplayer_prices_by_finish makes the
-- product behave EXACTLY like an unpriced catalog row (~4.3% of the catalog).
-- On the Edge side that means its BIN/deal presence is dropped and the PPT sold
-- leg is skipped on the next crawl touch (the pre-existing finish-tri-sync
-- asymmetry documented at length in 20261028000000 and CLAUDE.md). Fine for a
-- joke-priced sealed SKU that never had reliable data; the alternative (leaving
-- a $188k case pinning sorts / inflating portfolios / bleeding into public
-- structured data) is worse. Note the four "Case" products are already excluded
-- from the sealed grid (pokemon_sealed_products_browse drops case/display
-- SKUs), so their footprint was portfolio + public-pages structured data rather
-- than the grid's price-high top; the in-grid boxes/tins are the ones that
-- pinned the visible sort.
--
-- Nothing downstream to purge, verified the same way as the Eevee: none of
-- these ever entered snapshots / card_price_history / deltas / hot-movers,
-- which all key on market_price_cents — and market_cents has always been NULL
-- for every one of them (that is half the joke signature).

-- 1) Seed the 12 suppressions ------------------------------------------------
-- override_price_cents = NULL is the SUPPRESS case (see the table/trigger
-- contract in 20261028000000). Real-value context in each note is an
-- approximate secondary-market range, for the next operator's sanity check.
insert into public.pokemon_card_price_override (tcgplayer_product_id, override_price_cents, note)
values
  (475436, null, '$188,888.88 joke listing — "Burning Shadows Booster Box Case" (SM - Burning Shadows, card 720a1b88-bfe4-46df-b68e-ea32fa184672). Vanity repeating-8 price, market_cents null, low==high (single listing); a real Burning Shadows case is ~$2-3k (~60-90x). Reviewed 2026-08-30 (sealed high-price review).'),
  (98596,  null, '$52,400 joke listing — "Hidden Legends Booster Box" (EX Hidden Legends, card 7442a4fa-348f-4be1-b641-6f835eaeb295). market_cents null, low==high (single listing); real ~$1.5-3k (~20x). Reviewed 2026-08-30.'),
  (98543,  null, '$45,000 joke listing — "Rising Rivals Booster Box" (Rising Rivals, card ab38e236-f5a1-4585-9bfd-5f2fa1c9aaf6). market_cents null, low==high (single listing); real ~$1-2k (~30x). Reviewed 2026-08-30.'),
  (98516,  null, '$12,999 joke listing — "Plasma Freeze Booster Box" (Plasma Freeze, card 10b712fd-8678-4e95-a606-8f3cd33b971f). market_cents null, low==high (single listing); real ~$0.6-0.9k (~15x). Reviewed 2026-08-30.'),
  (91594,  null, '$12,000 joke listing — "Flashfire Booster Box" (XY - Flashfire, card 7a39966a-9e7e-41f7-bce1-f94ae06af53b). market_cents null, low==high (single listing); real ~$0.4-0.7k (~20x). Reviewed 2026-08-30.'),
  (98028,  null, '$7,899.99 joke listing — "XY Roaring Skies Elite Trainer Box" (XY - Roaring Skies, card 67d1d2b6-1ff4-4d2b-a38e-109a6b87348b). market_cents null, low==high (single listing); real ~$150-300 (~30x). Reviewed 2026-08-30.'),
  (206309, null, '$6,999.99 joke listing — "Clash of Legends Box - Darkrai & Cresselia Legend" (Miscellaneous Cards & Products, card c29fbcd6-aec3-41a5-9dbf-99969836fb6e). market_cents null, low==high (single listing); real ~$40-80 (~90x). Reviewed 2026-08-30.'),
  (148154, null, '$5,356.87 joke listing — "Charizard GX Premium Collection" (SM - Burning Shadows, card 15d0858f-1549-4efd-9617-5264e612c78b). market_cents null, low==high (single listing); real ~$60-100 (~60x). Reviewed 2026-08-30.'),
  (107108, null, '$5,000 joke listing — "Mega Blaziken EX & Mega Swampert EX Premium Collection (Set of 2)" (XY - BREAKthrough, card 7feaf5c9-1deb-4646-b370-d7c88c5dd6b0). market_cents null, low==high (single listing); real ~$50-80 (~70x). Reviewed 2026-08-30.'),
  (91612,  null, '$3,989 joke listing — "Charizard Ex Box" (XY - Flashfire, card d284b2b8-5ed2-4a04-8c01-9ada9bd8d033). market_cents null, low==high (single listing); real ~$40-70 (~60x). Reviewed 2026-08-30.'),
  (249164, null, '$3,857.77 joke listing — "XY Flashfire Collector Chest" (XY - Flashfire, card f3162946-4af9-4bd2-b49a-bf9d8178eb03). market_cents null, low==high (single listing); real ~$40-70 (~55x). Reviewed 2026-08-30.'),
  (137095, null, '$3,500 joke listing — "Team Plasma Tin [Lugia EX]" (Plasma Blast, card 9c160825-95fc-470e-9666-d829ce8648a7). market_cents null, low==high (single listing); real ~$30-60 (~60x). Reviewed 2026-08-30.')
on conflict (tcgplayer_product_id) do update
  set override_price_cents = excluded.override_price_cents,
      note                 = excluded.note;

-- 2) One-time backfill of the already-stored bad values ----------------------
-- Same no-op-assignment pattern as 20261028000000 step 4: TOUCH each of the 12
-- rows and let the BEFORE trigger (apply_pokemon_card_price_override) rewrite
-- the price columns, then trg_pokemon_card_images_noop_suppress either writes
-- (values changed) or returns NULL (already correct). Idempotent, and it avoids
-- restating the trigger's suppression logic. Scoped to the 12 new product_ids
-- (not "every overridden row") so it does not needlessly re-touch the Eevee row
-- 20261028000000 already corrected — behaviourally identical either way since
-- that row is already suppressed, but this keeps the migration's blast radius
-- exactly the rows it introduces.
update public.pokemon_card_images pci
   set updated_at = pci.updated_at
 where pci.tcgplayer_product_id in
   (475436, 98596, 98543, 98516, 91594, 98028, 206309, 148154, 107108, 91612, 249164, 137095);
