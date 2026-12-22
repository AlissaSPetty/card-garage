-- ---------------------------------------------------------------------------
-- Clean up INVALID `*_ccnew` indexes left by a failed weekly REINDEX.
--
-- Why: `reindex table concurrently` (20260912000000) builds a `<index>_ccnew`
-- copy of every index, then swaps. If the statement is cancelled mid-build the
-- copies stay behind, INVALID: never used by the planner, still maintained on
-- every insert/update, and holding disk. On 2026-12-13 and 2026-12-20 all three
-- Sunday jobs hit the 2-min statement_timeout (they normally finish in 3-22 s;
-- the blocker was not identified — a manual run the same afternoon finished
-- instantly) and left 12 such indexes (~230 MB) in public. The schema-drift
-- tripwire then failed every push, because migra reports them as prod DDL
-- missing from the migrations. They were dropped by hand on 2026-12-20.
--
-- This adds a Sunday job 20 min after the last rebuild that drops any INVALID
-- `_ccnew` / `_ccnewN` index on the three reindexed tables. It never touches a
-- valid index, and it skips entirely while any CREATE INDEX / REINDEX is in
-- progress (an in-flight rebuild's `_ccnew` is also INVALID until it swaps).
-- A plain DROP INDEX briefly takes ACCESS EXCLUSIVE on the table, so each drop
-- runs under a 5 s lock_timeout and is skipped (retried next week) rather than
-- queueing behind a long reader.
-- ---------------------------------------------------------------------------

create or replace function public.drop_invalid_reindex_leftovers()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec     record;
  v_dropped text[] := '{}';
  v_skipped text[] := '{}';
begin
  if exists (select 1 from pg_stat_progress_create_index) then
    return jsonb_build_object('skipped_reason', 'index build in progress');
  end if;

  perform set_config('lock_timeout', '5s', true);

  for v_rec in
    select c.relname
      from pg_index i
      join pg_class c on c.oid = i.indexrelid
      join pg_class t on t.oid = i.indrelid
     where not i.indisvalid
       and t.relnamespace = 'public'::regnamespace
       and t.relname in ('tcgplayer_price_snapshots',
                         'market_rss_active_observations',
                         'graded_card_sold_comps')
       and c.relname ~ '_ccnew[0-9]*$'
  loop
    begin
      execute format('drop index public.%I', v_rec.relname);
      v_dropped := v_dropped || v_rec.relname::text;
    exception when lock_not_available then
      v_skipped := v_skipped || v_rec.relname::text;
    end;
  end loop;

  if cardinality(v_dropped) > 0 then
    raise warning 'drop_invalid_reindex_leftovers: dropped % leftover index(es) from a failed REINDEX: %',
      cardinality(v_dropped), v_dropped;
  end if;

  return jsonb_build_object('dropped', v_dropped, 'lock_skipped', v_skipped);
end;
$$;
comment on function public.drop_invalid_reindex_leftovers() is
  'Drops INVALID *_ccnew indexes a cancelled weekly REINDEX CONCURRENTLY left on '
  'tcgplayer_price_snapshots / market_rss_active_observations / graded_card_sold_comps '
  '(20261118000000). Skips while any index build is in progress; 5 s lock_timeout per drop.';

-- Invariant #9: internal cron-only function, not a client surface.
revoke execute on function public.drop_invalid_reindex_leftovers()
  from public, anon, authenticated;
grant  execute on function public.drop_invalid_reindex_leftovers() to service_role;

-- Sundays 09:11 UTC — 20 min after reindex-graded-sold-indexes (08:51) is
-- guaranteed done (2-min statement_timeout).
select cron.schedule(
  'reindex-leftover-cleanup',
  '11 9 * * 0',
  $$ select public.drop_invalid_reindex_leftovers() $$
);
