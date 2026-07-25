-- ---------------------------------------------------------------------------
-- Sealed products can never be sold-queued — enforce it at the table
-- ---------------------------------------------------------------------------
-- Verified on prod 2026-07-24: market_sold_finish_queue held exactly 53 rows,
-- every one attempts=4 / enqueued_at=2026-07-17 / last_error=
-- 'no_sold_data_source_available', and every one a SEALED product
-- ("Chaos Rising Single Pack Blister [Toxel]", card_number null). They were
-- re-attempted ~4x/day forever and accounted for the entire 204 errors/24 h in
-- market_sold_fetch_health (53 x 4 = 212).
--
-- Sealed products cannot be served by ANY of the worker's three sold sources:
--   * tryBrowseSoldFallback  — returns null unconditionally for sealed
--   * tryObservedSoldFallback— only returns non-null at sampleSize >= 3
--   * PokemonPriceTracker    — singles-only
-- so processSoldFinish() falls through to no_sold_data_source_available.
--
-- 20260704120000 fixed this exact error signature before, by adding a sealed
-- filter to 2 of ~6 enqueue paths. A new enqueuer
-- (market_sold_enqueue_newest_release_sets(), 20260812000000) reopened the hole
-- 13 days later, and listing-pipeline/cli/force-enqueue-set-sold-comps.ts wrote
-- the other 14 rows. Per-enqueuer filters are the strategy that already failed:
-- this migration moves the guard to a BEFORE INSERT trigger so every current
-- and future writer is correct by construction.
--
-- NOT reused: public.market_sold_finish_servable() (20260702150000). That
-- predicate deliberately makes sealed+'Normal' ALWAYS servable and also gates
-- card_price_history's ebay_sold branch (20260709000000) and the
-- sold_comp_review_queue drift metric (20260721000000) — bending it would
-- retroactively hide sealed sold history and inflate drift. The two concepts
-- are distinct and stay separately named:
--   servability       = "may this card+finish pair hold a comp row?"
--   source availability = "can any of our three sources produce one today?"
-- ---------------------------------------------------------------------------

-- 1) Predicate ---------------------------------------------------------------

create or replace function public.market_sold_source_available(p_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.pokemon_card_images pci
     where pci.id = p_card_id
       and pci.card_number is not null
       and btrim(pci.card_number) <> ''
  );
$$;

comment on function public.market_sold_source_available(uuid) is
  'True when at least one sold source (observed sales / PokemonPriceTracker / '
  'Browse BIN estimate) can produce a comp for this card. False for sealed '
  'products (null/blank card_number), which all three legs refuse. Mirrored by '
  'soldSourceUnavailableReason() in '
  'supabase/functions/_shared/listing/sold_source_coverage.ts — keep in sync. '
  'NOT the same thing as market_sold_finish_servable(), which answers whether a '
  'pair may HOLD a comp row and intentionally says yes for sealed+Normal.';

revoke execute on function public.market_sold_source_available(uuid)
  from public, anon, authenticated;
grant execute on function public.market_sold_source_available(uuid) to service_role;

-- 2) Trigger -----------------------------------------------------------------

create or replace function public.trg_market_sold_finish_queue_skip_unservable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- WARNING: this SILENTLY DROPS the row (return null on a BEFORE INSERT).
  -- A hand-written `insert into market_sold_finish_queue` for a sealed product
  -- will report success and produce no row. That is deliberate:
  -- market_sold_enqueue_due() loops candidate cards inside a plpgsql FOR loop,
  -- so `raise exception` here would abort the whole cron run and turn wasted
  -- work into an outage. Operator tooling is expected to count its own skips —
  -- see sealedSkipped in cli/force-enqueue-set-sold-comps.ts.
  if not public.market_sold_source_available(new.pokemon_card_image_id) then
    return null;
  end if;
  return new;
end;
$$;

revoke execute on function public.trg_market_sold_finish_queue_skip_unservable()
  from public, anon, authenticated;
grant execute on function public.trg_market_sold_finish_queue_skip_unservable()
  to service_role;

drop trigger if exists market_sold_finish_queue_skip_unservable
  on public.market_sold_finish_queue;

-- BEFORE INSERT only. The `on conflict do update` priority-bump paths and the
-- worker's lease/attempts updates target rows that, post-cleanup below, cannot
-- be sealed — an UPDATE trigger would only add write cost on the hot path.
create trigger market_sold_finish_queue_skip_unservable
  before insert on public.market_sold_finish_queue
  for each row
  execute function public.trg_market_sold_finish_queue_skip_unservable();

-- 3) One-off cleanup (modelled on 20260704120000:229-243) ---------------------

delete from public.market_sold_finish_queue q
  using public.pokemon_card_images pci
  where q.pokemon_card_image_id = pci.id
    and (pci.card_number is null or btrim(pci.card_number) = '');

-- Retire sealed dead letters. With the trigger in place
-- market_sold_requeue_dead_letters()'s insert is silently dropped, while the
-- function still burns all three ladder cycles (~10 days) re-scheduling them.
update public.market_sold_finish_dead_letter dl
   set resurrections = 3,
       retry_after   = null
  from public.pokemon_card_images pci
 where dl.pokemon_card_image_id = pci.id
   and (pci.card_number is null or btrim(pci.card_number) = '')
   and dl.resurrections < 3;

-- market_sold_comps rows for sealed products are deliberately left alone —
-- out of scope, and none of the 53 stuck items had one.

-- 4) Point the next reader at the trigger -------------------------------------
-- No body re-emission: re-emitting three large function bodies for redundancy
-- is exactly the copy-drift 20260716000000 exists to clean up.

comment on function public.market_sold_enqueue_due() is
  'Enqueues due cards for sold-comp refresh. Its sealed branch is now a '
  'trigger-enforced no-op: market_sold_finish_queue_skip_unservable (20260919000000) '
  'drops sealed inserts at the table, so sealed enqueue is NOT supported '
  'regardless of what this body appears to allow.';
