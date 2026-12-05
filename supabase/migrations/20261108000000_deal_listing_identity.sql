-- 20261108000000_deal_listing_identity.sql
--
-- Store the identity of the eBay listing a market_rss_cards row links to, so
-- the deal finder can stop showing listings that are not the matched card or
-- condition (workstream `deal-listing-identity`, AGENT_STATUS.md).
--
-- BACKGROUND
-- market_deal_finder's bin_price_cents is the LAST element of
-- market_rss_cards.price_cents_history, i.e. the price of the currently-linked
-- listing (listing_url / ebay_item_id). Until now the row stored nothing about
-- WHICH listing that was beyond its URL: `rss_title` is our own canonical
-- string ("Pokemon TCG <name> <set> <number>"), never the eBay title, and the
-- ingest linked the LAST Browse result rather than Best Match #1. A labelled
-- prod sample found roughly half of the deals were a different card, a
-- different printing (Jumbo / Prize Pack / Staff / stamp / Cosmos ...), or a
-- played/damaged copy.
--
-- WHAT CHANGES
-- Four nullable text columns on public.market_rss_cards, written by the BIN
-- ingest (`ingestBrowseListingsForFinish`, shared by market-comps-ingest,
-- market-comps-card-fetch and the sold worker's Browse fallback) for the
-- currently-linked listing:
--   * listing_title           — the eBay listing title (Browse item_summary.title)
--   * leaf_category_id        — item_summary.leafCategoryIds[0]
--   * condition_id            — item_summary.conditionId
--   * listing_mismatch_reason — null = the listing passed the identity rule
--                               (deal_listing_identity.ts); otherwise a short
--                               reason code (played, number_mismatch,
--                               variant_missing, variant_extra, language,
--                               jumbo, lot, fake, graded)
-- The ingest now links the FIRST listing that passes the rule (processed last,
-- so it is also the ring-last entry = bin_price_cents). When no listing
-- passes, it links Best Match #1 and stores its non-null reason.
--
-- `rss_title` IS DELIBERATELY UNTOUCHED: `title_norm` is generated from it and
-- leads the dedupe unique index, so the eBay title must never be written there.
--
-- WHAT DOES NOT CHANGE
-- No function (no invariant #9 revoke needed), no grant (market_rss_cards'
-- existing table-level read posture covers new columns; the eBay title is
-- public listing data), no pg_cron, no index. Rows written before this lands
-- keep all four columns null until their next ingest.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the Edge functions that
-- write these columns (PostgREST rejects writes to unknown columns).

alter table public.market_rss_cards
  add column if not exists listing_title text,
  add column if not exists leaf_category_id text,
  add column if not exists condition_id text,
  add column if not exists listing_mismatch_reason text;

comment on column public.market_rss_cards.listing_title is
  'eBay Browse title of the currently-linked BIN listing (item_summary.title). Nullable: rows not re-ingested since 20261108000000 are null. NOT rss_title — rss_title stays our canonical identity string (title_norm/dedupe index).';

comment on column public.market_rss_cards.leaf_category_id is
  'eBay leaf category id (item_summary.leafCategoryIds[0]) of the currently-linked BIN listing; null when absent or not yet re-ingested.';

comment on column public.market_rss_cards.condition_id is
  'eBay numeric condition id (item_summary.conditionId, e.g. 4000 Ungraded, 2750 Graded) of the currently-linked BIN listing; null when absent. listing_condition holds the localized label.';

comment on column public.market_rss_cards.listing_mismatch_reason is
  'Null = the linked listing passed the ingest identity rule (supabase/functions/_shared/listing/deal_listing_identity.ts). Non-null = short reason code (played, number_mismatch, variant_missing, variant_extra, language, jumbo, lot, fake, graded); set only when NO Browse result passed and Best Match #1 was linked. Computed in TypeScript at ingest; there is no SQL twin.';

-- ---------------------------------------------------------------------------
-- VIEW RESTATE
-- ---------------------------------------------------------------------------
-- market_deal_finder restated VERBATIM from 20261105000000 (its latest
-- definition, price-discovery PR 7) with exactly two changes:
--   1. two added `and` predicates (reason non-null; interim untitled-variant):
--      exclude rows with a listing_mismatch_reason, and the interim
--      catalog-variant hide for untitled rows;
--   2. the view comment gains one sentence describing that exclusion.
-- No column added, removed or reordered (set_release_date stays last); grant
-- re-asserted exactly as 20261105000000 left it (anon + authenticated select).
--
-- Measured on prod 2026-12-04 (read-only, before this migration; listing_title
-- does not exist yet so only the interim rule can bite): 141 of 1,766 live
-- deals hidden — <$5 47 / $5-20 52 / $20-100 32 / >=$100 10 (comp band).
-- By trigger: Jumbo Cards 45, cosmos holo 35, prerelease 23, stamp 10,
-- championship 8, league promo 7, [staff] 6, master ball pattern 5,
-- shadowless 1, poke ball pattern 1. Sealed among them: 2 (a 2025 World
-- Championship Deck, a Base Set (Shadowless) booster pack).

create or replace view public.market_deal_finder
with (security_invoker = true)
as
select
  r.pokemon_card_image_id,
  r.card_type,
  pci.name,
  pci.card_set,
  pci.card_number,
  pci.series,
  pci.rarity,
  pci.image_url,
  pci.tcgplayer_price_cents,
  b.bin_cents                    as bin_price_cents,
  r.listing_url                  as bin_listing_url,
  r.ebay_item_id                 as bin_ebay_item_id,
  r.updated_at                   as bin_updated_at,
  s.average_price_cents          as sold_avg_cents,
  s.sample_size                  as sold_sample_size,
  s.source                       as sold_source,
  coalesce(s.last_checked_at, s.updated_at) as sold_checked_at,
  s.average_price_cents - b.bin_cents as savings_cents,
  round(
    (1 - (b.bin_cents::numeric / s.average_price_cents)) * 100
  )::int as discount_pct,
  r.listing_condition            as bin_condition,
  t.tcg_cents                    as tcg_market_cents,
  round(
    (1 - (b.bin_cents::numeric / h.anchor_cents)) * 100
  )::int as headline_discount_pct,
  h.anchor_cents - b.bin_cents   as headline_savings_cents,
  -- Appended (20261105000000, price-discovery PR 7): lets DealCard compute the
  -- "Price discovery · day N" chip without a second query. Override already
  -- applied by trigger (20261024000000).
  pci.set_release_date
from public.market_rss_cards r
join public.market_sold_comps s
  on s.pokemon_card_image_id = r.pokemon_card_image_id
 and s.card_type = r.card_type
join public.pokemon_card_images pci
  on pci.id = r.pokemon_card_image_id
cross join lateral (
  -- The price of the SPECIFIC listing bin_listing_url/bin_ebay_item_id point to,
  -- not the rolling average of every price ever seen for this card+finish. The
  -- price ring (appendUniquePriceRing, rss_market.ts) always stores the newest
  -- price LAST, and that newest price belongs to the currently-linked listing,
  -- so the last array element is the buyable price. Coalesce to the average is
  -- unreachable when average_price_cents is non-null (below) — defence in depth.
  select coalesce((r.price_cents_history ->> -1)::int, r.average_price_cents) as bin_cents
) b
cross join lateral (
  -- tcg_cents: the TCGplayer price for THIS finish (20261073000000), not the
  -- card-level scalar — market ?? low ?? direct from the per-finish detail,
  -- Normal falling back to the legacy scalar. NULL when TCGplayer has no price
  -- for the finish. Drives the TCG leg of the deal band and tcg_market_cents.
  --
  -- ratio_baseline_cents: what the ratio guard judges the comp against — the
  -- per-finish price, else (no per-finish price) the card-level scalar the
  -- guard used before this migration. The fallback keeps the guard from ever
  -- being LOOSER than it was: without it, a comp on a finish TCGplayer does not
  -- price at all (measured: a $3,468 PPT Holo comp on a card TCGplayer lists
  -- only as Reverse Holo at $590) would go unjudged and newly surface.
  select
    x.tcg_cents,
    coalesce(nullif(x.tcg_cents, 0), pci.tcgplayer_price_cents) as ratio_baseline_cents
  from (
    select public.tcgplayer_primary_price_cents(
      pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, r.card_type::text
    ) as tcg_cents
  ) x
) t
cross join lateral (
  -- anchor_cents: the HEADLINE anchor the displayed discount is measured
  -- against — the lower of the comp and the per-finish TCGplayer price. The
  -- comp on a tie (same value either way) and whenever TCGplayer has no
  -- positive price for the finish (NULL > 0 is not true -> else branch).
  -- Both inputs are int, so headline_savings_cents stays int like
  -- savings_cents.
  select case
    when t.tcg_cents > 0 and t.tcg_cents < s.average_price_cents then t.tcg_cents
    else s.average_price_cents
  end as anchor_cents
) h
cross join lateral (
  -- Normalized condition for the exclusion lists below: case-, edge- and
  -- internal-whitespace-insensitive. NULL stays NULL (unstated).
  select lower(regexp_replace(btrim(r.listing_condition), '\s+', ' ', 'g')) as cond
) c
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and b.bin_cents is not null
  and b.bin_cents > 0
  and r.listing_url is not null
  and r.updated_at >= now() - public.deal_finder_max_bin_age()
  -- Confirmed-ended listings drop off immediately (qty poll 404/410 or a user
  -- "Mark sold"). No-op when r.ebay_item_id is null (nothing to match on).
  and not exists (
    select 1 from public.market_listing_qty_ended e
    where e.ebay_item_id = r.ebay_item_id
  )
  -- A sold comp with no observed sales is a placeholder, not a baseline.
  -- `is distinct from 0` (20261050000000): identical for every non-null value;
  -- additionally admits sample_size NULL, which means "the source provides no
  -- count" (PriceCharting), NOT "no sales were found".
  and s.sample_size is distinct from 0
  and s.average_price_cents is not null
  -- Real sold baseline only — never a browse_estimate asking value
  -- (20261021000000; mirrors REAL_SOLD_SOURCES in soldCompSource.ts).
  and public.is_real_sold_source(s.source)
  -- Freshness backstop: don't measure a deal against a months-old baseline.
  -- 30 d is deliberately looser than the 21-day display-staleness tier
  -- (soldStaleness) — a backstop, not that tier re-implemented.
  and coalesce(s.last_checked_at, s.updated_at) >= now() - interval '30 days'
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline.
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- Don't build a buy recommendation on a comp we'd flag as bad data elsewhere.
  -- Judged against the PER-FINISH TCGplayer price when there is one, else the
  -- card-level price as before (t.ratio_baseline_cents, 20261073000000).
  --
  -- PriceCharting (20261061000000, narrowing 20261051000000's blanket
  -- exemption): exempt from the 0.25x LOW side only. Its ungraded values
  -- legitimately sit below TCGplayer on vintage cards (raw market vs
  -- graded/high-end demand) — that is the tail this source exists to serve.
  -- The 4x HIGH side is enforced: a comp several times TCGplayer is the
  -- wrong-mapping signature, and an inflated comp is precisely what
  -- manufactures a fake deal (the band below is BIN/comp, so the higher the
  -- comp the easier an ordinary listing clears it).
  --
  -- 20261079000000: the low-side exemption applies ONLY when the comp rests on
  -- a live, unflagged mapping (pricecharting_mapping_trusted(): non-null id,
  -- no card_number_mismatch, no console_name_mismatch). Any other
  -- PriceCharting comp — orphaned, negative-cached, or flagged as a likely
  -- wrong printing — gets the full sold_comp_ratio_ok band like every source.
  --
  -- CASE, not `ratio_ok(...) or ratio < 0.25`: SQL does not guarantee OR
  -- short-circuit, so a bare division would risk division-by-zero on a
  -- zero/NULL TCGplayer baseline. The null/<= 0 branch mirrors
  -- sold_comp_ratio_ok()'s own "nothing to judge -> pass" semantics.
  and (
    case
      when s.source is distinct from 'pricecharting'
        then public.sold_comp_ratio_ok(s.average_price_cents, t.ratio_baseline_cents)
      when not public.pricecharting_mapping_trusted(s.pokemon_card_image_id)
        then public.sold_comp_ratio_ok(s.average_price_cents, t.ratio_baseline_cents)
      when t.ratio_baseline_cents is null or t.ratio_baseline_cents <= 0
        then true
      else (s.average_price_cents::numeric / t.ratio_baseline_cents) <= 4.0
    end
  )
  -- Listing condition (20261073000000). Unstated (NULL) is always kept.
  --
  -- Any product: a graded slab is not comparable to an ungraded comp, and a
  -- for-parts/damaged listing is not comparable to anything. Graded in every
  -- language eBay has served us: Graded / Gradée (fr) / Valutata (it) /
  -- Bewertet (de). Their UNGRADED counterparts (Ungraded, Non gradé(e),
  -- Non gradata, Nicht bewertet) are deliberately NOT here.
  and (
    c.cond is null
    or c.cond not in (
      'graded', 'gradée', 'gradee', 'valutata', 'bewertet',
      'for parts or not working', 'damaged'
    )
  )
  -- Sealed products: allowlist new/sealed + unstated. Used / Open Box/Used /
  -- Like New / Very Good / Pre-owned / Usato / Occasion, Ungraded (a
  -- trading-card condition, i.e. cards pulled from the product), and any value
  -- not listed here are excluded — an opened product is not a sealed product.
  -- 'unspecified' is eBay's "not stated".
  --
  -- Sealed = blank card_number AND blank rarity: the catalog's measured sealed
  -- discriminator (20261003020000 — every rarity-bearing blank-number row is a
  -- card: Blue Border promos, unnumbered energies, deck cards). Blank
  -- card_number alone would read "Ungraded" on those real singles as an
  -- opened product.
  and (
    coalesce(btrim(pci.card_number), '') <> ''
    or coalesce(btrim(pci.rarity), '') <> ''
    or c.cond is null
    or c.cond in (
      'new', 'brand new', 'new/factory sealed', 'factory sealed',
      'new with tags', 'nuovo', 'sigillato/nuovo', 'neu',
      'nuevo/precintado de fábrica', 'neuf', 'unspecified'
    )
  )
  -- The deal band, on the LINKED listing's price (not the ring average) so the
  -- discount shown matches the listing "View on eBay" opens. Upper bound 0.80 =
  -- at least 20% under comp; lower bound 0.25 is a bad-data floor (a listing
  -- under a quarter of comp is nearly always damaged / a proxy-lot / a title
  -- mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80
  -- ...AND at least 20% under the TCGplayer market for this finish
  -- (20261073000000), whenever there is one. No baseline -> comp-only, as
  -- before. CASE keeps the comparison off a NULL baseline explicitly.
  and (
    case
      when t.tcg_cents is null or t.tcg_cents <= 0 then true
      else b.bin_cents::numeric <= 0.80 * t.tcg_cents
    end
  )
  -- Launch-week hide (20261105000000, price-discovery PR 7, operator decision
  -- 7.1 = Step 0 Q3): no deals while the card is in presale or launch week
  -- (release day 0-7). Both anchors are hype prices then (presale TCG market
  -- 1.5-2.5x settled; week-1 sales 2-5x), so "20% under both" can still be
  -- above the settled price -- and /deals is the affiliate surface. Days 8+
  -- stay, labelled client-side from set_release_date. coalesce() keeps a card
  -- with no release date (NULL phase) visible, like PR 4's alert pause.
  and coalesce(
        public.price_discovery_phase(
          pci.set_release_date,
          (pci.card_number is null or btrim(pci.card_number) = ''),
          current_date
        ),
        ''
      ) not in ('presale', 'launch_week')
  -- Listing identity (20261108000000, deal-listing-identity). The BIN ingest
  -- judges each Browse title against the catalog card
  -- (_shared/listing/deal_listing_identity.ts) and links the first passing
  -- listing; listing_mismatch_reason is non-null only when NO result passed and
  -- Best Match #1 was linked anyway (played, number_mismatch, variant_missing,
  -- variant_extra, language, jumbo, lot, fake, graded) -- never a deal.
  and r.listing_mismatch_reason is null
  -- Interim, until every row is re-ingested with a title (self-retires as
  -- listing_title fills in; the BIN crawl revisits deal cards within ~14 d):
  -- an untitled row on a VARIANT catalog card is unverifiable -- the eBay
  -- search cannot tell a Staff / stamped / Jumbo print from the plain card --
  -- so hide it. Mirrors interimCatalogIsVariant() exactly: the qualifier regex
  -- on the catalog NAME only (name + set would read "championship" into every
  -- World Championship Decks card), or card_set in INTERIM_VARIANT_SETS (Jumbo
  -- Cards only -- set membership alone is not evidence without a title). Not
  -- singles-only. Both literals are generated from the one TS fixture and a
  -- Jest test (dealListingIdentitySqlParity) asserts they are byte-identical.
  and not (
    r.listing_title is null
    and (
      btrim(coalesce(pci.card_set, '')) = any (array['Jumbo Cards']::text[])
      or coalesce(pci.name, '') ~* '\[staff\]|stamp|prerelease|master ball pattern|pok[eé] ball pattern|shadowless|league promo|championship|1st edition|cosmos holo'
    )
  );

comment on view public.market_deal_finder is
  'Active BIN listings priced at least 20% under BOTH a REAL sold comp (never a browse_estimate asking value) AND the per-finish TCGplayer market price when one exists (20261073000000; comp-only when TCGplayer has no price for the finish). Quality gating lives here, not in the client: BIN freshness, comp freshness, sample_size is distinct from 0, the low-value floor, the [0.25, 0.80] BIN/comp band, the BIN <= 0.80 x TCG leg, listing-condition exclusions (graded/for-parts on anything; any non-new stated condition on sealed), and the per-finish TCGplayer ratio guard. PriceCharting is exempt from the ratio guard''s 0.25x LOW side only when its comp rests on a live, unflagged mapping (pricecharting_mapping_trusted(), 20261079000000); its 4x HIGH side IS enforced (20261061000000). discount_pct/savings_cents are measured against the comp; tcg_market_cents is the per-finish TCGplayer baseline, NULL when there is none; headline_discount_pct/headline_savings_cents (last two columns) are measured against the LOWER of comp and tcg_market_cents (comp on a tie or when there is no TCGplayer price) — the numbers the deal card displays and every client filter/sort reads. bin_condition (20261063000000) is the eBay-reported condition of the linked listing (nullable). set_release_date (appended last, 20261105000000) feeds the client-side price-discovery chip; cards in presale or launch week (price_discovery_phase days < 8) are excluded (20261105000000). Listings whose linked eBay title failed the ingest identity rule (listing_mismatch_reason non-null) are excluded, and — until re-ingest fills listing_title — untitled rows on variant catalog cards (Jumbo Cards, or a name qualifier such as [Staff], stamp, prerelease, Master Ball Pattern) are excluded too (20261108000000). Anon-readable by design — every row is an eBay affiliate surface.';

grant select on public.market_deal_finder to anon, authenticated;
