-- ---------------------------------------------------------------------------
-- Digest-half verification for migration 20261027000000 (failed-catalog-group
-- acknowledgement). Companion to tcgcsvFailedGroupsAck.integration.test.ts,
-- which covers everything the Jest/supabase-js client can reach.
--
-- Why this is a psql script and not a Jest case:
--   run_data_health_digest(boolean) is EXECUTE-revoked from public, anon and
--   authenticated and was never granted to service_role (invariant #9 — it is
--   cron-only). Measured: `set local role service_role; select
--   public.run_data_health_digest(false)` → "permission denied for function
--   run_data_health_digest". Granting it so a test could call it would be a
--   real weakening of that posture, so the digest half is verified as postgres
--   instead.
--
-- The whole script runs inside ONE transaction that ends in ROLLBACK: it
-- seeds users and failed groups, exercises the ack, and leaves nothing behind
-- (including the data_health_digest row each digest call writes).
--
-- Run (migration already applied — `supabase migration up`):
--   docker exec -i supabase_db_<project> psql -U postgres -d postgres \
--     < __tests__/integration/tcgcsvFailedGroupsAck.digest.sql
--
-- Expected: step 1 unacked=1/acked=0/warn=t, step 2 unacked=0/acked=1/warn=f,
-- step 3 (error changed) unacked=1/acked=0/warn=t, step 4 un-ack → unacked=1,
-- step 5 the sample lists the UNacknowledged group first and labels each row.
-- ---------------------------------------------------------------------------

begin;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                        email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '11111111-1111-1111-1111-111111111111',
        'authenticated', 'authenticated', 'ack-digest-check@example.com', 'x',
        now(), now(), now());
insert into public.profiles (id, email, is_operator)
values ('11111111-1111-1111-1111-111111111111', 'ack-digest-check@example.com', true)
on conflict (id) do update set is_operator = true;

insert into public.tcgcsv_ingest_failed_groups
  (group_id, name, ingest_run_date, attempts, max_attempts, last_attempt_at, last_error)
values (-999001, 'ACK DIGEST CHECK', current_date, 1, 3, now(), 'plausibility: refused');

\echo '=== 1. seeded, unacknowledged: counted + WARN raised ==='
select (d->'metrics'->>'catalog_failed_groups')              as unacked,
       (d->'metrics'->>'catalog_failed_groups_acknowledged') as acked,
       exists (select 1 from jsonb_array_elements(d->'issues') i
                where i->>'code' = 'catalog_failed_groups')  as warn,
       (select i->>'detail' from jsonb_array_elements(d->'issues') i
         where i->>'code' = 'catalog_failed_groups')         as detail
  from (select public.run_data_health_digest(false) as d) t;

\echo '=== 2. acknowledged by an operator: uncounted, WARN gone, still listed ==='
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select public.acknowledge_failed_catalog_group(-999001, 'known benign: set dropped by tcgcsv');
reset role;
reset request.jwt.claims;
select (d->'metrics'->>'catalog_failed_groups')              as unacked,
       (d->'metrics'->>'catalog_failed_groups_acknowledged') as acked,
       exists (select 1 from jsonb_array_elements(d->'issues') i
                where i->>'code' = 'catalog_failed_groups')  as warn,
       d->'metrics'->'catalog_failed_groups_sample'          as sample
  from (select public.run_data_health_digest(false) as d) t;

\echo '=== 3. the error changes: the pin expires and the row re-warns ==='
update public.tcgcsv_ingest_failed_groups
   set last_error = 'group_-999001_prices_fetch: 502', last_attempt_at = now()
 where group_id = -999001;
select (d->'metrics'->>'catalog_failed_groups')              as unacked,
       (d->'metrics'->>'catalog_failed_groups_acknowledged') as acked,
       exists (select 1 from jsonb_array_elements(d->'issues') i
                where i->>'code' = 'catalog_failed_groups')  as warn
  from (select public.run_data_health_digest(false) as d) t;

\echo '=== 4. un-ack restores the count ==='
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select public.acknowledge_failed_catalog_group(-999001);
select public.unacknowledge_failed_catalog_group(-999001);
reset role;
reset request.jwt.claims;
select (d->'metrics'->>'catalog_failed_groups')              as unacked,
       (d->'metrics'->>'catalog_failed_groups_acknowledged') as acked
  from (select public.run_data_health_digest(false) as d) t;

\echo '=== 5. sample: unacknowledged rows first, each labelled ==='
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select public.acknowledge_failed_catalog_group(-999001);
reset role;
reset request.jwt.claims;
insert into public.tcgcsv_ingest_failed_groups
  (group_id, name, ingest_run_date, attempts, max_attempts, last_attempt_at, last_error)
values (-999002, 'NEWER UNACKED', current_date, 1, 3, now() + interval '1 hour', 'shape_mismatch');
select jsonb_pretty(d->'metrics'->'catalog_failed_groups_sample')  as sample,
       (d->'metrics'->>'catalog_failed_groups')                    as unacked,
       (d->'metrics'->>'catalog_failed_groups_acknowledged')       as acked
  from (select public.run_data_health_digest(false) as d) t;

rollback;
