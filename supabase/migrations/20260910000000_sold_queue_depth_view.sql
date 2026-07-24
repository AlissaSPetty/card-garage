-- ---------------------------------------------------------------------------
-- market_sold_queue_depth — operator visibility into the sold-comp backlog
-- ---------------------------------------------------------------------------
-- The Admin "Sold Comps Worker (last 24 h)" panel reads market_sold_fetch_health,
-- which reports THROUGHPUT (runs / dequeued / processed / empty / errors) but
-- not BACKLOG. Without backlog you cannot tell whether ~137/144 busy runs are
-- keeping up or slowly falling behind — the number that decides whether the
-- worker needs more throughput (higher batch / more frequent runs / longer
-- time budget) at all.
--
-- This view exposes the live queue state:
--   queued_total             — all rows in market_sold_finish_queue
--   queued_ready             — rows eligible to dequeue now (no active lease)
--   queued_leased            — rows currently leased by an in-flight worker
--   oldest_ready_enqueued_at — enqueued_at of the oldest ready row (backlog age;
--                              if this keeps sliding older, the worker is behind)
--   dead_letter_total        — rows that exhausted all retry attempts
--
-- Operator-gated like the other admin views: the aggregate has no GROUP BY, so
-- a non-operator sees a single all-zeros row (WHERE is_operator() is false →
-- count 0 / null min); the dead-letter scalar carries its own is_operator()
-- gate so it never leaks to non-operators either. SECURITY INVOKER (default) —
-- is_operator() stays evaluated as the querying role (invariant #8).
-- ---------------------------------------------------------------------------

create or replace view public.market_sold_queue_depth as
select
  count(*)                                                          as queued_total,
  count(*) filter (
    where lease_until is null or lease_until < now()
  )                                                                 as queued_ready,
  count(*) filter (
    where lease_until is not null and lease_until >= now()
  )                                                                 as queued_leased,
  min(enqueued_at) filter (
    where lease_until is null or lease_until < now()
  )                                                                 as oldest_ready_enqueued_at,
  (
    select count(*)
      from public.market_sold_finish_dead_letter
     where (select public.is_operator())
  )                                                                 as dead_letter_total
from public.market_sold_finish_queue
where (select public.is_operator());

grant select on public.market_sold_queue_depth to authenticated;
