// DB-backed test for 20261077000000_sold_capacity_rotation.sql (data-audit
// PR 6): the PriceCharting 3-day rotation, sweep Part C (non-primary
// finishes), the priced-cold pull-in, the priority-30 queue cleanup, the
// ppt_lookup_misses "empty" columns, the tranche cron split and the
// invariant-#9 grants.
//
// How: seeds rows, runs the migration file's SQL VERBATIM (it is re-runnable),
// exercises the functions, reads the outcome back as JSON, then ROLLS BACK —
// one psql session inside the local Supabase db container, same idiom as
// pricechartingCleanup.integration.test.ts. Nothing persists. Assertions are
// scoped to the seeded ids; the local DB's real rows are present but ignored.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- soldCapacityRotation
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping soldCapacityRotation.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION = join(
  __dirname,
  "../../supabase/migrations/20261077000000_sold_capacity_rotation.sql",
);

const id = (n: number) => `00000000-0000-4000-8077-${String(n).padStart(12, "0")}`;

// Per-finish TCG detail: Normal + Holofoil priced => active [Normal, Holo],
// SQL primary = Normal, PriceCharting target = Holo.
const NORMAL_HOLO = `'{"Normal":{"market_cents":800},"Holofoil":{"market_cents":1500}}'::jsonb`;

const CARDS: Array<{ n: number; key: string; number: string; cents: number | null; prices: string }> = [
  { n: 1, key: "pc_sealed_no_json", number: "", cents: null, prices: "null" },
  { n: 2, key: "pc_fresh", number: "PR6-2", cents: 1500, prices: NORMAL_HOLO },
  { n: 3, key: "pc_2d", number: "PR6-3", cents: 1500, prices: NORMAL_HOLO },
  { n: 4, key: "pc_2_6d", number: "PR6-4", cents: 1500, prices: NORMAL_HOLO },
  { n: 5, key: "pc_missing", number: "PR6-5", cents: 1500, prices: NORMAL_HOLO },
  { n: 6, key: "pc_cheap_single", number: "PR6-6", cents: 300, prices: NORMAL_HOLO },
  { n: 7, key: "pc_negative_cache", number: "PR6-7", cents: 1500, prices: NORMAL_HOLO },
  { n: 10, key: "c_nonprimary_stale", number: "PR6-10", cents: 1500, prices: NORMAL_HOLO },
  { n: 11, key: "c_nonprimary_recent", number: "PR6-11", cents: 1500, prices: NORMAL_HOLO },
  { n: 12, key: "c_nonprimary_unpriced", number: "PR6-12", cents: 1500, prices: NORMAL_HOLO },
  { n: 13, key: "c_primary_stale", number: "PR6-13", cents: 1500, prices: NORMAL_HOLO },
  { n: 20, key: "b_priced_recent", number: "PR6-20", cents: 1500, prices: NORMAL_HOLO },
  { n: 21, key: "b_priced_overdue", number: "PR6-21", cents: 1500, prices: NORMAL_HOLO },
  { n: 22, key: "b_unpriced", number: "PR6-22", cents: 1500, prices: NORMAL_HOLO },
  { n: 23, key: "b_dormant", number: "PR6-23", cents: 1500, prices: NORMAL_HOLO },
  { n: 24, key: "b_warm", number: "PR6-24", cents: 1500, prices: NORMAL_HOLO },
  { n: 30, key: "q_fresh", number: "PR6-30", cents: 1500, prices: NORMAL_HOLO },
  { n: 31, key: "q_stale", number: "PR6-31", cents: 1500, prices: NORMAL_HOLO },
  { n: 32, key: "q_sealed_holo", number: "", cents: null, prices: "null" },
  { n: 33, key: "q_fresh_leased", number: "PR6-33", cents: 1500, prices: NORMAL_HOLO },
  { n: 40, key: "ppt_empty_only", number: "PR6-40", cents: 1500, prices: NORMAL_HOLO },
];

const cardId = (key: string) => id(CARDS.find((c) => c.key === key)!.n);

function seedSql(): string {
  const out: string[] = [];
  for (const c of CARDS) {
    out.push(
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish)
       values ('${id(c.n)}', 'PR6 ${c.key}', ${c.number ? `'${c.number}'` : "null"}, 'PR6 Test Set', 'PR6 Test Series', ${991_000_000 + c.n}, ${c.cents ?? "null"}, ${c.prices});`,
    );
  }
  const map = (key: string, pcId: string | null) =>
    out.push(
      `insert into public.pokemon_card_pricecharting_id (pokemon_card_image_id, pricecharting_id) values ('${cardId(key)}', ${pcId ? `'${pcId}'` : "null"});`,
    );
  const comp = (key: string, finish: string, cents: number | null, checkedAgo: string) =>
    out.push(
      `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source, updated_at, last_checked_at)
       values ('${cardId(key)}', '${finish}', 'PR6 ${key}', ${cents ?? "null"}, ${cents == null ? 0 : "null"}, ${cents == null ? "null" : "'pricecharting'"}, now() - interval '${checkedAgo}', now() - interval '${checkedAgo}');`,
    );
  const refresh = (key: string, lastAgo: string, intervalDays: number) =>
    out.push(
      `insert into public.pokemon_card_market_refresh (pokemon_card_image_id, last_sold_ingest_at, next_sold_refresh_at)
       values ('${cardId(key)}', now() - interval '${lastAgo}', now() - interval '${lastAgo}' + interval '${intervalDays} days')
       on conflict (pokemon_card_image_id) do update set last_sold_ingest_at = excluded.last_sold_ingest_at, next_sold_refresh_at = excluded.next_sold_refresh_at;`,
    );

  // --- PriceCharting rotation ---
  map("pc_sealed_no_json", "pc-1");
  map("pc_fresh", "pc-2");
  comp("pc_fresh", "Holo", 1400, "1 hour");
  map("pc_2d", "pc-3");
  comp("pc_2d", "Holo", 1400, "2 days");
  map("pc_2_6d", "pc-4");
  comp("pc_2_6d", "Holo", 1400, "2 days 14 hours");
  map("pc_missing", "pc-5");
  map("pc_cheap_single", "pc-6");
  map("pc_negative_cache", null);

  // --- Part C (non-primary) ---  keep them out of Part B with a future refresh.
  for (const k of ["c_nonprimary_stale", "c_nonprimary_recent", "c_nonprimary_unpriced", "c_primary_stale"]) {
    refresh(k, "1 day", 21);
  }
  comp("c_nonprimary_stale", "Holo", 1400, "9000 days");
  comp("c_nonprimary_recent", "Holo", 1400, "10 days");
  comp("c_nonprimary_unpriced", "Holo", null, "8999 days");
  comp("c_primary_stale", "Normal", 700, "8998 days");

  // --- Fix B pull-in (seeded before the migration runs) ---
  refresh("b_priced_recent", "5 days", 30);
  comp("b_priced_recent", "Normal", 700, "5 days");
  refresh("b_priced_overdue", "25 days", 30);
  comp("b_priced_overdue", "Normal", 700, "25 days");
  refresh("b_unpriced", "5 days", 30);
  comp("b_unpriced", "Normal", null, "5 days");
  refresh("b_dormant", "5 days", 365);
  comp("b_dormant", "Normal", 700, "5 days");
  refresh("b_warm", "5 days", 7);
  comp("b_warm", "Normal", 700, "5 days");

  // --- priority-30 queue cleanup (seeded before the migration runs) ---
  comp("q_fresh", "Holo", 1400, "1 day");
  comp("q_stale", "Holo", 1400, "10 days");
  comp("q_fresh_leased", "Holo", 1400, "1 day");
  out.push(
    `insert into public.market_sold_finish_queue (pokemon_card_image_id, card_type, priority, enqueued_at) values
       ('${cardId("q_fresh")}', 'Holo', 30, now()),
       ('${cardId("q_stale")}', 'Holo', 30, now()),
       ('${cardId("q_sealed_holo")}', 'Holo', 30, now());
     insert into public.market_sold_finish_queue (pokemon_card_image_id, card_type, priority, enqueued_at, lease_until) values
       ('${cardId("q_fresh_leased")}', 'Holo', 30, now(), now() + interval '4 minutes');`,
  );
  return out.join("\n");
}

type Result = {
  queue: Array<{ key: string; card_type: string; priority: number; enq_us: number }>;
  refresh: Array<{ key: string; next_days: number; last_days: number }>;
  cron: Array<{ jobname: string; schedule: string; command: string }>;
  acl: Array<{ fn: string; acl: string }>;
  ppt_empty_row: { last_miss_at: string | null; misses: number; last_empty_at: string | null; empties: number };
  ppt_both_null_rejected: boolean;
  queue_after_cleanup: string[];
};

function run(): Result {
  const keyValues = CARDS.map((c) => `('${id(c.n)}'::uuid, '${c.key}')`).join(",");
  const sql = `
\\set ON_ERROR_STOP 1
begin;
${seedSql()}
${readFileSync(MIGRATION, "utf8")}
create temp table pr6_keys(id uuid, key text);
insert into pr6_keys values ${keyValues};
create temp table pr6_after_cleanup as
  select k.key from public.market_sold_finish_queue q join pr6_keys k on k.id = q.pokemon_card_image_id;
create temp table pr6_refresh as
  select k.key,
         extract(epoch from r.next_sold_refresh_at - now()) / 86400 as next_days,
         extract(epoch from now() - r.last_sold_ingest_at) / 86400 as last_days
    from public.pokemon_card_market_refresh r join pr6_keys k on k.id = r.pokemon_card_image_id;
-- start the queue-shape checks from a clean slate for the seeded cards
delete from public.market_sold_finish_queue where pokemon_card_image_id in (select id from pr6_keys);
select public.market_sold_enqueue_pricecharting_mapped();
select public.market_sold_sweep_background(0, 0, 1000);
-- ppt_lookup_misses: an empty-only row, and a row with no outcome at all
insert into public.ppt_lookup_misses (pokemon_card_image_id, last_empty_at, empties)
  values ('${cardId("ppt_empty_only")}', now(), 1);
create temp table pr6_ck(rejected boolean);
do $$ begin
  begin
    insert into public.ppt_lookup_misses (pokemon_card_image_id) values ('${cardId("pc_fresh")}');
    insert into pr6_ck values (false);
  exception when check_violation then
    insert into pr6_ck values (true);
  end;
end $$;
select 'RESULT:' || json_build_object(
  'queue', (select coalesce(json_agg(json_build_object('key', k.key, 'card_type', q.card_type, 'priority', q.priority,
             'enq_us', extract(epoch from q.enqueued_at) * 1e6) order by q.enqueued_at), '[]'::json)
              from public.market_sold_finish_queue q join pr6_keys k on k.id = q.pokemon_card_image_id),
  'refresh', (select json_agg(row_to_json(r)) from pr6_refresh r),
  'cron', (select json_agg(json_build_object('jobname', jobname, 'schedule', schedule, 'command', command))
             from cron.job where jobname like 'sold-comps-ppt-tranche%'),
  'acl', (select json_agg(json_build_object('fn', p.oid::regprocedure::text, 'acl', p.proacl::text))
            from pg_proc p where p.proname in ('market_sold_sweep_background', 'market_sold_enqueue_pricecharting_mapped')),
  'ppt_empty_row', (select row_to_json(m) from (select last_miss_at, misses, last_empty_at, empties
            from public.ppt_lookup_misses where pokemon_card_image_id = '${cardId("ppt_empty_only")}') m),
  'ppt_both_null_rejected', (select rejected from pr6_ck),
  'queue_after_cleanup', (select coalesce(json_agg(key), '[]'::json) from pr6_after_cleanup)
)::text;
rollback;
`;
  let stdout: string;
  try {
    stdout = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${(err.stdout ?? "").slice(-2000)}`);
  }
  const line = stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  if (!line) throw new Error(`no RESULT line in psql output:\n${stdout.slice(-2000)}`);
  return JSON.parse(line.slice("RESULT:".length)) as Result;
}

describeIfEnabled("20261077000000 sold capacity rotation (integration)", () => {
  let r: Result;
  beforeAll(() => {
    r = run();
  });

  const queued = (key: string) => r.queue.filter((q) => q.key === key);
  const refreshOf = (key: string) => {
    const row = r.refresh.find((x) => x.key === key);
    if (!row) throw new Error(`no refresh row for ${key}`);
    return row;
  };

  describe("market_sold_enqueue_pricecharting_mapped (3-day rotation)", () => {
    it("enqueues a sealed product on Normal only, never the Holo fallback", () => {
      expect(queued("pc_sealed_no_json").map((q) => [q.card_type, q.priority])).toEqual([["Normal", 30]]);
    });
    it("skips a card whose target comp was checked within 2.5 days", () => {
      expect(queued("pc_fresh")).toEqual([]);
      expect(queued("pc_2d")).toEqual([]);
    });
    it("enqueues a target comp older than 2.5 days on the PC target finish (Holo)", () => {
      expect(queued("pc_2_6d").map((q) => q.card_type)).toEqual(["Holo"]);
    });
    it("enqueues a mapped card with no target comp, ahead of a stale one (stalest first at dequeue)", () => {
      const missing = queued("pc_missing");
      const stale = queued("pc_2_6d");
      expect(missing.map((q) => q.card_type)).toEqual(["Holo"]);
      expect(missing[0].enq_us).toBeLessThan(stale[0].enq_us);
    });
    it("keeps the singles price floor and the negative cache", () => {
      expect(queued("pc_cheap_single")).toEqual([]);
      expect(queued("pc_negative_cache")).toEqual([]);
    });
  });

  describe("market_sold_sweep_background Part C (non-primary finishes)", () => {
    it("enqueues a stale priced non-primary finish at priority 35", () => {
      expect(queued("c_nonprimary_stale").map((q) => [q.card_type, q.priority])).toEqual([["Holo", 35]]);
    });
    it("skips a recent one, an unpriced placeholder, and the primary finish", () => {
      expect(queued("c_nonprimary_recent")).toEqual([]);
      expect(queued("c_nonprimary_unpriced")).toEqual([]);
      expect(queued("c_primary_stale")).toEqual([]);
    });
  });

  describe("fix B one-off pull-in", () => {
    it("pulls a priced cold row in to last pass + 21 d", () => {
      const b = refreshOf("b_priced_recent");
      expect(b.next_days).toBeCloseTo(21 - b.last_days, 3);
    });
    it("spreads an overdue priced cold row over the next 3 days", () => {
      const b = refreshOf("b_priced_overdue");
      expect(b.next_days).toBeGreaterThanOrEqual(0);
      expect(b.next_days).toBeLessThanOrEqual(3);
    });
    it("leaves unpriced cold, dormant and warm rows alone", () => {
      expect(refreshOf("b_unpriced").next_days).toBeCloseTo(25, 3);
      expect(refreshOf("b_dormant").next_days).toBeCloseTo(360, 3);
      expect(refreshOf("b_warm").next_days).toBeCloseTo(2, 3);
    });
  });

  it("drops unleased priority-30 rows with a fresh comp or a sealed non-Normal finish, keeps the rest", () => {
    expect(r.queue_after_cleanup.sort()).toEqual(["q_fresh_leased", "q_stale"]);
  });

  it("splits the PPT tranche into 4 x 25 at :05/:20/:35/:50", () => {
    const jobs = [...r.cron].sort((a, b) => a.jobname.localeCompare(b.jobname));
    expect(jobs.map((j) => [j.jobname, j.schedule])).toEqual([
      ["sold-comps-ppt-tranche-05", "5 * * * *"],
      ["sold-comps-ppt-tranche-20", "20 * * * *"],
      ["sold-comps-ppt-tranche-35", "35 * * * *"],
      ["sold-comps-ppt-tranche-50", "50 * * * *"],
    ]);
    for (const j of jobs) expect(j.command).toContain("market_sold_sweep_background(0, 25, 2)");
  });

  it("keeps both functions service_role-only (invariant #9), with no stale overloads", () => {
    expect(r.acl.map((a) => a.fn).sort()).toEqual([
      "market_sold_enqueue_pricecharting_mapped(integer,integer,integer,integer)",
      "market_sold_sweep_background(integer,integer,integer)",
    ]);
    for (const a of r.acl) {
      expect(a.acl).toContain("service_role=X");
      expect(a.acl).not.toMatch(/(^|[{,])(anon|authenticated)?=X/);
    }
  });

  it("stores an empty-only ppt_lookup_misses row without fabricating a miss, and refuses a row with no outcome", () => {
    expect(r.ppt_empty_row.last_miss_at).toBeNull();
    expect(r.ppt_empty_row.misses).toBe(0);
    expect(r.ppt_empty_row.last_empty_at).not.toBeNull();
    expect(r.ppt_empty_row.empties).toBe(1);
    expect(r.ppt_both_null_rejected).toBe(true);
  });
});
