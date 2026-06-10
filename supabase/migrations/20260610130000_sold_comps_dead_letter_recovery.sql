-- ---------------------------------------------------------------------------
-- Phase 1 of SOLD_COMPS_RELIABILITY_PLAN.md — dead-letter recovery.
--
-- Dead letters were terminal: items that exhausted retries vanished from
-- refresh forever unless an operator re-enqueued them via psql. Now:
--   * dead letters carry retry_after (set to ~1 day out by the worker)
--   * a daily pg_cron job resurrects due dead letters back into the queue,
--     with decaying retry intervals (1d → 3d → 7d) and max 3 resurrections
--   * hot movers (priority >= 76) are no longer dead-lettered at all — the
--     worker caps their attempts so backoff plateaus instead
-- ---------------------------------------------------------------------------

alter table public.market_sold_finish_dead_letter
  add column if not exists resurrections int not null default 0;

-- ---------------------------------------------------------------------------
-- market_sold_requeue_dead_letters(p_limit) → int
--
-- Re-enqueues dead letters whose retry_after has passed (oldest first),
-- resetting queue attempts. Each resurrection bumps the counter and pushes
-- retry_after further out (3d after the 1st, 7d after the 2nd); after the 3rd
-- the row stays as history with retry_after = null and is never retried.
-- Returns the number of items re-enqueued.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_requeue_dead_letters(p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_count int := 0;
begin
  for v_row in
    select id, pokemon_card_image_id, card_type, resurrections
      from public.market_sold_finish_dead_letter
      where retry_after is not null
        and retry_after < now()
        and resurrections < 3
      order by retry_after asc
      limit p_limit
  loop
    insert into public.market_sold_finish_queue (
      pokemon_card_image_id, card_type, priority, enqueued_at, attempts
    ) values (
      v_row.pokemon_card_image_id, v_row.card_type, 30, now(), 0
    )
    on conflict (pokemon_card_image_id, card_type) do nothing;

    update public.market_sold_finish_dead_letter
      set resurrections = v_row.resurrections + 1,
          retry_after = case
            when v_row.resurrections = 0 then now() + interval '3 days'
            when v_row.resurrections = 1 then now() + interval '7 days'
            else null
          end
      where id = v_row.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.market_sold_requeue_dead_letters(int) to service_role;

-- Existing dead letters (all from the dead Finding API era) get one shot on
-- the new schedule.
update public.market_sold_finish_dead_letter
  set retry_after = now() + interval '1 day'
  where retry_after is null and resurrections = 0;

select cron.schedule(
  'sold-comps-requeue-dead-letters',
  '40 4 * * *',
  $$ select public.market_sold_requeue_dead_letters(200) $$
);
