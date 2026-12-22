-- Sealed MSRP defaults: curated product-type -> US MSRP table + per-product
-- overrides, applied into pokemon_card_images.retail_price_cents with
-- provenance (workstream `sealed-msrp-source`).
--
-- WHY: retail_price_cents (20260705030000) is load-bearing —
-- sealedSoldBaselineCents() uses it as the sold-comp plausibility baseline for
-- a sealed product with no TCGplayer price, card detail shows it as the MSRP
-- cell, and /collection's sealedMsrpPremium() reads it — but it had no
-- writer: 32 hand-entered rows against ~2.9k sealed products. Pokemon Center
-- scraping is ruled out (bot wall), so the operator chose curated defaults by
-- product type plus per-product overrides.
--
-- WHAT
--   1. pokemon_card_images.retail_price_source — provenance of the value:
--        'manual'       hand-entered on the row (the pre-existing values)
--        'override'     sealed_retail_price_override row for the product
--        'feed:<name>'  RESERVED for a future crawl/feed writer
--        'type_default' sealed_retail_price_default by product type + era
--      Precedence: manual > override > feed > type_default.
--        * manual wins outright — "never overwrite a hand-entered value".
--        * override beats feed: an override is a human correction keyed to one
--          product; if a feed is wrong for a product, the operator must be able
--          to pin it without the feed un-pinning it on its next run.
--        * feed beats type_default: a per-product observed price is more
--          specific than a per-type guess.
--      A NULL source with a non-NULL value is impossible after this migration
--      (CHECK below); a NULL value with source 'override' is legal and means
--      "suppress the default for this product".
--   2. A BEFORE INSERT/UPDATE trigger that tags any write to
--      retail_price_cents as 'manual' unless the writer set the source itself
--      or is the refresh function (transaction-local GUC
--      cardgarage.retail_price_writer). So an operator hand edit via
--      psql/Studio (`update ... set retail_price_cents = 4999`) keeps working
--      unchanged and is protected from the refresh. Clearing a manual value
--      (set to NULL) clears the source too, so the next refresh re-derives a
--      default; to keep a product blank, add an override row with NULL cents.
--   3. sealed_retail_price_default (product_type, effective_from) -> msrp_cents.
--      Resolved by the product's set_release_date: the latest row with
--      effective_from <= release date. A product released before a type's
--      earliest row gets nothing; a row with NULL msrp_cents means "price for
--      this era unknown — no default" (used for eras the seed is not sure of).
--   4. sealed_retail_price_override (tcgplayer_product_id) -> nullable cents.
--   5. sealed_msrp_product_type(name): a deliberately NARROW classifier. It is
--      NOT sealed_product_category() (that one buckets for dashboards and
--      lumps tins/collections together, and maps any "booster pack" name to
--      single_pack). Anything that is not one clean, single, fixed-content SKU
--      gets NULL: cases, displays, half/enhanced boxes, [Set of N]/art
--      bundles, store exclusives (Costco/Sam's/Dollar General ...), "Plus"
--      ETBs, collections/tins/decks/pin blisters, 1st-edition/vintage, code
--      cards, Trick or Trade, promo/cereal packs, 3-/4-card packs.
--   6. refresh_sealed_retail_price_defaults() — SECURITY DEFINER, cron-only,
--      invariant-#9 revoked. Re-derives every non-manual row; idempotent; only
--      writes rows whose (cents, source) actually changes.
--   7. pg_cron `refresh-sealed-retail-price-defaults` at 01:55 and 07:55 UTC —
--      after the tail of each tcgcsv ingest burst (00:20–01:05, 06:20–07:05),
--      so a product added by either burst picks up its default the same
--      morning. Also run once on apply.
--
-- Measured on a local stack holding the real 32.8k catalog (2026-12-10): of
-- 2,933 tight-sealed products 768 classify, 245 get a type default (the rest
-- of the classified are pre-SWSH, NULL-priced types/eras, or manual), 2,165
-- stay unclassified on purpose. Only 6 products that lack a TCGplayer price
-- gain an MSRP (the 163 classified no-TCG-price products are mostly pre-SWSH
-- or NULL-priced types), so the sold-guard baseline gain is small; the gain is
-- mostly the MSRP display.
--
-- Reads: retail_price_cents / retail_price_source stay anon-readable through
-- pokemon_card_images' existing column grants + RLS. The two new tables are
-- operator-only SELECT (invariant #8), service_role full; no client writes.

-- ---------------------------------------------------------------------------
-- 1. Provenance column + backfill
-- ---------------------------------------------------------------------------
alter table public.pokemon_card_images
  add column if not exists retail_price_source text;

update public.pokemon_card_images
   set retail_price_source = 'manual'
 where retail_price_cents is not null
   and retail_price_source is null;

alter table public.pokemon_card_images
  drop constraint if exists pokemon_card_images_retail_price_source_check;
alter table public.pokemon_card_images
  add constraint pokemon_card_images_retail_price_source_check
  check (
    (retail_price_source is null
       or retail_price_source in ('manual', 'override', 'type_default')
       or retail_price_source ~ '^feed:[a-z0-9_]+$')
    and (retail_price_cents is null or retail_price_source is not null)
  );

comment on column public.pokemon_card_images.retail_price_source is
  'Provenance of retail_price_cents: manual (hand-entered on the row; never overwritten) > override (sealed_retail_price_override) > feed:<name> (reserved for a future feed writer) > type_default (sealed_retail_price_default by product type + release era). Maintained by trg_apply_retail_price_provenance + refresh_sealed_retail_price_defaults(). See 20261120000000.';

-- ---------------------------------------------------------------------------
-- 2. Provenance trigger
-- ---------------------------------------------------------------------------
create or replace function public.apply_retail_price_provenance()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- The refresh function (and any future feed writer) sets this GUC
  -- transaction-locally and writes the source explicitly.
  if coalesce(current_setting('cardgarage.retail_price_writer', true), '') <> '' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.retail_price_cents is not null and new.retail_price_source is null then
      new.retail_price_source := 'manual';
    elsif new.retail_price_cents is null and new.retail_price_source is distinct from 'override' then
      new.retail_price_source := null;
    end if;
    return new;
  end if;

  -- UPDATE: a changed value with an untouched source is a hand edit.
  if new.retail_price_cents is distinct from old.retail_price_cents
     and new.retail_price_source is not distinct from old.retail_price_source then
    new.retail_price_source := case when new.retail_price_cents is null then null else 'manual' end;
  end if;
  return new;
end;
$$;

comment on function public.apply_retail_price_provenance() is
  'BEFORE INSERT/UPDATE trigger on pokemon_card_images: a write that changes retail_price_cents without also setting retail_price_source is tagged manual (NULL when the value is cleared). Skipped when the transaction-local GUC cardgarage.retail_price_writer is set (refresh_sealed_retail_price_defaults / future feed writers set it and write the source themselves). Named trg_apply_... so it fires before trg_pokemon_card_images_noop_suppress. See 20261120000000.';

revoke execute on function public.apply_retail_price_provenance() from public, anon, authenticated;
grant execute on function public.apply_retail_price_provenance() to service_role;

drop trigger if exists trg_apply_retail_price_provenance on public.pokemon_card_images;
create trigger trg_apply_retail_price_provenance
  before insert or update on public.pokemon_card_images
  for each row
  execute function public.apply_retail_price_provenance();

-- ---------------------------------------------------------------------------
-- 3. Defaults table (product type x era)
-- ---------------------------------------------------------------------------
create table if not exists public.sealed_retail_price_default (
  product_type   text        not null,
  effective_from date        not null,
  msrp_cents     integer     check (msrp_cents is null or msrp_cents > 0),
  note           text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (product_type, effective_from)
);

comment on table public.sealed_retail_price_default is
  'Curated US MSRP (cents) by sealed product type (sealed_msrp_product_type()) and era. A product resolves to the latest row with effective_from <= its set_release_date; released before the earliest row = no default; NULL msrp_cents = era price unknown, no default. Edit + run refresh_sealed_retail_price_defaults() (or wait for the 01:55/07:55 UTC cron). Operator-curated; see 20261120000000.';

alter table public.sealed_retail_price_default enable row level security;

drop policy if exists sealed_retail_price_default_operator_read on public.sealed_retail_price_default;
create policy sealed_retail_price_default_operator_read
  on public.sealed_retail_price_default
  for select
  to authenticated
  using ((select public.is_operator()));

revoke all on public.sealed_retail_price_default from anon, authenticated;
grant select on public.sealed_retail_price_default to authenticated;
grant all    on public.sealed_retail_price_default to service_role;

-- Era anchors (set_release_date of the first set of each era):
--   2020-02-07 Sword & Shield      2023-03-31 Scarlet & Violet
-- Sources: the msrp-research pass (2026-12-10) cross-checking US retailer
-- listings + the TPCi SV announcement. Pokemon publishes no MSRP feed, so
-- every figure is "high confidence, not certain".
--   * Pack $3.99 -> $4.49 is tied to the SV launch (2023-03-31; TPCi cited
--     inflation). 36-pack box tracks 36 x pack.
--   * Mega Evolution (2025-09-26+) is priced like SV — ETB $49.99, bundle
--     $26.94, box $161.64 corroborated against several US retailers — so no ME
--     row. (The operator's hand-entered ME values ETB $59.99 / bundle $31.99 /
--     box $179.99 do NOT match; they are 'manual' and left untouched.)
-- Nothing is seeded before Sword & Shield: pre-2020 sealed is collector-priced
-- and pre-SWSH MSRPs are not something this seed can state. A NULL msrp_cents
-- row = "this type is recognised but the era's price is unknown" — no default
-- until the operator fills it in.
--
-- !! = operator: please verify the figure.
insert into public.sealed_retail_price_default (product_type, effective_from, msrp_cents, note) values
  -- 10-card booster pack (loose, from a booster box)
  ('booster_pack',              '2020-02-07',   399, 'SWSH $3.99'),
  ('booster_pack',              '2023-03-31',   449, 'SV/ME $4.49 (TPCi SV-launch increase)'),
  -- sleeved booster pack (retail peg; priced above the loose pack)
  ('sleeved_booster_pack',      '2020-02-07',  null, '!! SWSH sleeved price unknown'),
  ('sleeved_booster_pack',      '2023-03-31',   499, 'SV/ME $4.99 (Target / GameStop listings)'),
  -- 36-pack booster box. No official consumer MSRP exists; this is the
  -- distributor "MSRP" retailers quote (36 x pack).
  ('booster_box',               '2020-02-07', 14364, 'SWSH $143.64 (36 x $3.99)'),
  ('booster_box',               '2023-03-31', 16164, 'SV/ME $161.64 (36 x $4.49); ME retailer listings $160-162'),
  -- 6-pack booster bundle
  ('booster_bundle',            '2020-02-07',  null, '!! pre-SV unknown: Lost Origin ~$18.99?, Silver Tempest $22.99-27.99 conflicting, Crown Zenith unclear'),
  ('booster_bundle',            '2023-03-31',  2694, 'SV/ME $26.94 (= 6 x $4.49; tcgdropradar rounds to $26.99)'),
  -- Elite Trainer Box (standard retail)
  ('elite_trainer_box',         '2020-02-07',  null, '!! SWSH unknown: $39.99 vs $49.99 (special sets like Shining Fates/Celebrations may differ) — no single price'),
  ('elite_trainer_box',         '2023-03-31',  4999, 'SV/ME $49.99'),
  -- Pokemon Center exclusive ETB (extra promo + more packs)
  ('pokemon_center_etb',        '2020-02-07',  null, '!! SWSH unknown ($50 vs $65 conflicting)'),
  ('pokemon_center_etb',        '2023-03-31',  5999, '!! SV/ME $59.99 (one aggregator source; not independently confirmed)'),
  -- Build & Battle Box / Stadium: recognised, price left to the operator
  ('build_battle_box',          '2020-02-07',  null, '!! unknown — sources contradictory ($19.99-$24.99 seen; operator hand-entered $49.99 for Chaos Rising)'),
  ('build_battle_box',          '2023-03-31',  2199, 'SV/ME $21.99 (operator-confirmed 2026-12-22)'),
  ('build_battle_stadium',      '2020-02-07',  null, '!! unknown — sources mix secondary-market prices with MSRP'),
  -- 3-pack blister (+ promo card + coin)
  ('three_pack_blister',        '2020-02-07',  1299, 'SWSH $12.99 (Astral Radiance / Battle Styles / Fusion Strike listings)'),
  ('three_pack_blister',        '2023-03-31',  1499, '!! SV/ME $14.99 (current listings; change date assumed = SV launch)'),
  -- checklane blisters
  ('checklane_blister',         '2020-02-07',   399, 'SWSH $3.99 = booster pack price (operator-confirmed 2026-12-22)'),
  ('checklane_blister',         '2023-03-31',   449, 'SV/ME $4.49 = booster pack price (operator-confirmed 2026-12-22)'),
  ('premium_checklane_blister', '2020-02-07',  null, '!! SWSH premium checklane price unknown'),
  ('premium_checklane_blister', '2023-03-31',  1499, 'SV/ME $14.99 (several current listings)')
on conflict (product_type, effective_from) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Per-product overrides
-- ---------------------------------------------------------------------------
create table if not exists public.sealed_retail_price_override (
  tcgplayer_product_id bigint primary key
    references public.pokemon_card_images (tcgplayer_product_id) on delete cascade,
  retail_price_cents   integer check (retail_price_cents is null or retail_price_cents > 0),
  reason               text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

comment on table public.sealed_retail_price_override is
  'Per-product MSRP override (cents; NULL = suppress any type default) applied by refresh_sealed_retail_price_defaults() as retail_price_source=override. Beats feed and type_default, never a manual row (to replace a manual value, clear it first). Keyed by tcgplayer_product_id. Operator-curated; see 20261120000000.';

alter table public.sealed_retail_price_override enable row level security;

drop policy if exists sealed_retail_price_override_operator_read on public.sealed_retail_price_override;
create policy sealed_retail_price_override_operator_read
  on public.sealed_retail_price_override
  for select
  to authenticated
  using ((select public.is_operator()));

revoke all on public.sealed_retail_price_override from anon, authenticated;
grant select on public.sealed_retail_price_override to authenticated;
grant all    on public.sealed_retail_price_override to service_role;

-- ---------------------------------------------------------------------------
-- 5. Classifier
-- ---------------------------------------------------------------------------
-- Input: a TIGHT-sealed product name (blank card_number AND blank rarity —
-- the caller checks that). Steps: lower-case + collapse whitespace; reject on
-- any disqualifying word ANYWHERE in the name (before trailing qualifiers are
-- stripped, so "[Set of 2]" / "(Sam's Club)" still disqualify); strip trailing
-- [..] / (..) variant qualifiers ("[Mega Lucario]", "(Exclusive)", "(LGS)");
-- then the remaining name must END in the product noun.
create or replace function public.sealed_msrp_product_type(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  with n0 as (
    select lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))) as n
  ),
  q as (
    select
      n,
      -- Multi-unit / partial / bundle-with-extras / retailer / vintage /
      -- non-standard-content markers.
      n ~ ('\y(cases?|displays?|half|enhanced|cartons?|master|lots?|set of|bundle of|art bundle'
           || '|costco|sam''?s club|target|walmart|gamestop|best buy|meijer|dollar general|mcdonald''?s|general mills'
           || '|bonus|plus|trick or trade|dev seed|1st edition|unlimited edition|revised|shadowless'
           || '|japanese|korean|chinese|deck|collections?|tins?|pins?|figure|binder|portfolio|sleeves'
           || '|coin|promo|kit|gift|mini|jumbo|oversized|playmat|stamped|prerelease|staff|empty|code'
           || '|\d+-card|celebrations booster pack|detective pikachu booster pack)\y'
           || '|\+|&\s*\d')
      -- A parenthetical store exclusive other than the plain Pokemon Center
      -- "(Exclusive)" ("(Dollar General Exclusive)").
      or n ~ '\([^)]*\S\s+exclusive\)' as bad
    from n0
  ),
  s as (
    select bad, regexp_replace(n, '(\s*(\[[^]]*\]|\([^)]*\)))+$', '') as s from q
  )
  select case
    when bad or s = '' then null
    when s ~ '(^|\s)pokemon center elite trainer box$'           then 'pokemon_center_etb'
    when s ~ '(^|\s)elite trainer box$'                          then 'elite_trainer_box'
    when s ~ '(^|\s)sleeved booster( pack)?$'                    then 'sleeved_booster_pack'
    when s ~ '(^|\s)booster pack$'                               then 'booster_pack'
    when s ~ '(^|\s)booster bundle$'                             then 'booster_bundle'
    when s ~ '(^|\s)booster box$'                                then 'booster_box'
    when s ~ '(^|\s)build (&|and) battle box$'                   then 'build_battle_box'
    when s ~ '(^|\s)build (&|and) battle stadium$'               then 'build_battle_stadium'
    when s ~ '(^|\s)(3|three)[- ]pack blisters?$'                then 'three_pack_blister'
    when s ~ '(^|\s)premium checklane blister$'                  then 'premium_checklane_blister'
    when s ~ '(^|\s)((single|1)[- ]pack blister|single blister( pack)?)$' then 'checklane_blister'
    else null
  end
  from s
$$;

comment on function public.sealed_msrp_product_type(text) is
  'Narrow MSRP product-type classifier for a tight-sealed product name (caller checks blank card_number + rarity). NULL for anything that is not one clean fixed-content SKU (cases/displays/sets-of-N, store exclusives, collections/tins/decks, vintage, promo packs ...). Keys sealed_retail_price_default.product_type. NOT sealed_product_category(). See 20261120000000.';

revoke execute on function public.sealed_msrp_product_type(text) from public, anon, authenticated;
grant execute on function public.sealed_msrp_product_type(text) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Refresh
-- ---------------------------------------------------------------------------
create or replace function public.refresh_sealed_retail_price_defaults()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_by_source jsonb;
  v_changed   integer;
begin
  perform set_config('cardgarage.retail_price_writer', 'refresh', true);

  with cand as (
    select p.id,
           p.retail_price_cents  as cur_cents,
           p.retail_price_source as cur_source,
           o.tcgplayer_product_id is not null as has_override,
           o.retail_price_cents  as ov_cents,
           case
             when coalesce(btrim(p.card_number), '') = ''
              and coalesce(btrim(p.rarity), '') = ''
             then public.sealed_msrp_product_type(p.name)
           end as ptype,
           p.set_release_date
      from public.pokemon_card_images p
      left join public.sealed_retail_price_override o
        on o.tcgplayer_product_id = p.tcgplayer_product_id
     -- manual rows are never touched (a NULL source with a value is treated as
     -- manual too — cannot exist under the CHECK, but cheap to be safe).
     where p.retail_price_source is distinct from 'manual'
       and not (p.retail_price_source is null and p.retail_price_cents is not null)
       -- only rows that could end up with a value or currently hold a derived one
       and (o.tcgplayer_product_id is not null
            or p.retail_price_source is not null
            or (coalesce(btrim(p.card_number), '') = '' and coalesce(btrim(p.rarity), '') = ''))
  ),
  resolved as (
    select c.id, c.cur_cents, c.cur_source,
           case
             when c.has_override                 then c.ov_cents
             when c.cur_source like 'feed:%'     then c.cur_cents
             else d.msrp_cents
           end as new_cents,
           case
             when c.has_override                 then 'override'
             when c.cur_source like 'feed:%'     then c.cur_source
             when d.msrp_cents is not null       then 'type_default'
           end as new_source
      from cand c
      left join lateral (
        select x.msrp_cents
          from public.sealed_retail_price_default x
         where c.ptype is not null
           and c.set_release_date is not null
           and x.product_type = c.ptype
           and x.effective_from <= c.set_release_date
         order by x.effective_from desc
         limit 1
      ) d on true
  ),
  upd as (
    update public.pokemon_card_images p
       set retail_price_cents  = r.new_cents,
           retail_price_source = r.new_source
      from resolved r
     where p.id = r.id
       and (r.cur_cents, r.cur_source) is distinct from (r.new_cents, r.new_source)
    returning 1
  )
  select count(*) into v_changed from upd;

  -- Clear the writer flag: set_config(..., true) lasts to end of TRANSACTION,
  -- so without this a hand edit later in the same transaction (e.g. a psql
  -- session that ran the refresh, then an UPDATE) would escape 'manual' tagging.
  perform set_config('cardgarage.retail_price_writer', '', true);

  select coalesce(jsonb_object_agg(src, n), '{}'::jsonb)
    into v_by_source
    from (select coalesce(retail_price_source, 'none') as src, count(*) as n
            from public.pokemon_card_images
           where retail_price_source is not null
           group by 1) t;

  return jsonb_build_object('changed', v_changed, 'by_source', v_by_source);
end;
$$;

comment on function public.refresh_sealed_retail_price_defaults() is
  'Re-derives retail_price_cents/retail_price_source for every non-manual row: override row > existing feed:* value > sealed_retail_price_default (tight-sealed + sealed_msrp_product_type + latest effective_from <= set_release_date) > NULL. Idempotent; writes only rows that change. Cron-only (refresh-sealed-retail-price-defaults, 01:55 + 07:55 UTC). See 20261120000000.';

revoke execute on function public.refresh_sealed_retail_price_defaults() from public, anon, authenticated;
grant execute on function public.refresh_sealed_retail_price_defaults() to service_role;

-- ---------------------------------------------------------------------------
-- 7. Schedule + populate on apply
-- ---------------------------------------------------------------------------
select cron.unschedule('refresh-sealed-retail-price-defaults')
where exists (select 1 from cron.job where jobname = 'refresh-sealed-retail-price-defaults');

select cron.schedule(
  'refresh-sealed-retail-price-defaults',
  '55 1,7 * * *',
  $$select public.refresh_sealed_retail_price_defaults()$$
);

select public.refresh_sealed_retail_price_defaults();
