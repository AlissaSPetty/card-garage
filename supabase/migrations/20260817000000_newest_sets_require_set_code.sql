-- ---------------------------------------------------------------------------
-- newest_release_card_sets(): only real (code-prefixed) expansions qualify
-- ---------------------------------------------------------------------------
-- Bug (2026-07-17, operator report): the function ranked by
-- max(set_release_date), but rolling promo collections ("Alternate Art
-- Promos", "Blister Exclusives", "Nintendo Promos", ...) receive new cards
-- with every release, so their max date is always fresh — they squatted in
-- the "newest 3" permanently, and today's top-3 was Pitch Black + two promo
-- collections instead of the three latest expansions. Worse, tcgcsv
-- rewrote/backfilled set_release_date for dozens of legacy groups on
-- 2026-07-16 ("POP Series 1", "Burger King Promos", "EX Trainer Kit 1" all
-- show that date), so the date alone cannot be trusted for non-expansion
-- sets.
--
-- Discriminator: real expansions carry a set-code prefix in card_set —
-- numbered for mainline sets ("ME05: Pitch Black", "SV10: ..."), un-numbered
-- for special sets ("SV: Prismatic Evolutions", "ME: 30th Celebration") —
-- which the rolling collections never do; the only code-prefixed rolling
-- groups are promo/energy collections, excluded by name ("Promo"/
-- "Energies"). Within the code-prefixed population the release dates are
-- clean and stable (verified live 2026-07-17: ME05 07-17, ME04 05-22,
-- ME03 03-27; SV: Prismatic Evolutions 2025-01-17; the tcgcsv date
-- pollution only hit non-code legacy groups). Filtered top-3 today:
-- ME05 / ME04 / ME03 — the actual three latest sets. "ME: 30th Celebration"
-- (2026-09-16) is future-dated and enters on its release day via the
-- existing <= current_date gate.
--
-- Re-verify this pattern when a new naming convention appears (same
-- discipline as sealed_product_category's name-pattern caveats).
--
-- Single point of truth: the sold-comps enqueuer (20260812000000), qty-poll
-- targets (20260813000000), BIN crawl cursor + 12h dedupe (20260816000000),
-- and the worker's PPT miss-cache TTL all call this function — this filter
-- fixes all of them at once.
-- ---------------------------------------------------------------------------

create or replace function public.newest_release_card_sets(p_n int default 3)
returns table (card_set text)
language sql
stable
security invoker
set search_path = public
as $$
  select t.card_set
  from (
    select
      p.card_set,
      max(p.set_release_date) as newest
    from public.pokemon_card_images p
    where p.card_set is not null and btrim(p.card_set) <> ''
      and p.card_number is not null and btrim(p.card_number) <> ''
      and p.set_release_date is not null
      and p.set_release_date <= current_date
      -- (20260817000000) Set-code prefix = a real expansion ("ME05: ",
      -- "SV10: ", "SV: Prismatic Evolutions"). Rolling collections never
      -- carry one, except promo/energy groups — excluded by name.
      and p.card_set ~ '^[A-Z]{1,4}([0-9]{1,3}(\.[05])?)?: '
      and p.card_set !~* '\y(promo|promos|energies)\y'
    group by p.card_set
  ) t
  order by t.newest desc, t.card_set
  limit greatest(p_n, 0);
$$;

comment on function public.newest_release_card_sets(int) is
  'The p_n most recently released REAL expansions (numbered set-code prefix required — rolling promo collections with perpetually-fresh max release dates are excluded). Backs the newest-set sold-comps/BIN/qty-poll/PPT launch treatment.';

grant execute on function public.newest_release_card_sets(int) to service_role;
