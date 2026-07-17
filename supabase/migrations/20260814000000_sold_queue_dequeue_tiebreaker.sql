-- ---------------------------------------------------------------------------
-- Stable dequeue tiebreaker for market_sold_finish_queue
-- ---------------------------------------------------------------------------
-- Incident (2026-07-17, ME05: Pitch Black launch): a bulk force-enqueue wrote
-- 113 card+finish rows sharing one identical enqueued_at timestamp at
-- priority 200. market_sold_dequeue() orders by (priority desc, enqueued_at
-- asc) only, so within that batch the scan order was arbitrary physical row
-- order — the worker kept re-picking overlapping subsets (including rows on
-- failure-backoff leases) while 84 of the rows still had zero attempts after
-- 90 minutes. Ties need a stable, monotonic tiebreaker so same-timestamp
-- batches drain first-come-first-served instead of starving a subset.
--
-- Changes:
--   1. id bigint generated always as identity on market_sold_finish_queue.
--      No FK references it; every existing writer inserts by column list, so
--      the identity fills itself. Primary key stays (card, card_type).
--   2. market_sold_dequeue() ordering gains a final `id asc`. Body otherwise
--      copied verbatim from 20260512010000_sold_comps_queue.sql (the only
--      prior definition). The function returns setof the table rowtype, so
--      the new column rides along automatically; the worker destructures
--      named fields and ignores it.
-- ---------------------------------------------------------------------------

alter table public.market_sold_finish_queue
  add column id bigint generated always as identity;

create or replace function public.market_sold_dequeue(
  p_n            int,
  p_max_per_card int default 2
)
returns setof public.market_sold_finish_queue
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row         public.market_sold_finish_queue%rowtype;
  v_card_counts jsonb := '{}'::jsonb;
  v_selected    public.market_sold_finish_queue%rowtype[];
  v_count       int;
begin
  -- Collect candidates respecting p_max_per_card with a single pass.
  v_selected := array[]::public.market_sold_finish_queue[];
  for v_row in
    select *
      from public.market_sold_finish_queue
      where lease_until is null or lease_until < now()
      order by priority desc, enqueued_at asc, id asc
      for update skip locked
  loop
    exit when array_length(v_selected, 1) >= p_n;
    v_count := coalesce((v_card_counts ->> v_row.pokemon_card_image_id::text)::int, 0);
    if v_count >= p_max_per_card then continue; end if;
    v_card_counts := jsonb_set(
      v_card_counts,
      array[v_row.pokemon_card_image_id::text],
      to_jsonb(v_count + 1)
    );
    v_selected := v_selected || v_row;
  end loop;

  -- Set lease and return.
  foreach v_row in array v_selected loop
    update public.market_sold_finish_queue
      set lease_until = now() + interval '5 minutes'
      where pokemon_card_image_id = v_row.pokemon_card_image_id
        and card_type             = v_row.card_type;
    return next v_row;
  end loop;
end;
$$;

grant execute on function public.market_sold_dequeue(int, int) to service_role;
