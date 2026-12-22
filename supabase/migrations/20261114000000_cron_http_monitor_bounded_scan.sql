-- Bound check_cron_http_responses()'s scans of net._http_response by `created`
-- (2026-12-20) — it was the project's dominant disk-IO consumer.
--
-- Found when Supabase warned the project was about to deplete its Disk IO
-- Budget (Micro compute, 11 MB/s baseline). pg_stat_statements, cumulative
-- since 2026-08-10:
--   check_cron_http_responses()   ~4.6 TB read from disk, 41% cache hit,
--                                 37.7k calls (every 5 min), ~122 MB/call
--   next-largest disk reader      ~0.13 TB (market_sold_sweep_background)
--
-- Cause: pg_net's net._http_response has NO index on `id` (only
-- `_http_response_created_idx` on `created`), so both joins below on
-- `resp.id = r.request_id` seq-scanned the whole table. The table is also
-- heavily bloated — measured 96 live rows in 128 MB — and pg_net's own TTL
-- prune (6 h) does not shrink it, so every run read ~115 MB of mostly-empty
-- pages off disk, twice. EXPLAIN (ANALYZE, BUFFERS) on prod:
--   unbounded join   680 ms   shared read=14752 hit=1747   (seq scan)
--   bounded join     1.3 ms   shared hit=319               (created index)
--
-- Fix: every row we can still match was created no earlier than the oldest
-- pending request (a response is written after its request is issued, on the
-- same DB clock), and pending requests are cleared after v_stale_after
-- (15 min), so `resp.created >= min(requested_at) - 1 min` bounds the scan to
-- the last ~20 minutes via the existing created index. The 1-minute slack only
-- widens the window. With nothing pending there is nothing to match or expire,
-- so the function returns before touching net._http_response at all.
--
-- Behaviour is otherwise identical: same error rows, same stale handling, same
-- clearing. We deliberately do NOT add an index to net._http_response — it is
-- owned by the pg_net extension (supabase_admin) and is recreated on extension
-- upgrades. A one-time `VACUUM FULL net._http_response;` reclaims the bloat
-- (docs/OPERATIONS.md), but this migration does not depend on it.

create or replace function public.check_cron_http_responses()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stale_after interval := interval '15 minutes';
  v_since       timestamptz;
begin
  select min(requested_at) - interval '1 minute'
    into v_since
    from private.cron_http_requests;

  -- Nothing pending: nothing to match, log, or expire.
  if v_since is null then
    return;
  end if;

  insert into public.cron_http_errors (job_name, request_id, url, status_code, response)
  select r.job_name, r.request_id, r.url, resp.status_code,
         case
           when resp.timed_out then 'request timed out'
           when resp.error_msg is not null then left(resp.error_msg, 500)
           else left(coalesce(resp.content, ''), 500)
         end
    from private.cron_http_requests r
    join net._http_response resp
      on resp.id = r.request_id
     and resp.created >= v_since
   where resp.timed_out
      or resp.status_code is null
      or resp.status_code < 200
      or resp.status_code >= 300;

  delete from private.cron_http_requests r
   using net._http_response resp
   where resp.id = r.request_id
     and resp.created >= v_since;

  insert into public.cron_http_errors (job_name, request_id, url, status_code, response)
  select job_name, request_id, url, null,
         format('no response received within %s (request may have been dropped, or pg_net already pruned the response)',
                v_stale_after)
    from private.cron_http_requests
   where requested_at < now() - v_stale_after;

  delete from private.cron_http_requests
   where requested_at < now() - v_stale_after;
end;
$$;

-- Invariant #9: internal SECURITY DEFINER functions are not API endpoints.
-- CREATE OR REPLACE keeps the existing ACL (revoked in 20260822000000); this
-- restates it so the migration is correct on its own.
revoke execute on function public.check_cron_http_responses() from public, anon, authenticated;
grant execute on function public.check_cron_http_responses() to service_role;
