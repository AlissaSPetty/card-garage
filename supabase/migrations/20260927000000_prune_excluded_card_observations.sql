-- ---------------------------------------------------------------------------
-- market_rss_active_observations: purge observations for permanently-excluded
-- cards, and keep purging them as the exclusion set fills in.
--
-- THE FINDING (measured on prod 2026-07-29)
--
--     total rows                                          341,775
--     rows on cards with low_value_excluded_at set        195,681   (57.2%)
--     of those, recorded AFTER the card was flagged             0
--
-- market_comps_next_cards() excludes flagged cards from every automatic crawl
-- path, and the zero above confirms it holds with no leak: every one of those
-- 195,681 rows is either a pass that DISCOVERED the card was bulk, or history
-- from before the exclusion existed. The card will never be crawled again, so
-- no future pass can ever pair with them.
--
-- That matters because pairing is the only thing these rows are for.
-- market_observed_detect_disappearances() infers a sale from a listing PRESENT
-- in one pass and ABSENT from the next. With no next pass, an excluded card's
-- observations can never produce a detection. They are inert.
--
-- WHY THIS IS A CORRECTNESS FIX, NOT ONLY A DISK FIX
--
-- 20260905000000 installed trg_pokemon_card_images_clear_low_value_exclusion:
-- when a card's price recovers to >= 99c the flag is cleared and crawling
-- resumes. If stale pre-exclusion observations are still inside the detector's
-- 14-day pairing window at that moment, every listing that quietly ended
-- during the exclusion gap pairs against the resumed pass and is recorded as a
-- SALE. The card sat uncrawled for weeks; the listings did not stop existing
-- at the moment the crawl stopped looking.
--
-- This is the same failure mode that makes "dedupe the observations" forbidden
-- (invariant: presence must keep costing a row) — absence has to mean sold,
-- so any absence that ISN'T a sale is a data-integrity bug. Deleting the rows
-- when the card leaves the crawl closes it; retention alone does not, because
-- retention is time-based and a recovery can land inside the window.
--
-- WHAT THIS DOES — three parts.
--
-- 1) A one-time purge of the current 195,681-row backlog.
--
-- 2) A daily prune, because the exclusion set is nowhere near saturated: only
--    1,755 cards are flagged today (1,511 of them in the last three days)
--    against the ~13,300 sub-$1 cards 20260727000000 expected to catch. Every
--    newly-flagged card arrives with a fresh pass of observations behind it.
--
-- 3) The clear-trigger now deletes that card's observations at the instant the
--    exclusion lifts. The daily prune cannot close this race on its own: once
--    low_value_excluded_at goes back to NULL the rows are no longer
--    identifiable as stale, so if a recovery lands between two prune runs the
--    trap springs. Deleting at the clear is the only point where the rows are
--    both known-stale and still findable.
--
-- NOT A RETENTION CHANGE. The 16-day window (floor 14, 20260925020000) is
-- untouched. This removes rows that retention would eventually remove anyway;
-- the value is that it removes them ~2 weeks sooner, on a database that is
-- 55 MB from its tier limit, and that it removes them on RECOVERY rather than
-- on a clock.
--
-- DISK NOTE: a delete does not return space to the OS — it makes pages
-- reusable in place, so this caps future allocation rather than shrinking the
-- file. That is the intended effect: growth is the problem, not current size.
-- No VACUUM FULL here; it needs free space this database does not have.
-- ---------------------------------------------------------------------------

-- ----- 1. Reusable prune ---------------------------------------------------

create or replace function public.prune_market_rss_excluded_card_observations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  -- observed_at <= low_value_excluded_at is defensive: it is true of every row
  -- today (verified: zero observations exist after a flag), and it guarantees
  -- that if a crawl path ever does write post-flag rows, this prune leaves
  -- them alone rather than silently deleting live data. A leak should surface
  -- as growth, not be swallowed by the cleanup.
  delete from public.market_rss_active_observations o
   using public.pokemon_card_market_refresh m
   where m.pokemon_card_image_id = o.pokemon_card_image_id
     and m.low_value_excluded_at is not null
     and o.observed_at <= m.low_value_excluded_at;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.prune_market_rss_excluded_card_observations() is
  'Deletes market_rss_active_observations rows for cards excluded from all crawl '
  'paths by low_value_excluded_at. Those cards are never crawled again, so their '
  'observations can never pair in market_observed_detect_disappearances() and are '
  'inert — while remaining able to manufacture false sales if the exclusion is '
  'later cleared by the price-recovery trigger. Returns rows deleted.';

-- Invariant #9: cron-only internal function, not a client surface.
revoke execute on function public.prune_market_rss_excluded_card_observations()
  from public, anon, authenticated;
grant  execute on function public.prune_market_rss_excluded_card_observations()
  to service_role;

-- ----- 2. Close the recovery race in the clear-trigger ----------------------
-- Full restate of pokemon_card_images_clear_low_value_exclusion() from
-- 20260905000000; new code marked "(20260927000000)". Keeps search_path = ''
-- and therefore the fully-qualified names.

create or replace function public.pokemon_card_images_clear_low_value_exclusion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- (20260927000000) Drop the stale observation history BEFORE clearing the
  -- flag. Once low_value_excluded_at is NULL these rows are indistinguishable
  -- from live ones, and the resumed crawl would pair against them — reading
  -- every listing that ended during the exclusion gap as a sale.
  delete from public.market_rss_active_observations
   where pokemon_card_image_id = new.id;

  update public.pokemon_card_market_refresh
     set low_value_excluded_at = null,
         low_value_excluded_price_cents = null
   where pokemon_card_image_id = new.id
     and low_value_excluded_at is not null;
  return null;
end;
$$;

-- ----- 3. One-time backlog purge -------------------------------------------

select public.prune_market_rss_excluded_card_observations();

-- ----- 4. Schedule ---------------------------------------------------------
-- 01:05 UTC, ahead of the 01:15 retention prune and clear of the 01:25-01:55
-- prune cluster. cron.schedule() upserts by jobname.

select cron.schedule(
  'market-rss-observations-prune-excluded',
  '5 1 * * *',
  $$ select public.prune_market_rss_excluded_card_observations() $$
);
