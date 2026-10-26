-- ---------------------------------------------------------------------------
-- 20261082000000_ppt_source_block.sql
--
-- Data-audit follow-up to PR 9: a per-card source block for PokemonPriceTracker.
-- Plan + operator decisions: docs/DATA_AUDIT_FIX_PLAN.md (PR 9 follow-ups) and
-- the data-audit-09-27 block of AGENT_STATUS.md.
-- ---------------------------------------------------------------------------
--
-- WHY. An operator 'bad_data' review (review_sold_comp(), 20260721000000)
-- deletes the comp, but nothing tells the worker not to fetch it again. For
-- PriceCharting PR 9 fixed that by nulling the mapping. For PPT there is no
-- mapping: the next refresh asks PPT by tcgplayer_product_id and writes the
-- same aggregate back. Measured on prod 2026-10-26 over the 149 PPT
-- 'bad_data' reviews:
--
--   PPT comp back at the IDENTICAL reviewed value     21
--   PPT comp back at a different value                29
--   replaced by another source / no comp              99
--
-- So 50 of 149 (34%) re-acquired. The same measurement over the other
-- sources showed the problem is PPT-only: browse_estimate 2 of 134 and
-- observed 0 of 97 came back from the same source (both at different
-- values), and PriceCharting 2 of 436. So this block is scoped to PPT.
--
-- WHAT.
--   1. sold_comp_source_blocks: (card, finish, source) the worker must not
--      accept an UNGRADED sold value from. The source CHECK admits only
--      'pokemonpricetracker' for now; widening it is a one-line change if a
--      later measurement shows another source re-acquiring.
--   2. review_sold_comp() restated: a 'bad_data' verdict on a PPT comp also
--      writes the block. The bulk RPCs (20261080000000) call this function
--      per pair, so they get the block for free.
--   3. Backfill: one block per existing PPT 'bad_data' review (149 rows).
--   4. Cleanup: delete every PPT snapshot on a blocked pair (129) and the PPT
--      comps that came back (50), then force-enqueue each deleted pair so the
--      worker refetches it through the rest of the chain (PriceCharting ->
--      Browse).
--
-- THE WORKER SIDE (tryPptSoldFallback in market_sold_comps_ingest_card.ts):
-- the PPT lookup still RUNS on a blocked pair and graded data is still
-- persisted (the block is about the ungraded aggregate the operator judged;
-- graded prices are per-grade and were never what was reviewed). Only the
-- ungraded 'data' result is discarded, falling through to PriceCharting /
-- Browse. Cost: 2 PPT credits per refresh on ~150 cards — negligible against
-- the 8,000/day sweep cap. A read error on this table FAILS OPEN (logs, keeps
-- the PPT value): failing closed would let a transient DB blip overwrite good
-- PPT comps with weaker Browse estimates across a whole worker run.
--
-- WHY A TABLE AND NOT sold_comp_reviews. sold_comp_reviews keeps ONE verdict
-- per (card, finish), upserted. A later review of a different source's comp on
-- the same pair (e.g. 'confirmed_correct' on the PriceCharting comp that
-- replaced the PPT one) overwrites the row and would silently lift the block.
-- The block has to outlive that.
--
-- CLEANUP SCOPE. Step 4 deletes all 50 re-acquired PPT comps, not just the
-- 21 identical ones. Once a pair is blocked a PPT comp on it is invalid by
-- definition, and the no-overwrite rule (an empty result from the later
-- sources keeps the existing row) would otherwise leave the 29 in place
-- indefinitely. The worker's single-writer rule (invariant #1) is about
-- WRITES; deleting comps in a migration has precedent in 20261017000000,
-- 20261075000000 and 20261079000000.
--
-- UNDO. There is no RPC: an operator lifts a block with
--   delete from public.sold_comp_source_blocks
--    where pokemon_card_image_id = '<id>' and card_type = '<finish>';
-- in the SQL editor (auth.uid() is null there, so an operator-gated RPC would
-- refuse that caller anyway). The next refresh then accepts PPT again.
-- ---------------------------------------------------------------------------

-- ----- 1. The block table ----------------------------------------------------

create table if not exists public.sold_comp_source_blocks (
  pokemon_card_image_id uuid not null
    references public.pokemon_card_images(id) on delete cascade,
  card_type public.market_rss_card_type not null,
  source text not null check (source in ('pokemonpricetracker')),
  -- The value the operator judged bad, for the audit trail.
  blocked_average_price_cents integer,
  note text,
  blocked_by uuid references auth.users(id) on delete set null,
  blocked_at timestamptz not null default now(),
  primary key (pokemon_card_image_id, card_type, source)
);

comment on table public.sold_comp_source_blocks is
  'Per-(card, finish) sold-comp sources the worker must not accept an ungraded '
  'value from. Written by review_sold_comp(''bad_data'') on a PPT comp '
  '(20261082000000). Never pruned: a block must outlive the review row it '
  'came from. Lift one with a DELETE in the SQL editor.';

alter table public.sold_comp_source_blocks enable row level security;

-- Operator-only ops surface (invariant #8). Writes come from the
-- SECURITY DEFINER review_sold_comp() and from migrations; the worker reads
-- with the service role (bypasses RLS).
revoke all on public.sold_comp_source_blocks from anon, authenticated;
grant select on public.sold_comp_source_blocks to authenticated;
grant all on public.sold_comp_source_blocks to service_role;

create policy sold_comp_source_blocks_operator_select
  on public.sold_comp_source_blocks for select
  to authenticated
  using ((select public.is_operator()));

-- ----- 2. review_sold_comp(): a PPT 'bad_data' also writes the block --------
-- Restated from 20260721000000. The only change is the block insert inside
-- the 'bad_data' branch. Signature unchanged, so the grants and the
-- 20261080000000 bulk callers carry over.

create or replace function public.review_sold_comp(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_verdict text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comp record;
begin
  if coalesce(
       (select p.is_operator from public.profiles p where p.id = (select auth.uid())),
       false
     ) is not true then
    raise exception 'review_sold_comp: operator only';
  end if;

  if p_verdict not in ('confirmed_correct', 'bad_data') then
    raise exception 'review_sold_comp: invalid verdict %', p_verdict;
  end if;

  select average_price_cents, source into v_comp
    from public.market_sold_comps
   where pokemon_card_image_id = p_card_id
     and card_type = p_card_type;
  if not found or v_comp.average_price_cents is null then
    raise exception 'review_sold_comp: no sold comp value to review for % %',
      p_card_id, p_card_type;
  end if;

  insert into public.sold_comp_reviews
    (pokemon_card_image_id, card_type, verdict, note,
     reviewed_average_price_cents, reviewed_source, reviewed_by)
  values
    (p_card_id, p_card_type, p_verdict, p_note,
     v_comp.average_price_cents, v_comp.source, auth.uid())
  on conflict (pokemon_card_image_id, card_type) do update
    set verdict = excluded.verdict,
        note = excluded.note,
        reviewed_average_price_cents = excluded.reviewed_average_price_cents,
        reviewed_source = excluded.reviewed_source,
        reviewed_by = excluded.reviewed_by,
        reviewed_at = now();

  if p_verdict = 'bad_data' then
    -- PPT has no mapping to negative-cache, so the block is what stops the
    -- next refresh writing the same aggregate back (20261082000000).
    if v_comp.source in ('pokemonpricetracker', 'pokemonpricetracker_history') then
      insert into public.sold_comp_source_blocks
        (pokemon_card_image_id, card_type, source,
         blocked_average_price_cents, note, blocked_by)
      values
        (p_card_id, p_card_type, 'pokemonpricetracker',
         v_comp.average_price_cents, p_note, auth.uid())
      on conflict (pokemon_card_image_id, card_type, source) do update
        set blocked_average_price_cents = excluded.blocked_average_price_cents,
            note = excluded.note,
            blocked_by = excluded.blocked_by,
            blocked_at = now();
    end if;

    -- Same-source snapshots go too, so card_price_history stops
    -- forward-filling the bad series (data correction, not a prune policy
    -- change — 20260702150000 precedent). Snapshots from other sources for
    -- the pair are left alone.
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = p_card_id
       and s.card_type = p_card_type
       and s.source is not distinct from v_comp.source;

    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = p_card_id
       and c.card_type = p_card_type;
  end if;
end;
$$;

revoke execute on function public.review_sold_comp(uuid, public.market_rss_card_type, text, text) from public, anon;
grant execute on function public.review_sold_comp(uuid, public.market_rss_card_type, text, text) to authenticated;

-- ----- 3. Backfill: block every existing PPT 'bad_data' review ---------------

insert into public.sold_comp_source_blocks
  (pokemon_card_image_id, card_type, source,
   blocked_average_price_cents, note, blocked_by, blocked_at)
select r.pokemon_card_image_id, r.card_type, 'pokemonpricetracker',
       r.reviewed_average_price_cents, r.note, r.reviewed_by, r.reviewed_at
  from public.sold_comp_reviews r
 where r.verdict = 'bad_data'
   and r.reviewed_source in ('pokemonpricetracker', 'pokemonpricetracker_history')
on conflict (pokemon_card_image_id, card_type, source) do nothing;

-- ----- 4. Cleanup: PPT data that came back on blocked pairs -----------------
-- Snapshots: every PPT snapshot on a blocked pair, whether or not a PPT comp
-- is current. review_sold_comp() deleted only snapshots matching the comp's
-- own source ('pokemonpricetracker'), so the PPT price-history series
-- ('pokemonpricetracker_history') survived the review, and a re-acquisition
-- adds new rows of both kinds. Snapshots of other sources are kept.
-- Comps: only those whose CURRENT source is PPT. A pair already replaced by
-- PriceCharting / Browse is left alone.

do $$
declare
  v_pair record;
  v_comps integer := 0;
  v_snaps integer := 0;
begin
  delete from public.market_sold_comp_snapshots s
   using public.sold_comp_source_blocks b
   where b.source = 'pokemonpricetracker'
     and s.pokemon_card_image_id = b.pokemon_card_image_id
     and s.card_type = b.card_type
     and s.source in ('pokemonpricetracker', 'pokemonpricetracker_history');
  get diagnostics v_snaps = row_count;

  for v_pair in
    select c.pokemon_card_image_id, c.card_type
      from public.market_sold_comps c
      join public.sold_comp_source_blocks b
        on b.pokemon_card_image_id = c.pokemon_card_image_id
       and b.card_type = c.card_type
       and b.source = 'pokemonpricetracker'
     where c.source in ('pokemonpricetracker', 'pokemonpricetracker_history')
  loop
    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = v_pair.pokemon_card_image_id
       and c.card_type = v_pair.card_type;
    v_comps := v_comps + 1;

    -- Refetch through the rest of the chain (PriceCharting -> Browse).
    perform public.market_sold_force_enqueue(
      v_pair.pokemon_card_image_id, v_pair.card_type);
  end loop;

  raise notice '20261082000000: deleted % PPT snapshots and % re-acquired PPT comps on blocked pairs; force-enqueued each deleted pair',
    v_snaps, v_comps;
end;
$$;
