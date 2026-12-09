// DB-backed test for 20261107000000_digest_launch_week_baselines.sql
// (price-discovery PR 8, plan B.7, gate 8.1).
//
// What this protects
// ------------------
//   1. run_data_health_digest(): outlier_count EXCLUDES unacknowledged
//      outliers in presale / launch week (so a new set cannot trip the
//      outlier_growth WARN) and reports them as outliers_launch_week; an
//      undated card (NULL phase) stays IN outlier_count; outliers_acknowledged
//      is unchanged (all phases); outlier_growth still fires on settled growth.
//      Day-8 rebase: outliers that were launch week at the previous digest's
//      run date and are not today rebase yesterday's count
//      (outliers_left_launch_week), so they do not read as growth.
//   2. guard_rejections_24h stays the total; guard_rejections_24h_launch_week
//      is the subset whose card was in presale / launch week on the
//      rejection's UTC date.
//   3. admin_sold_guard_rejection_summary.launch_week_24h/_7d/_30d and
//      admin_sold_guard_rejection_daily.launch_week_count — appended columns,
//      phase as of the rejection's UTC date (a rejection on day 6 of a set now
//      on day 9 still counts as launch week).
//   4. The qty_delta_stalled detail estimates 12 poll ticks/day (was 6).
//
// How: like soldSourceSilentDigest, the digest is EXECUTE-revoked from every
// API role (invariant #9), so each scenario is ONE psql transaction as
// postgres: run the digest (baseline), seed, run it again, print both as
// JSON, ROLLBACK (the data_health_digest row goes too). Assertions are deltas
// between the two runs, so whatever the local DB already holds cancels out.
// Within a transaction now() and current_date are fixed, so no scenario can
// straddle UTC midnight.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js digestLaunchWeek
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping digestLaunchWeek.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const SET = "PR8 Digest LW Set"; // unique: no set_release_date_override row matches

type Digest = {
  issues: { severity: string; code: string; detail: string }[];
  metrics: Record<string, unknown>;
};

function psql(sql: string): Record<string, string> {
  let stdout: string;
  try {
    stdout = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
  const out: Record<string, string> = {};
  for (const line of stdout.split("\n")) {
    const m = /^([A-Z0-9_]+):(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** Card id `n` in this suite's namespace. */
const card = (n: number) => `00000000-0000-4000-8107-${String(n).padStart(12, "0")}`;

/**
 * A card with a $10 Normal market. `release` is days from current_date
 * (negative = released in the past), or null for an undated card.
 */
const insertCard = (n: number, release: number | null) =>
  `insert into public.pokemon_card_images
     (id, name, card_number, card_set, series, rarity, tcgplayer_product_id,
      tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date)
   values ('${card(n)}', 'PR8 LW Card ${n}', '${800 + n}/999', '${SET}', 'PR8 LW Series', 'Rare',
           ${991_070_000 + n}, 1000, '{"Normal":{"market_cents":1000}}'::jsonb,
           ${release == null ? "null" : `current_date + ${release}`});`;

/** A $100 comp on a $10 card: ratio 10, outside [0.25, 4] — an outlier. */
const insertOutlierComp = (n: number) =>
  `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
   values ('${card(n)}', 'Normal', 'PR8 outlier', 10000, 40, 'pricecharting');`;

const ackOutlier = (n: number) =>
  `insert into public.sold_comp_reviews (pokemon_card_image_id, card_type, verdict, reviewed_average_price_cents, reviewed_source)
   values ('${card(n)}', 'Normal', 'confirmed_correct', 10000, 'pricecharting');`;

/** Today, between UTC midnight and now(): always today AND inside the 24 h window. */
const T_TODAY = "(date_trunc('day', now()) + (now() - date_trunc('day', now())) / 2)";
/** Noon UTC `k` days ago (k >= 2 is always > 24 h ago). */
const tDaysAgo = (k: number) => `((current_date - ${k})::timestamptz + interval '12 hours')`;

const insertRejection = (n: number, at: string) =>
  `insert into public.sold_comp_guard_rejections
     (pokemon_card_image_id, card_type, source, rejected_average_cents, sample_size, baseline_market_cents, rejected_at)
   values ('${card(n)}', 'Normal', 'browse_estimate', 10000, 25, 1000, ${at});`;

const digestLine = (tag: string) => `select '${tag}:' || public.run_data_health_digest(false)::text;`;

const txn = (body: string[]) => ["\\set ON_ERROR_STOP 1", "begin;", ...body, "rollback;"].join("\n");

const num = (d: Digest, k: string) => Number(d.metrics[k]);

describeIfEnabled("digest + guard stats launch-week baselines (20261107000000, integration)", () => {
  describe("outlier_count excludes launch week (plan B.7 test)", () => {
    let a: Digest;
    let b: Digest;
    let viewRows: number;
    beforeAll(() => {
      const out = psql(
        txn([
          digestLine("D1"),
          insertCard(1, -200), // settled
          insertCard(2, -3), //   launch week, day 3
          insertCard(3, 0), //    launch week, release day
          insertCard(4, 5), //    presale
          insertCard(5, -2), //   launch week, ACKNOWLEDGED
          ...[1, 2, 3, 4, 5].map(insertOutlierComp),
          ackOutlier(5),
          digestLine("D2"),
          "select 'VIEWROWS:' || count(*) from public.admin_sold_comp_outliers;",
        ]),
      );
      a = JSON.parse(out.D1) as Digest;
      b = JSON.parse(out.D2) as Digest;
      viewRows = Number(out.VIEWROWS);
    });

    it("outlier_count moves by exactly the one settled outlier", () => {
      expect(num(b, "outlier_count") - num(a, "outlier_count")).toBe(1);
    });

    it("outliers_launch_week counts the three unacknowledged presale / launch-week outliers", () => {
      expect(num(b, "outliers_launch_week") - num(a, "outliers_launch_week")).toBe(3);
    });

    it("outliers_acknowledged is unchanged in meaning: the acked launch-week outlier lands there, not in either other bucket", () => {
      expect(num(b, "outliers_acknowledged") - num(a, "outliers_acknowledged")).toBe(1);
    });

    it("the three buckets partition every row of admin_sold_comp_outliers (nothing dropped)", () => {
      expect(
        num(b, "outlier_count") + num(b, "outliers_launch_week") + num(b, "outliers_acknowledged"),
      ).toBe(viewRows);
    });
  });

  describe("NULL-safety: an undated card stays IN outlier_count", () => {
    let a: Digest;
    let b: Digest;
    let phases: string;
    beforeAll(() => {
      const out = psql(
        txn([
          digestLine("D1"),
          insertCard(11, null), // no release date: phase NULL
          insertCard(12, -20), //  discovery (day 20)
          insertOutlierComp(11),
          insertOutlierComp(12),
          digestLine("D2"),
          `select 'PHASES:' || string_agg(coalesce(price_discovery_phase, 'NULL'), ',' order by card_name)
             from public.admin_sold_comp_outliers where card_set = '${SET}';`,
        ]),
      );
      a = JSON.parse(out.D1) as Digest;
      b = JSON.parse(out.D2) as Digest;
      phases = out.PHASES;
    });

    it("the view carries NULL for the undated card and discovery for day 20", () => {
      expect(phases).toBe("NULL,discovery");
    });

    it("both count toward outlier_count; neither toward outliers_launch_week", () => {
      expect(num(b, "outlier_count") - num(a, "outlier_count")).toBe(2);
      expect(num(b, "outliers_launch_week") - num(a, "outliers_launch_week")).toBe(0);
    });
  });

  describe("outlier_growth: a launch-week burst does not trip it; settled growth still does", () => {
    let burst: Digest;
    let settled: Digest;
    let base: Digest;
    beforeAll(() => {
      const out = psql(
        txn([
          "create temp table pr8_base as select public.run_data_health_digest(false) as d;",
          "select 'D1:' || d::text from pr8_base;",
          // Yesterday's digest row carries today's baseline outlier_count, so
          // growth = exactly what this scenario seeds.
          `insert into public.data_health_digest (day_utc, ran_at, healthy, issue_count, issues, metrics)
           select current_date - 1, now() - interval '1 day', true, 0, '[]'::jsonb,
                  jsonb_build_object('outlier_count', (d -> 'metrics' -> 'outlier_count'))
             from pr8_base
           on conflict (day_utc) do update set metrics = excluded.metrics;`,
          // Seven launch-week outliers: +7 would trip "> 5" if counted.
          ...[21, 22, 23, 24, 25, 26, 27].map((n, i) => insertCard(n, -i)),
          ...[21, 22, 23, 24, 25, 26, 27].map(insertOutlierComp),
          digestLine("D2"),
          // Then six settled outliers: +6 must trip it.
          ...[31, 32, 33, 34, 35, 36].map((n) => insertCard(n, -365)),
          ...[31, 32, 33, 34, 35, 36].map(insertOutlierComp),
          digestLine("D3"),
        ]),
      );
      base = JSON.parse(out.D1) as Digest;
      burst = JSON.parse(out.D2) as Digest;
      settled = JSON.parse(out.D3) as Digest;
    });

    it("seven launch-week outliers: no outlier_growth, all seven in outliers_launch_week", () => {
      expect(burst.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(0);
      expect(num(burst, "outliers_launch_week") - num(base, "outliers_launch_week")).toBe(7);
      expect(num(burst, "outlier_count")).toBe(num(base, "outlier_count"));
    });

    it("six settled outliers still WARN outlier_growth", () => {
      const w = settled.issues.filter((i) => i.code === "outlier_growth");
      expect(w).toHaveLength(1);
      expect(w[0].severity).toBe("warn");
      expect(num(settled, "outlier_count") - num(base, "outlier_count")).toBe(6);
    });
  });

  describe("guard rejections: digest metric + Admin views (phase as of the rejection date)", () => {
    type Summary = Record<string, number>;
    type Daily = { day: string; count: number; launch_week_count: number }[];
    let a: Digest;
    let b: Digest;
    let s1: Summary;
    let s2: Summary;
    let daily1: Daily;
    let daily2: Daily;
    let dates: Record<string, string>;
    beforeAll(() => {
      const viewSql = (tag: string) => [
        `select '${tag}S:' || row_to_json(s)::text from public.admin_sold_guard_rejection_summary s;`,
        `select '${tag}DAILY:' || json_agg(d)::jsonb::text from public.admin_sold_guard_rejection_daily d;`,
      ];
      const out = psql(
        txn([
          digestLine("D1"),
          ...viewSql("V1"),
          insertCard(41, -2), //   launch week now (day 2)
          insertCard(42, 3), //    presale
          insertCard(43, -200), // settled
          insertCard(44, null), // undated
          insertCard(45, -9), //   discovery now (day 9); was launch week 3 days ago (day 6)
          insertCard(46, -20), //  discovery now (day 20); was launch week 13 days ago (day 7)
          insertRejection(41, T_TODAY),
          insertRejection(41, T_TODAY),
          insertRejection(41, tDaysAgo(2)), // day 0: launch week, > 24 h ago
          insertRejection(42, T_TODAY),
          insertRejection(43, T_TODAY),
          insertRejection(44, T_TODAY),
          insertRejection(45, T_TODAY), //     day 9: NOT launch week
          insertRejection(45, tDaysAgo(3)), // day 6: launch week AT REJECTION
          insertRejection(46, tDaysAgo(13)), // day 7: launch week AT REJECTION
          digestLine("D2"),
          ...viewSql("V2"),
          "select 'TODAY:' || current_date;",
          "select 'DAY2:' || (current_date - 2);",
          "select 'DAY3:' || (current_date - 3);",
          "select 'DAY13:' || (current_date - 13);",
        ]),
      );
      a = JSON.parse(out.D1) as Digest;
      b = JSON.parse(out.D2) as Digest;
      s1 = JSON.parse(out.V1S) as Summary;
      s2 = JSON.parse(out.V2S) as Summary;
      daily1 = JSON.parse(out.V1DAILY) as Daily;
      daily2 = JSON.parse(out.V2DAILY) as Daily;
      dates = { today: out.TODAY, day2: out.DAY2, day3: out.DAY3, day13: out.DAY13 };
    });

    it("guard_rejections_24h stays the total (all six 24 h rows, any phase)", () => {
      expect(num(b, "guard_rejections_24h") - num(a, "guard_rejections_24h")).toBe(6);
    });

    it("guard_rejections_24h_launch_week = the presale + launch-week subset (3), undated/settled/day-9 excluded", () => {
      expect(num(b, "guard_rejections_24h_launch_week") - num(a, "guard_rejections_24h_launch_week")).toBe(3);
    });

    it("summary: totals unchanged in meaning, launch_week_24h/_7d/_30d are subsets as of the rejection date", () => {
      const d = (k: string) => Number(s2[k]) - Number(s1[k]);
      expect(d("total_24h")).toBe(6);
      expect(d("total_30d")).toBe(9);
      expect(d("launch_week_24h")).toBe(3);
      // + card 41 day 0 (2 d ago) + card 45 day 6 (3 d ago)
      expect(d("launch_week_7d")).toBe(5);
      // + card 46 day 7 (13 d ago)
      expect(d("launch_week_30d")).toBe(6);
    });

    it("daily: launch_week_count per UTC day, as of that day", () => {
      const at = (rows: Daily, day: string) => rows.find((r) => r.day === day)!;
      const delta = (day: string, k: "count" | "launch_week_count") =>
        Number(at(daily2, day)[k]) - Number(at(daily1, day)[k]);
      expect(daily2).toHaveLength(14); // gap-filled row set unchanged
      expect(delta(dates.today, "count")).toBe(6);
      expect(delta(dates.today, "launch_week_count")).toBe(3);
      expect(delta(dates.day2, "launch_week_count")).toBe(1);
      expect(delta(dates.day3, "launch_week_count")).toBe(1);
      expect(delta(dates.day13, "launch_week_count")).toBe(1);
    });
  });

  describe("day-8 rebase: outliers returning from launch week are not growth", () => {
    // Previous digest ran yesterday (UTC); the set released 8 days ago, so it
    // was on day 7 (launch week) at that run and is on day 8 (discovery) now.
    const prevRow = (outlierCountFrom: string) =>
      `insert into public.data_health_digest (day_utc, ran_at, healthy, issue_count, issues, metrics)
       select current_date - 1, (current_date - 1)::timestamptz + interval '13 hours', true, 0, '[]'::jsonb,
              jsonb_build_object('outlier_count', (${outlierCountFrom}))
       on conflict (day_utc) do update set ran_at = excluded.ran_at, metrics = excluded.metrics;`;
    const day8 = [61, 62, 63, 64, 65, 66];
    const fresh = [71, 72, 73, 74, 75, 76];
    let base: Digest;
    let day8Run: Digest;
    let control: Digest;
    let noPrev: Digest;
    beforeAll(() => {
      const out = psql(
        txn([
          "create temp table pr8_d1 as select public.run_data_health_digest(false) as d;",
          // Yesterday's outlier_count = today's baseline, so any WARN is growth seeded here.
          prevRow("select d -> 'metrics' -> 'outlier_count' from pr8_d1"),
          digestLine("BASE"),
          ...day8.map((n) => insertCard(n, -8)),
          ...day8.map(insertOutlierComp),
          digestLine("DAY8"),
          // Control: six genuinely new settled outliers on top still WARN.
          ...fresh.map((n) => insertCard(n, -365)),
          ...fresh.map(insertOutlierComp),
          digestLine("CONTROL"),
        ]),
      );
      base = JSON.parse(out.BASE) as Digest;
      day8Run = JSON.parse(out.DAY8) as Digest;
      control = JSON.parse(out.CONTROL) as Digest;
      const out2 = psql(
        txn([
          "delete from public.data_health_digest where day_utc = current_date - 1;",
          ...day8.map((n) => insertCard(n, -8)),
          ...day8.map(insertOutlierComp),
          digestLine("NOPREV"),
        ]),
      );
      noPrev = JSON.parse(out2.NOPREV) as Digest;
    });

    it("six day-8 outliers re-enter outlier_count without tripping outlier_growth", () => {
      expect(day8Run.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(0);
      expect(num(day8Run, "outlier_count") - num(base, "outlier_count")).toBe(6);
      expect(num(day8Run, "outliers_launch_week") - num(base, "outliers_launch_week")).toBe(0);
    });

    it("outliers_left_launch_week reports the rebase (6)", () => {
      expect(num(day8Run, "outliers_left_launch_week") - num(base, "outliers_left_launch_week")).toBe(6);
    });

    it("control: six new settled outliers on top still WARN outlier_growth", () => {
      const w = control.issues.filter((i) => i.code === "outlier_growth");
      expect(w).toHaveLength(1);
      expect(num(control, "outlier_count") - num(day8Run, "outlier_count")).toBe(6);
    });

    it("no previous digest row: no error, outliers_left_launch_week = 0", () => {
      expect(num(noPrev, "outliers_left_launch_week")).toBe(0);
      expect(noPrev.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(0);
    });
  });

  describe("shape, posture and the x12 tick estimate", () => {
    let cols: Record<string, string>;
    let posture: string;
    let stalled: Digest;
    beforeAll(() => {
      const out = psql(
        txn([
          `select 'COLS_' || upper(replace(table_name, 'admin_sold_guard_rejection_', '')) || ':' ||
                  string_agg(column_name, ',' order by ordinal_position)
             from information_schema.columns
            where table_schema = 'public'
              and table_name in ('admin_sold_guard_rejection_summary', 'admin_sold_guard_rejection_daily',
                                 'admin_sold_guard_rejection_breakdown')
            group by table_name;`,
          `select 'POSTURE:' || concat_ws('|', p.prosecdef, array_to_string(p.proconfig, ';'),
                    pg_get_userbyid(p.proowner),
                    has_function_privilege('anon', p.oid, 'execute'),
                    has_function_privilege('authenticated', p.oid, 'execute'),
                    has_function_privilege('service_role', p.oid, 'execute'))
             from pg_proc p where p.oid = 'public.run_data_health_digest(boolean)'::regprocedure;`,
          // qty_delta_stalled: newest qty_delta exactly 4.0 days old -> ~48 ticks at 12/day.
          "delete from public.market_observed_sales;",
          insertCard(51, -400),
          `insert into public.market_observed_sales (pokemon_card_image_id, card_type, ebay_item_id, price_cents, method, observed_at)
           values ('${card(51)}', 'Normal', 'pr8-stalled', 1000, 'qty_delta', now() - interval '4 days');`,
          digestLine("STALLED"),
        ]),
      );
      cols = out;
      posture = out.POSTURE;
      stalled = JSON.parse(out.STALLED) as Digest;
    });

    it("summary and daily only APPEND columns; breakdown is untouched", () => {
      // 20261110000000 (sold-listing-identity) appends identity_insufficient_*
      // after this migration's columns — still append-only.
      expect(cols.COLS_SUMMARY.endsWith(
        ",rejection_rate_pct,launch_week_24h,launch_week_7d,launch_week_30d" +
          ",identity_insufficient_24h,identity_insufficient_7d,identity_insufficient_30d",
      )).toBe(true);
      expect(cols.COLS_SUMMARY.startsWith("total_30d,total_7d,total_24h,total_prev_7d,")).toBe(true);
      expect(cols.COLS_DAILY).toBe("day,count,launch_week_count,identity_insufficient_count");
      expect(cols.COLS_BREAKDOWN).toBe("dimension,label,count,dim_order");
    });

    it("the digest keeps SECURITY DEFINER, its settings, owner and cron-only EXECUTE (invariant #9)", () => {
      expect(posture).toBe("t|search_path=public;statement_timeout=10min|postgres|f|f|t");
    });

    it("qty_delta_stalled estimates 12 poll ticks per day", () => {
      const w = stalled.issues.filter((i) => i.code === "qty_delta_stalled");
      expect(w).toHaveLength(1);
      expect(w[0].detail).toContain("is 4.0 days old (~48 poll ticks");
    });
  });
});
