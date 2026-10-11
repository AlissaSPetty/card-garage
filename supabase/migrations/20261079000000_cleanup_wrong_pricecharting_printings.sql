-- ---------------------------------------------------------------------------
-- 20261079000000_cleanup_wrong_pricecharting_printings.sql
--
-- Data-audit PR 8: (1) remove PriceCharting sold comps that belong to the
-- WRONG PRINTING of the right card, negative-caching the mappings that
-- produced them; (2) narrow market_deal_finder's PriceCharting low-side
-- exemption to comps resting on a live, unflagged mapping.
-- ---------------------------------------------------------------------------
-- Plan + operator decisions: docs/DATA_AUDIT_FIX_PLAN.md, "PR 8" and the
-- 2026-10-11 entries of the "Operator decisions log". Paired, in the same PR,
-- with the matcher's prefer-then-refuse selection and the collector-number
-- normalization (selectPriceChartingCandidates() / cardNumbersEquivalent() in
-- supabase/functions/_shared/listing/pokemon_price_charting.ts), which stop
-- NEW wrong-printing mappings — a cleanup without the matcher change would
-- just let the next search re-create them. Shape and order follow
-- 20261075000000 (data-audit PR 4).
--
-- WHY. The PriceCharting search query strips our print-run qualifiers and
-- omits the collector number (stripNameQualifiers + card name + set), so every
-- printing in a set — regular, Full Art / SIR, Trainer Gallery, Master Ball /
-- Poke Ball Pattern, Staff; a booster box and its case — got the SAME response,
-- and the matcher took the top hit for all of them. The mapping is resolve-once
-- and PriceCharting comps bypass the TCG-ratio write guard (CLAUDE.md,
-- PriceCharting row, point 1), so a wrong printing is stored, refreshed and
-- displayed forever. Measured on prod 2026-10-11 (read-only, before this
-- migration): admin_sold_comp_outliers held 1,557 rows, 1,323 of them
-- PriceCharting. An operator 'bad_data' review does not fix these: the next
-- PriceCharting refresh re-writes the same value from the same wrong mapping
-- (38 reviewed rows were re-written at an identical value) — the fix is the
-- MAPPING, which is what this migration nulls.
--
-- SELECTION — four rules, UNIONed per card, evaluated on every card that
-- has a source='pricecharting' comp (average_price_cents not null) OR a live
-- mapping (pricecharting_id not null), joined to its catalog row and its
-- mapping row. Precision is the investigation's hand-checked sample precision
-- on prod, measured on the comp-bearing rows (docs/DATA_AUDIT_FIX_PLAN.md,
-- PR 8). The live mappings with NO comp are included for the 20261075000000
-- reason (it negative-cached non-Pokémon mappings with no comp too): the rules
-- judge the MAPPING, not the value, and a wrong mapping with no comp today
-- writes one the next time PPT comes up empty and the PriceCharting leg runs.
-- For those cards step 1 is the only effect — there is nothing to delete.
--
--   A  NUMBER: card_number_mismatch is true AND the two collector numbers are
--      NOT equivalent after normalization (~98%). Normalization is the SQL
--      twin of cardNumbersEquivalent(): our primary part (before "/") and
--      PriceCharting's `#N` are equal, or both are
--      <letters><digits><letters> with equal digit runs after stripping
--      leading zeros, equal letter suffixes, and letter prefixes that are equal
--      or both blank/optional (xy, sm, swsh, sws, svp, bw, dp, hgss, np). The
--      gallery prefixes (tg, gg, rc, h, and bare sv — only ever the Shiny Vault
--      in this catalog) are identity, so "TG04" vs "#26" stays selected.
--      PriceCharting's number is the first `#` token that contains a digit; a
--      digit-less token ("#XY-P", their "promo, number not recorded") is no
--      number at all, and rule A needs BOTH numbers present. DELIBERATE
--      differences from the investigation's draft rule, both measured to
--      change zero selections on prod 2026-10-11: bare `sv` is NOT optional
--      (no sv/blank pair has equal digits), and the both-present requirement
--      is explicit (the draft got it from NULL propagation).
--
--   B  SEALED SCOPE (100% / 95% / 100% by leg): a SEALED product — blank
--      card_number AND blank rarity, the catalog discriminator
--      (20261003020000) — matched to a product of a different scope:
--        * ours is a lot (case / display(s) / "set of N" / "bundle of N") and
--          the product is not, or ours is not a case/display/set-of-N and the
--          product is (the measured rule; the matcher's sealedScope() is the
--          symmetric statement, which also counts "bundle of N" product-side);
--        * the product carries a collector number `#N` — it is a card;
--        * ours is a code card ("Code Card - …") and the product is not.
--
--   C2 VARIANT TAG (100% / 90% strict): a single whose PriceCharting product
--      carries a bracketed variant tag our card (name + set) does not —
--      [Reverse Holo, 1st Edition, Staff, Stamped, Jumbo, League,
--      Championship, Prize Pack, Cosmos Holo, Prerelease, Shadowless, Master
--      Ball, Poke Ball]. Same list as PRICECHARTING_VARIANT_TAGS.
--
--   C1n SPECIAL PRINTING (100%): a single that is a Staff / Master Ball
--      Pattern / Poke Ball Pattern print whose PriceCharting product lacks
--      that marker. Same list as PRICECHARTING_REQUIRED_MARKERS.
--
-- ORPHANS (a PriceCharting comp with NO mapping row — 224 on prod, every one
-- last written 2026-09-15; the daily PriceCharting enqueuer only reaches mapped
-- cards, so these are never refreshed). With no matched_name, rules A, B and
-- C2 cannot be evaluated and select none of them. C1n is evaluated: its
-- product-side test is "lacks the marker", and an orphan has no evidence of the
-- marker. That is a deliberate choice, not an accident of NULL handling: the
-- query that produced every orphan stripped the marker (so the search could not
-- have asked for that printing), C1n measured 100% wrong on mapped rows built
-- by the same query, and 41 of the 44 orphans it selects sit at 0.004x-0.54x
-- TCG — the regular print's price, not the special print's. The other 180
-- orphans are left exactly as they are (no evidence either way); they are a
-- follow-up, not this PR. A selected orphan gets a NEW negative-cache row
-- (row + NULL id) so it is not re-searched into the same comp — the
-- 20261075000000 treatment.
--
-- Deliberately NOT touched: other sources' comps/snapshots on the same cards;
-- the low side as a class (82–93% precision — rejected); a variant-word rule
-- over our names (48% — rejected); the TCG-ratio WRITE guard (stays off the
-- PriceCharting path).
--
-- WHAT IT DOES, in this order, for every selected card (20261075000000 order):
--   1. NEGATIVE-CACHE the mapping: pricecharting_id = NULL, resolved_at =
--      now(); matched_name / console_name / search_query / the flags are KEPT
--      as the audit trail of what was rejected. A selected orphan gets a fresh
--      NULL row. The mapping table is per card, so another card mapped to the
--      same PriceCharting product keeps its mapping unless selected itself.
--   2. DELETE its source='pricecharting' rows from market_sold_comp_snapshots
--      (all finishes — the mapping is per card), so card_price_history stops
--      forward-filling them. Before the comps: that FK is ON DELETE SET NULL.
--   3. DELETE its source='pricecharting' rows from market_sold_comps.
-- The card then falls through observed -> PPT -> Browse on its next refresh.
--
-- market_sold_comps is single-writer (queue worker, invariant #1); this is the
-- sanctioned migration-borne one-off correction (precedents 20260702150000,
-- 20260720000000, 20261017000000, 20261019000000, 20261025000000,
-- 20261075000000). It writes NO value — it only removes values and records
-- "no match".
--
-- MEASURED on prod 2026-10-11 (read-only, this exact selection run as a SELECT):
--   2,588 cards selected: 2,361 with a PriceCharting comp (2,317 mapped + 44
--   orphans) and 227 live mappings with no comp.
--     A 1,452 · B 428 · C2 584 · C1n 269 (cards; the rules overlap)
--   negative-cached 2,588 mapping rows (2,544 updated, 44 orphan rows created);
--   deleted 2,361 comps and 6,154 snapshot rows (232 of the snapshots belong
--   to comp-less cards whose PriceCharting comp was since overwritten by
--   another source — same wrong mapping, so the same treatment).
--   PriceCharting comps 10,383 -> 8,022; PriceCharting comps < 0.25x their
--   TCG baseline 1,090 -> 347 (< 0.5x: 1,882 -> 811).
--   admin_sold_comp_outliers 1,557 -> 634: PriceCharting 1,325 -> 402
--   (low side 1,042 -> 307, high side 283 -> 95); every other source unchanged
--   (PPT 173, browse_estimate 56, observed 3).
--   market_deal_finder (with PART 2) 1,234 -> 1,118 rows; all 116 removed
--   rows were PriceCharting-backed (630 -> 514; 102 lost their comp to the
--   cleanup, 14 more fail the narrowed deal-gate). By kind: the 33 deals on a
--   PriceCharting outlier comp -> 1, the 597 other PriceCharting deals -> 513.
--   No deal is added.
--
-- Properties: self-selecting (no hardcoded ids — the PR description carries
-- the authoring-time list), idempotent and no-op-safe (a re-run finds no
-- PriceCharting comp left on the selected cards and no live mapping on them,
-- so it selects only what newly matches). Known window: a worker run that read a mapping
-- before this commits could still write one comp after it; the post-apply
-- check in the plan catches that.
--
-- ---------------------------------------------------------------------------
-- PART 2 — market_deal_finder: the PriceCharting LOW-side exemption narrows.
-- ---------------------------------------------------------------------------
-- 20261061000000 exempted every PriceCharting comp from sold_comp_ratio_ok's
-- 0.25x floor (vintage raw legitimately sits below TCGplayer). On 2026-10-11,
-- 33 live /deals rows rested on a PriceCharting outlier comp, and the
-- low-side ones are the wrong-printing signature: the comp is the CHEAP
-- printing's price, so the only listings that clear the comp leg are priced
-- like the cheap printing (usually that printing, linked by the BIN search),
-- while the TCG leg — measured against the expensive printing — is cleared
-- trivially. The exemption was protecting exactly the mis-mapping this PR
-- removes. It now applies ONLY when the comp rests on a live, unflagged
-- mapping: a mapping row with a non-null pricecharting_id and neither
-- card_number_mismatch nor console_name_mismatch true
-- (pricecharting_mapping_trusted(), below). Any other PriceCharting comp gets
-- the full [0.25, 4.0] sold_comp_ratio_ok band like every other source. The
-- 4x HIGH-side cap is unchanged. Measured alone (without PART 1) it removes
-- 37 of 630 PriceCharting deals: 31 of the 33 on an outlier comp and 6 others.
-- The body is otherwise 20261073000000 verbatim: same columns in the same
-- order (create or replace view can only append), same joins, same every
-- other predicate.
--
-- WHY A FUNCTION, not an inline EXISTS: market_deal_finder is a
-- security_invoker view read by anon, and pokemon_card_pricecharting_id is
-- operator-only under RLS (20261048000000, invariant #8). Inline, the EXISTS
-- would see zero rows for anon and every non-operator — so the exemption
-- would silently vanish for the public and survive only for operators, and
-- /deals would differ by role. pricecharting_mapping_trusted() is SECURITY
-- DEFINER so it reads the mapping regardless of caller, and returns ONE
-- boolean per card — no mapping column is exposed. It is a deliberate
-- invariant-#9 client-surface exception (it must be executable by anon, like
-- market_sold_finish_servable inside card_price_history): EXECUTE is revoked
-- from public and granted explicitly to anon, authenticated and service_role.
--
-- Note the flags are stored, resolve-once values: until
-- recompute-pricecharting-flags.ts --apply is run after this lands, some
-- mappings still carry a card_number_mismatch that the new normalization
-- clears (format-only differences such as "039a" vs "#39a"); their low-side
-- deals stay hidden until then. That is the safe direction.
-- ---------------------------------------------------------------------------

-- ---- PART 1: cleanup -------------------------------------------------------

do $$
declare
  v_ids   uuid[];
  v_a     int;
  v_b     int;
  v_c2    int;
  v_c1n   int;
  v_orph  int;
  v_maps  int;
  v_snaps int;
  v_comps int;
begin
  with base as (
    -- Every card with a PriceCharting comp, plus every LIVE mapping with no
    -- comp (a wrong mapping with no comp yet still writes one the next time
    -- the PriceCharting leg is reached — negative-cache it now).
    select msc.pokemon_card_image_id as card_id
      from public.market_sold_comps msc
     where msc.source = 'pricecharting'
       and msc.average_price_cents is not null
    union
    select m.pokemon_card_image_id
      from public.pokemon_card_pricecharting_id m
     where m.pricecharting_id is not null
  ),
  pc as (
    select b.card_id                                    as card_id,
           pci.name                                     as name,
           pci.card_set                                 as card_set,
           pci.card_number                              as card_number,
           pci.rarity                                   as rarity,
           (coalesce(btrim(pci.card_number), '') = '')  as blank_number,
           (m.pokemon_card_image_id is not null)        as has_map,
           m.matched_name                               as matched_name,
           coalesce(m.card_number_mismatch, false)      as cnm
      from base b
      join public.pokemon_card_images pci on pci.id = b.card_id
      left join public.pokemon_card_pricecharting_id m
        on m.pokemon_card_image_id = b.card_id
  ),
  nums as (
    -- Collector-number parts for rule A (SQL twin of cardNumbersEquivalent()).
    select pc.*,
           o.raw as our_raw, p.raw as pc_raw,
           o.parts as our_parts, p.parts as pc_parts
      from pc
      cross join lateral (
        select x.raw, regexp_match(x.raw, '^([a-z]*)([0-9]+)([a-z]*)$') as parts
          from (select lower(btrim(split_part(btrim(pc.card_number), '/', 1))) as raw) x
      ) o
      cross join lateral (
        select x.raw, regexp_match(x.raw, '^([a-z]*)([0-9]+)([a-z]*)$') as parts
          from (select lower(substring(pc.matched_name from '#([A-Za-z]*[0-9][A-Za-z0-9]*)')) as raw) x
      ) p
  ),
  ruled as (
    select n.card_id, n.has_map,
      -- A: stored mismatch flag, BOTH numbers present, and not equivalent
      -- after normalization.
      (n.cnm and n.our_raw <> '' and n.pc_raw is not null and not coalesce(
         n.our_raw = n.pc_raw
         or (n.our_parts is not null and n.pc_parts is not null
             and regexp_replace(n.our_parts[2], '^0+(?=[0-9])', '')
               = regexp_replace(n.pc_parts[2], '^0+(?=[0-9])', '')
             and n.our_parts[3] = n.pc_parts[3]
             and (n.our_parts[1] = n.pc_parts[1]
                  or (n.our_parts[1] in ('', 'xy', 'sm', 'swsh', 'sws', 'svp', 'bw', 'dp', 'hgss', 'np')
                      and n.pc_parts[1] in ('', 'xy', 'sm', 'swsh', 'sws', 'svp', 'bw', 'dp', 'hgss', 'np')))),
         false)) as r_a,
      -- B: sealed (blank number AND blank rarity) matched to a different scope.
      coalesce(n.blank_number and coalesce(btrim(n.rarity), '') = '' and (
           ((n.name ~* '\m(case|display|displays)\M' or n.name ~* 'set of \d+' or n.name ~* '\mbundle of \d+')
             and not (n.matched_name ~* '\m(case|display|displays)\M' or n.matched_name ~* 'set of \d+' or n.matched_name ~* '\mbundle of \d+'))
        or (not (n.name ~* '\m(case|display|displays)\M' or n.name ~* 'set of \d+')
             and (n.matched_name ~* '\m(case|display|displays)\M' or n.matched_name ~* 'set of \d+'))
        or n.matched_name ~ '#[A-Za-z]*\d'
        or (n.name ~* '^code card' and n.matched_name !~* 'code card')), false) as r_b,
      -- C2: the product carries a bracketed variant tag our card lacks.
      (not n.blank_number and exists (
         select 1
           from (values ('reverse holo', 'reverse'),
                        ('1st edition',  '1st edition|first edition'),
                        ('staff',        'staff'),
                        ('stamped',      'stamp'),
                        ('jumbo',        'jumbo'),
                        ('league',       'league'),
                        ('championship', 'championship|worlds|world'),
                        ('prize pack',   'prize pack'),
                        ('cosmos holo',  'cosmos'),
                        ('prerelease',   'prerelease'),
                        ('shadowless',   'shadowless'),
                        ('master ball',  'master ball'),
                        ('poke ball',    'poke ball|pokeball')) as mk(tag, ours)
          where lower(coalesce(n.matched_name, '')) like '%[%' || mk.tag || '%'
            and lower(n.name || ' ' || coalesce(n.card_set, '')) !~ mk.ours)) as r_c2,
      -- C1n: our card is a special printing; the product (or, for an orphan,
      -- the unknown product — see the header) lacks the marker.
      (not n.blank_number and (
           (n.name ~* 'staff' and coalesce(n.matched_name, '') !~* 'staff')
        or (n.name ~* 'master ball pattern' and coalesce(n.matched_name, '') !~* 'master ball')
        or (n.name ~* 'poke ?ball pattern' and coalesce(n.matched_name, '') !~* 'poke ?ball'))) as r_c1n
      from nums n
  ),
  sel as (
    select card_id,
           bool_or(r_a) as r_a, bool_or(r_b) as r_b, bool_or(r_c2) as r_c2,
           bool_or(r_c1n) as r_c1n, bool_and(not has_map) as orphan
      from ruled
     where r_a or r_b or r_c2 or r_c1n
     group by card_id
  )
  select coalesce(array_agg(card_id), '{}'),
         count(*) filter (where r_a), count(*) filter (where r_b),
         count(*) filter (where r_c2), count(*) filter (where r_c1n),
         count(*) filter (where orphan)
    into v_ids, v_a, v_b, v_c2, v_c1n, v_orph
    from sel;

  -- 1. Negative-cache first (row kept / created, id NULL, audit columns kept).
  insert into public.pokemon_card_pricecharting_id as m
         (pokemon_card_image_id, pricecharting_id, resolved_at)
  select id, null, now() from unnest(v_ids) as t(id)
  on conflict (pokemon_card_image_id) do update
     set pricecharting_id = null,
         resolved_at      = now();
  get diagnostics v_maps = row_count;

  -- 2. Snapshots (FK to the comp is ON DELETE SET NULL, so delete explicitly).
  delete from public.market_sold_comp_snapshots s
   where s.pokemon_card_image_id = any (v_ids)
     and s.source = 'pricecharting';
  get diagnostics v_snaps = row_count;

  -- 3. The comps themselves.
  delete from public.market_sold_comps c
   where c.pokemon_card_image_id = any (v_ids)
     and c.source = 'pricecharting';
  get diagnostics v_comps = row_count;

  raise notice 'cleanup_wrong_pricecharting_printings: % cards (A %, B %, C2 %, C1n %; % orphans); negative-cached % mappings; deleted % comps, % snapshots',
    coalesce(array_length(v_ids, 1), 0), v_a, v_b, v_c2, v_c1n, v_orph, v_maps, v_comps, v_snaps;
end $$;

-- ---- PART 2: deal-gate tightening -------------------------------------------

create or replace function public.pricecharting_mapping_trusted(p_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.pokemon_card_pricecharting_id m
     where m.pokemon_card_image_id = p_card_id
       and m.pricecharting_id is not null
       and m.card_number_mismatch is not true
       and m.console_name_mismatch is not true
  );
$$;

comment on function public.pricecharting_mapping_trusted(uuid) is
  'True when the card has a live PriceCharting mapping (non-null pricecharting_id) with neither card_number_mismatch nor console_name_mismatch set. Gates market_deal_finder''s PriceCharting low-side exemption (20261079000000). SECURITY DEFINER because the mapping table is operator-only under RLS and the view is security_invoker + anon-readable; returns one boolean, exposes no mapping column. Deliberate invariant-#9 client-surface exception.';

revoke execute on function public.pricecharting_mapping_trusted(uuid) from public;
grant execute on function public.pricecharting_mapping_trusted(uuid) to anon, authenticated, service_role;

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
  h.anchor_cents - b.bin_cents   as headline_savings_cents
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
  );

comment on view public.market_deal_finder is
  'Active BIN listings priced at least 20% under BOTH a REAL sold comp (never a browse_estimate asking value) AND the per-finish TCGplayer market price when one exists (20261073000000; comp-only when TCGplayer has no price for the finish). Quality gating lives here, not in the client: BIN freshness, comp freshness, sample_size is distinct from 0, the low-value floor, the [0.25, 0.80] BIN/comp band, the BIN <= 0.80 x TCG leg, listing-condition exclusions (graded/for-parts on anything; any non-new stated condition on sealed), and the per-finish TCGplayer ratio guard. PriceCharting is exempt from the ratio guard''s 0.25x LOW side only when its comp rests on a live, unflagged mapping (pricecharting_mapping_trusted(), 20261079000000); its 4x HIGH side IS enforced (20261061000000). discount_pct/savings_cents are measured against the comp; tcg_market_cents is the per-finish TCGplayer baseline, NULL when there is none; headline_discount_pct/headline_savings_cents (last two columns) are measured against the LOWER of comp and tcg_market_cents (comp on a tie or when there is no TCGplayer price) — the numbers the deal card displays and every client filter/sort reads. bin_condition (20261063000000) is the eBay-reported condition of the linked listing (nullable). Anon-readable by design — every row is an eBay affiliate surface.';

-- Re-asserted (create or replace preserves them; 20260920000000).
grant select on public.market_deal_finder to anon, authenticated;
