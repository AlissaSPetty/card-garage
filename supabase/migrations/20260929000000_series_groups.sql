-- ---------------------------------------------------------------------------
-- Series groups: main-series vs. secondary (promos & specials)
-- ---------------------------------------------------------------------------
-- (2026-07-29, operator request) The Series dropdown listed all 137 raw
-- `pokemon_card_images.series` values in one date-sorted list, mixing three
-- different kinds of thing:
--
--   * era codes            — ME, SV, SWSH (groups whose tcgcsv name carries a
--                            "ME05: " style prefix collapse to the code)
--   * one entry per SET    — FOSSIL, EX EMERALD, NEO GENESIS, XY - FLASHFIRE
--                            (pre-SWSH groups have no ":" prefix, so
--                            tcgcsvSeriesPrefixFromGroupName() keeps the whole
--                            name)
--   * rolling collections  — BURGER KING PROMOS, ALTERNATE ART PROMOS,
--                            NINTENDO PROMOS, JUMBO CARDS
--
-- so "find the set I'm holding" meant scrolling past promo collections that
-- receive cards with every release and therefore sort to the top.
--
-- This table maps each raw series value to a display GROUP and a TIER, which
-- splits the one dropdown into two ("Main series" / "Promos & specials") and
-- collapses per-set legacy series into their era (all sixteen EX* series →
-- one "EX" entry, whose Set dropdown lists the sixteen sets).
--
-- WHY A TABLE AND NOT A PATTERN. Three candidate discriminators were measured
-- against live data on 2026-07-29 and all three fail alone:
--
--   * tcgcsv's own `isSupplemental` group flag: only 14 of 217 Pokémon groups
--     carry it. It catches Burger King / Alternate Art / Blister Exclusives
--     and MISSES Nintendo Promos, POP Series, Jumbo Cards, World Championship
--     Decks and McDonald's Promos 2024. (The ingest doesn't store it; there is
--     no reason to start.)
--   * the set-code prefix regex in newest_release_card_sets() (20260817000000):
--     correct for modern expansions, but no pre-SWSH mainline group carries a
--     code, so Base / Neo / EX / Diamond & Pearl would all read as secondary.
--   * TCGdex series membership (already fetched for pokemon_series_display):
--     the best of the three and the seed's main source, but exact name-match
--     covers only 51 of 137; the rest need prefix rules plus ~15 judgment calls.
--
-- Name patterns have already failed twice on this catalog (20260817000000's
-- promo squatting; sealed_product_category()'s re-verify-the-patterns caveat),
-- and a dropdown split is exactly where a silent misfile hides. So: a seeded
-- table, reviewed once, with an explicit fallback — an UNMAPPED series resolves
-- to a secondary group of its own name rather than disappearing or being
-- guessed at. `admin_unclassified_series` lists anything unmapped.
--
-- Seeded from TCGdex series membership + era-prefix rules, then hand-corrected
-- (Base Set (Shadowless) → Base, Expedition → E-Card, Pokemon Go → Sword &
-- Shield, both McDonald's series → one group, trainer kits → their own
-- secondary group). Era promo series (SM PROMOS, XY PROMOS, HGSS PROMOS,
-- BLACK AND WHITE PROMOS, DIAMOND AND PEARL PROMOS) stay INSIDE their era —
-- that is what the frontend's SUN_AND_MOON_SERIES_VALUES / XY_SERIES_VALUES /
-- PROMO_PARENT_SERIES constants did, and this table replaces all three.
-- ---------------------------------------------------------------------------

create table if not exists public.pokemon_series_group (
  series             text primary key,   -- raw pokemon_card_images.series value
  group_key          text not null,      -- stable slug, used as the UI filter value
  group_display_name text not null,
  tier               text not null check (tier in ('main', 'secondary')),
  created_at         timestamptz not null default now()
);

create index if not exists idx_pokemon_series_group_key
  on public.pokemon_series_group (group_key);

alter table public.pokemon_series_group enable row level security;

-- Product data — anon-readable like pokemon_series_summary (20260810000000).
create policy "anyone can read pokemon series groups"
  on public.pokemon_series_group
  for select
  to anon, authenticated
  using (true);

grant select on public.pokemon_series_group to anon, authenticated;

comment on table public.pokemon_series_group is
  'Raw series value -> display group + tier (main | secondary). Backs the dashboard''s two Series dropdowns. Hand-curated: an unmapped series falls back to a secondary group of its own name (see list_pokemon_series_groups()); admin_unclassified_series lists them.';

-- ── Seed (137 series live on 2026-07-29) ───────────────────────────────────
insert into public.pokemon_series_group (series, group_key, group_display_name, tier) values
  ('BASE SET', 'base', 'Base', 'main'),
  ('BASE SET (SHADOWLESS)', 'base', 'Base', 'main'),
  ('FOSSIL', 'base', 'Base', 'main'),
  ('JUNGLE', 'base', 'Base', 'main'),
  ('TEAM ROCKET', 'base', 'Base', 'main'),
  ('BLACK AND WHITE', 'bw', 'Black & White', 'main'),
  ('BLACK AND WHITE PROMOS', 'bw', 'Black & White', 'main'),
  ('BOUNDARIES CROSSED', 'bw', 'Black & White', 'main'),
  ('DARK EXPLORERS', 'bw', 'Black & White', 'main'),
  ('DRAGON VAULT', 'bw', 'Black & White', 'main'),
  ('DRAGONS EXALTED', 'bw', 'Black & White', 'main'),
  ('EMERGING POWERS', 'bw', 'Black & White', 'main'),
  ('LEGENDARY TREASURES', 'bw', 'Black & White', 'main'),
  ('NEXT DESTINIES', 'bw', 'Black & White', 'main'),
  ('NOBLE VICTORIES', 'bw', 'Black & White', 'main'),
  ('PLASMA BLAST', 'bw', 'Black & White', 'main'),
  ('PLASMA FREEZE', 'bw', 'Black & White', 'main'),
  ('PLASMA STORM', 'bw', 'Black & White', 'main'),
  ('CALL OF LEGENDS', 'col', 'Call of Legends', 'main'),
  ('DIAMOND AND PEARL', 'dp', 'Diamond & Pearl', 'main'),
  ('DIAMOND AND PEARL PROMOS', 'dp', 'Diamond & Pearl', 'main'),
  ('GREAT ENCOUNTERS', 'dp', 'Diamond & Pearl', 'main'),
  ('LEGENDS AWAKENED', 'dp', 'Diamond & Pearl', 'main'),
  ('MAJESTIC DAWN', 'dp', 'Diamond & Pearl', 'main'),
  ('MYSTERIOUS TREASURES', 'dp', 'Diamond & Pearl', 'main'),
  ('SECRET WONDERS', 'dp', 'Diamond & Pearl', 'main'),
  ('STORMFRONT', 'dp', 'Diamond & Pearl', 'main'),
  ('AQUAPOLIS', 'ecard', 'E-Card', 'main'),
  ('EXPEDITION', 'ecard', 'E-Card', 'main'),
  ('SKYRIDGE', 'ecard', 'E-Card', 'main'),
  ('EX BATTLE STADIUM', 'ex', 'EX', 'main'),
  ('EX CRYSTAL GUARDIANS', 'ex', 'EX', 'main'),
  ('EX DELTA SPECIES', 'ex', 'EX', 'main'),
  ('EX DEOXYS', 'ex', 'EX', 'main'),
  ('EX DRAGON', 'ex', 'EX', 'main'),
  ('EX DRAGON FRONTIERS', 'ex', 'EX', 'main'),
  ('EX EMERALD', 'ex', 'EX', 'main'),
  ('EX FIRERED & LEAFGREEN', 'ex', 'EX', 'main'),
  ('EX HIDDEN LEGENDS', 'ex', 'EX', 'main'),
  ('EX HOLON PHANTOMS', 'ex', 'EX', 'main'),
  ('EX LEGEND MAKER', 'ex', 'EX', 'main'),
  ('EX POWER KEEPERS', 'ex', 'EX', 'main'),
  ('EX RUBY AND SAPPHIRE', 'ex', 'EX', 'main'),
  ('EX SANDSTORM', 'ex', 'EX', 'main'),
  ('EX TEAM MAGMA VS TEAM AQUA', 'ex', 'EX', 'main'),
  ('EX TEAM ROCKET RETURNS', 'ex', 'EX', 'main'),
  ('EX UNSEEN FORCES', 'ex', 'EX', 'main'),
  ('GYM CHALLENGE', 'gym', 'Gym', 'main'),
  ('GYM HEROES', 'gym', 'Gym', 'main'),
  ('HEARTGOLD SOULSILVER', 'hgss', 'HeartGold & SoulSilver', 'main'),
  ('HGSS PROMOS', 'hgss', 'HeartGold & SoulSilver', 'main'),
  ('TRIUMPHANT', 'hgss', 'HeartGold & SoulSilver', 'main'),
  ('UNDAUNTED', 'hgss', 'HeartGold & SoulSilver', 'main'),
  ('UNLEASHED', 'hgss', 'HeartGold & SoulSilver', 'main'),
  ('LEGENDARY COLLECTION', 'lc', 'Legendary Collection', 'main'),
  ('ME', 'me', 'Mega Evolution', 'main'),
  ('MEE', 'me', 'Mega Evolution', 'main'),
  ('NEO DESTINY', 'neo', 'Neo', 'main'),
  ('NEO DISCOVERY', 'neo', 'Neo', 'main'),
  ('NEO GENESIS', 'neo', 'Neo', 'main'),
  ('NEO REVELATION', 'neo', 'Neo', 'main'),
  ('SOUTHERN ISLANDS', 'neo', 'Neo', 'main'),
  ('ARCEUS', 'pl', 'Platinum', 'main'),
  ('PLATINUM', 'pl', 'Platinum', 'main'),
  ('RISING RIVALS', 'pl', 'Platinum', 'main'),
  ('SUPREME VICTORS', 'pl', 'Platinum', 'main'),
  ('SV', 'sv', 'Scarlet & Violet', 'main'),
  ('SVE', 'sv', 'Scarlet & Violet', 'main'),
  ('DETECTIVE PIKACHU', 'sm', 'Sun & Moon', 'main'),
  ('DRAGON MAJESTY', 'sm', 'Sun & Moon', 'main'),
  ('HIDDEN FATES', 'sm', 'Sun & Moon', 'main'),
  ('SHINING LEGENDS', 'sm', 'Sun & Moon', 'main'),
  ('SM - BURNING SHADOWS', 'sm', 'Sun & Moon', 'main'),
  ('SM - CELESTIAL STORM', 'sm', 'Sun & Moon', 'main'),
  ('SM - COSMIC ECLIPSE', 'sm', 'Sun & Moon', 'main'),
  ('SM - CRIMSON INVASION', 'sm', 'Sun & Moon', 'main'),
  ('SM - FORBIDDEN LIGHT', 'sm', 'Sun & Moon', 'main'),
  ('SM - GUARDIANS RISING', 'sm', 'Sun & Moon', 'main'),
  ('SM - LOST THUNDER', 'sm', 'Sun & Moon', 'main'),
  ('SM - TEAM UP', 'sm', 'Sun & Moon', 'main'),
  ('SM - ULTRA PRISM', 'sm', 'Sun & Moon', 'main'),
  ('SM - UNBROKEN BONDS', 'sm', 'Sun & Moon', 'main'),
  ('SM - UNIFIED MINDS', 'sm', 'Sun & Moon', 'main'),
  ('SM BASE SET', 'sm', 'Sun & Moon', 'main'),
  ('SM PROMOS', 'sm', 'Sun & Moon', 'main'),
  ('CELEBRATIONS', 'swsh', 'Sword & Shield', 'main'),
  ('CHAMPION''S PATH', 'swsh', 'Sword & Shield', 'main'),
  ('POKEMON GO', 'swsh', 'Sword & Shield', 'main'),
  ('SHINING FATES', 'swsh', 'Sword & Shield', 'main'),
  ('SWSH', 'swsh', 'Sword & Shield', 'main'),
  ('DOUBLE CRISIS', 'xy', 'XY', 'main'),
  ('GENERATIONS', 'xy', 'XY', 'main'),
  ('KALOS STARTER SET', 'xy', 'XY', 'main'),
  ('XY - ANCIENT ORIGINS', 'xy', 'XY', 'main'),
  ('XY - BREAKPOINT', 'xy', 'XY', 'main'),
  ('XY - BREAKTHROUGH', 'xy', 'XY', 'main'),
  ('XY - EVOLUTIONS', 'xy', 'XY', 'main'),
  ('XY - FATES COLLIDE', 'xy', 'XY', 'main'),
  ('XY - FLASHFIRE', 'xy', 'XY', 'main'),
  ('XY - FURIOUS FISTS', 'xy', 'XY', 'main'),
  ('XY - PHANTOM FORCES', 'xy', 'XY', 'main'),
  ('XY - PRIMAL CLASH', 'xy', 'XY', 'main'),
  ('XY - ROARING SKIES', 'xy', 'XY', 'main'),
  ('XY - STEAM SIEGE', 'xy', 'XY', 'main'),
  ('XY BASE SET', 'xy', 'XY', 'main'),
  ('XY PROMOS', 'xy', 'XY', 'main'),
  ('ALTERNATE ART PROMOS', 'alternate-art-promos', 'Alternate Art Promos', 'secondary'),
  ('BATTLE ACADEMY', 'battle-academy', 'Battle Academy', 'secondary'),
  ('BEST OF PROMOS', 'best-of-promos', 'Best of Promos', 'secondary'),
  ('BLISTER EXCLUSIVES', 'blister-exclusives', 'Blister Exclusives', 'secondary'),
  ('BURGER KING PROMOS', 'burger-king-promos', 'Burger King Promos', 'secondary'),
  ('COUNTDOWN CALENDAR PROMOS', 'countdown-calendar-promos', 'Countdown Calendar Promos', 'secondary'),
  ('DECK EXCLUSIVES', 'deck-exclusives', 'Deck Exclusives', 'secondary'),
  ('E-READER SAMPLE CARDS', 'e-reader-sample-cards', 'E-Reader Sample Cards', 'secondary'),
  ('FIRST PARTNER PACK', 'first-partner-pack', 'First Partner Pack', 'secondary'),
  ('JUMBO CARDS', 'jumbo-cards', 'Jumbo Cards', 'secondary'),
  ('KIDS WB PROMOS', 'kids-wb-promos', 'Kids WB Promos', 'secondary'),
  ('LEAGUE & CHAMPIONSHIP CARDS', 'league-championship-cards', 'League & Championship Cards', 'secondary'),
  ('MCDONALD''S 25TH ANNIVERSARY PROMOS', 'mc', 'McDonald''s Collections', 'secondary'),
  ('MCDONALD''S PROMOS', 'mc', 'McDonald''s Collections', 'secondary'),
  ('MISCELLANEOUS CARDS & PRODUCTS', 'miscellaneous-cards-products', 'Miscellaneous Cards & Products', 'secondary'),
  ('NINTENDO PROMOS', 'nintendo-promos', 'Nintendo Promos', 'secondary'),
  ('POP SERIES', 'pop-series', 'POP Series', 'secondary'),
  ('PIKACHU WORLD COLLECTION PROMOS', 'pikachu-world-collection-promos', 'Pikachu World Collection Promos', 'secondary'),
  ('PRIZE PACK SERIES CARDS', 'prize-pack-series-cards', 'Prize Pack Series Cards', 'secondary'),
  ('PROFESSOR PROGRAM PROMOS', 'professor-program-promos', 'Professor Program Promos', 'secondary'),
  ('RUMBLE', 'rumble', 'Rumble', 'secondary'),
  ('TRADING CARD GAME CLASSIC', 'trading-card-game-classic', 'Trading Card Game Classic', 'secondary'),
  ('BW TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('DP TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('EX TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('HGSS TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('SM TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('XY TRAINER KIT', 'tk', 'Trainer Kits', 'secondary'),
  ('TRICK OR TRADE BOOSTER BUNDLE', 'trick-or-trade-booster-bundle', 'Trick or Trade Booster Bundle', 'secondary'),
  ('WORLD CHAMPIONSHIP DECKS', 'world-championship-decks', 'World Championship Decks', 'secondary'),
  ('WOTC PROMO', 'wotc-promo', 'WotC Promos', 'secondary')
on conflict (series) do nothing;

-- ── Series-group list (backs both Series dropdowns) ────────────────────────
-- One row per GROUP, with the raw series values it covers — the frontend
-- filters the grid with `series in (series_values)`, the same shape the
-- hardcoded Sun & Moon / XY groupings used, so the existing
-- (series, price) / (series, card_set) indexes still serve it.
--
-- Ordering mirrors what the two dropdowns want and is deliberately different
-- per tier: main groups newest-era-first (that is how a seller thinks about
-- eras, and it keeps the default on the newest set), secondary groups
-- alphabetical (a grab bag of rolling collections whose max release date is
-- always "today" and therefore sorts meaninglessly).

create or replace function public.list_pokemon_series_groups()
returns table (
  group_key     text,
  display_name  text,
  tier          text,
  sort_newest   date,
  series_values text[]
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(g.group_key, s.series) as group_key,
    coalesce(
      g.group_display_name,
      d.csv_series_name,
      d.display_name,
      initcap(s.series)
    ) as display_name,
    coalesce(g.tier, 'secondary') as tier,
    max(s.sort_newest) as sort_newest,
    array_agg(s.series order by s.series) as series_values
  from public.pokemon_series_summary s
  left join public.pokemon_series_group g on g.series = s.series
  left join public.pokemon_series_display d on d.series_prefix = s.series
  group by 1, 2, 3
  order by
    case when coalesce(g.tier, 'secondary') = 'main' then 0 else 1 end,
    case when coalesce(g.tier, 'secondary') = 'main' then max(s.sort_newest) end
      desc nulls last,
    2;
$$;

comment on function public.list_pokemon_series_groups() is
  'Series dropdown source: one row per display group (main | secondary) with the raw series values it covers. Unmapped series fall back to a secondary group of their own name. Main groups newest-first, secondary alphabetical.';

grant execute on function public.list_pokemon_series_groups() to anon, authenticated;

-- ── Sets within a group ────────────────────────────────────────────────────
-- Replaces the frontend's three-branch set loading (whole-catalog RPC /
-- list_distinct_pokemon_card_sets_for_series + a PARENT_PROMO_SERIES append /
-- a direct pokemon_card_images query for the virtual SM & XY groups) with one
-- call. list_distinct_pokemon_card_sets_for_series() stays — public-pages and
-- any older deployed frontend still call it.

create or replace function public.list_distinct_pokemon_card_sets_for_series_group(
  p_group_key text
)
returns table (card_set text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select c.card_set, max(c.sort_newest) as sort_newest
  from public.pokemon_card_set_summary c
  left join public.pokemon_series_group g on g.series = c.series
  where btrim(coalesce(p_group_key, '')) <> ''
    and coalesce(g.group_key, c.series) = btrim(p_group_key)
  group by c.card_set
  order by 2 desc nulls last, c.card_set;
$$;

comment on function public.list_distinct_pokemon_card_sets_for_series_group(text) is
  'Distinct card_set within a series GROUP (pokemon_series_group), read from pokemon_card_set_summary; newest first. Group-aware twin of list_distinct_pokemon_card_sets_for_series().';

grant execute on function public.list_distinct_pokemon_card_sets_for_series_group(text) to anon, authenticated;

-- ── Cold-load default, group-aware ─────────────────────────────────────────
-- Twin of newest_default_grid_filters() (20260827000000) returning a group_key
-- instead of a raw series. A NEW function rather than a redefinition on
-- purpose: migrations are pushed by hand and the frontend deploys on merge, so
-- the two cross over. The old function keeps answering the currently-deployed
-- frontend until it is replaced; it can be dropped once this ships.
--
-- Semantics otherwise unchanged: newest MAIN-tier group (secondary groups are
-- never a sensible landing view — their max release date is perpetually today,
-- which is exactly the bug 20260817000000 fixed for the sold queue), then
-- pickNewestReleasedName() within it — newest set released on or before today,
-- falling back to the first dropdown option.

create or replace function public.newest_default_grid_group_filters()
returns table (series_group text, card_set text)
language sql
stable
security invoker
set search_path = public
as $$
  with groups as (
    select
      coalesce(g.group_key, s.series) as group_key,
      coalesce(g.tier, 'secondary') as tier,
      max(s.sort_newest) as sort_newest
    from public.pokemon_series_summary s
    left join public.pokemon_series_group g on g.series = s.series
    group by 1, 2
  ),
  newest_group as (
    select gr.group_key
    from groups gr
    where gr.tier = 'main'
    order by gr.sort_newest desc nulls last, gr.group_key
    limit 1
  )
  select
    ng.group_key as series_group,
    coalesce(
      (
        select c.card_set
        from public.list_distinct_pokemon_card_sets_for_series_group(ng.group_key) c
        where c.sort_newest is not null
          and c.sort_newest <= current_date
        order by c.sort_newest desc, c.card_set
        limit 1
      ),
      (
        select c.card_set
        from public.list_distinct_pokemon_card_sets_for_series_group(ng.group_key) c
        order by c.sort_newest desc nulls last, c.card_set
        limit 1
      )
    ) as card_set
  from newest_group ng;
$$;

comment on function public.newest_default_grid_group_filters() is
  'Dashboard cold-load default in one round trip, group-aware: newest main-tier series group + its newest released card_set (pickNewestReleasedName semantics). Supersedes newest_default_grid_filters(); keep in sync with PokemonDashboard.tsx''s default resolution.';

grant execute on function public.newest_default_grid_group_filters() to anon, authenticated;

-- ── Unmapped-series audit (operator only, invariant #8) ────────────────────
-- A new era arrives as a new tcgcsv group prefix and lands in the secondary
-- dropdown under its raw name until someone adds a row above. This view is how
-- that gets noticed. It is NOT wired into run_data_health_digest(): that
-- function is redefined by copying its whole ~600-line body forward, and the
-- risk of drifting a live digest is not worth an advisory metric.

create or replace view public.admin_unclassified_series
with (security_invoker = true)
as
  select
    s.series,
    s.sort_newest,
    (
      select count(*)
      from public.pokemon_card_set_summary c
      where c.series = s.series
    ) as card_set_count
  from public.pokemon_series_summary s
  left join public.pokemon_series_group g on g.series = s.series
  where g.series is null
    and (select public.is_operator())
  order by s.sort_newest desc nulls last, s.series;

comment on view public.admin_unclassified_series is
  'Operator-only: series values with no pokemon_series_group row. They render in the Promos & specials dropdown under their raw name; a new mainline era showing up here needs a pokemon_series_group row.';

grant select on public.admin_unclassified_series to authenticated;
