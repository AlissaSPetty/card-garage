// DB-backed test for 20261109000000_outlier_condition_gap.sql
// (outlier-condition-gap, operator decisions 2026-12-05).
//
// What this protects
// ------------------
//   1. public.sold_comp_likely_condition_gap() -- rule F -- against a case
//      table: the positive vintage case, and one negative per branch (side,
//      source, release year, card-level / inconsistent / single-listing
//      baseline, exclusive set, foreign console, each variant-marker family,
//      each product printing tag, a different card, no mapping), plus the
//      HGSS10/HGSS11 cracked-ice exemption and the Legends/Legend tolerance.
//      There is no TypeScript copy of this rule (see the migration header), so
//      this table is its only pin.
//   2. admin_sold_comp_outliers.likely_cause is appended (last column),
//      'condition_gap' / NULL, the row set is unchanged, and the facets view
//      gains a likely_cause dimension.
//   3. run_data_health_digest(): outlier_count excludes unacknowledged
//      condition-gap rows (outliers_condition_gap reports them, with their
//      keys); the four buckets partition the view; seven condition-gap rows do
//      not trip outlier_growth, six ordinary ones still do; the rebase --
//      rows in yesterday's outliers_condition_gap_keys that left the class
//      overnight (TCG detail went inconsistent) do not read as growth.
//
// How: one psql transaction per scenario as postgres, ROLLBACK at the end
// (the digest is EXECUTE-revoked from API roles, invariant #9). Digest
// assertions are deltas between two runs in the same transaction, so whatever
// the local DB already holds cancels out.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js outlierConditionGap
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping outlierConditionGap.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const SET = "OCG Vintage Set"; // unique: no set_release_date_override row matches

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

const lit = (v: string | number | null) =>
  v == null ? "null" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`;

// ---------------------------------------------------------------------------
// 1. Rule F case table
// ---------------------------------------------------------------------------

type FCase = {
  source: string;
  comp: number;
  baseline: number;
  baselineFinish: string;
  byFinish: Record<string, unknown> | null;
  name: string;
  set: string;
  cardType: string;
  release: string | null;
  matched: string | null;
  console: string | null;
};

const HOLO_OK = { Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 50000 } };
const BASE: FCase = {
  source: "pricecharting",
  comp: 3000, // 0.15x a $200 market
  baseline: 20000,
  baselineFinish: "Holofoil",
  byFinish: HOLO_OK,
  name: "Empoleon",
  set: "Diamond and Pearl",
  cardType: "Holo",
  release: "2007-05-23",
  matched: "Empoleon #4",
  console: "Pokemon Diamond & Pearl",
};

const CASES: Array<[string, Partial<FCase>, boolean]> = [
  ["base: clean vintage PriceCharting match below TCG", {}, true],
  ["2013 release still counts", { release: "2013-12-31" }, true],
  ["2014 release does not", { release: "2014-01-01" }, false],
  ["undated card does not", { release: null }, false],
  ["high side does not", { comp: 90000 }, false],
  ["not PriceCharting", { source: "browse_estimate" }, false],
  ["card-level baseline", { baselineFinish: "card_level" }, false],
  ["market below its own low", { byFinish: { Holofoil: { market_cents: 20000, low_cents: 25000, high_cents: 50000 } } }, false],
  ["market above its own high", { byFinish: { Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 15000 } } }, false],
  ["single listing low = high", { byFinish: { Holofoil: { market_cents: 20000, low_cents: 20000, high_cents: 20000 } } }, false],
  ["no low/high on the detail is fine", { byFinish: { Holofoil: { market_cents: 20000 } } }, true],
  ["exclusive-type set", { set: "Blister Exclusives" }, false],
  ["prize pack set", { set: "Prize Pack Series Cards" }, false],
  ["foreign console line", { console: "Pokemon Japanese Diamond & Pearl" }, false],
  ["cosmos missing from product", { name: "Empoleon (Cosmos Holo)" }, false],
  ["cosmos present in product", { name: "Empoleon (Cosmos Holo)", matched: "Empoleon [Cosmos Holo] #4" }, true],
  ["cracked ice missing", { name: "Empoleon (Cracked Ice Holo)" }, false],
  ["HGSS11 cracked ice exempt", { name: "Latios - HGSS11 (Cracked Ice Holo)", matched: "Latios #HGSS11" }, true],
  ["HGSS10 cracked ice exempt", { name: "Latias - HGSS10 (Cracked Ice Holo)", matched: "Latias #HGSS10" }, true],
  ["stamp missing", { name: "Empoleon (Stamped)" }, false],
  ["prerelease missing", { name: "Empoleon (Prerelease)" }, false],
  ["store exclusive missing", { name: "Empoleon (Toys R Us Promo)" }, false],
  ["store exclusive present", { name: "Empoleon (Toys R Us Promo)", matched: "Empoleon [Toys R Us] #4" }, true],
  ["glossy missing", { name: "Empoleon (Glossy Finish)" }, false],
  ["non-holo missing", { name: "Empoleon (Non-Holo)", cardType: "Normal", baselineFinish: "Normal", byFinish: { Normal: HOLO_OK.Holofoil } }, false],
  ["product [Holo] on a Normal card", { cardType: "Normal", baselineFinish: "Normal", byFinish: { Normal: HOLO_OK.Holofoil }, matched: "Empoleon [Holo] #4" }, false],
  ["product [Non-Holo] on a Holo", { matched: "Empoleon [Non-Holo] #4" }, false],
  ["product [Reverse Holo] on a Holo", { matched: "Empoleon [Reverse Holo] #4" }, false],
  ["product V-UNION our card lacks", { matched: "Empoleon V-UNION #4" }, false],
  ["different placement", { name: "Empoleon [2nd Place]", matched: "Empoleon [1st Place] #4" }, false],
  ["same placement", { name: "Empoleon [2nd Place]", matched: "Empoleon [2nd Place] #4" }, true],
  ["product names a different card", { matched: "Piplup #4" }, false],
  ["Legends / Legend tolerated", { name: "Palkia & Dialga Legends", matched: "Palkia & Dialga Legend #101" }, true],
  // Review R1-2: accents folded on both sides (PriceCharting spells unaccented).
  ["accented ours vs unaccented product (Poké Ball)", { name: "Poké Ball", matched: "Poke Ball #64", cardType: "Normal", baselineFinish: "Normal", byFinish: { Normal: HOLO_OK.Holofoil } }, true],
  ["accented noise word folds to noise (Pokémon Breeder)", { name: "Pokémon Breeder", matched: "Pokemon Breeder #76", cardType: "Normal", baselineFinish: "Normal", byFinish: { Normal: HOLO_OK.Holofoil } }, true],
  ["uppercase accent folds too (FLABÉBÉ)", { name: "FLABÉBÉ", matched: "Flabebe #4" }, true],
  ["folding does not mask a different card", { name: "Poké Ball", matched: "Great Ball #64" }, false],
  ["no mapping row (NULL product)", { matched: null, console: null }, false],
];

const fCall = (c: FCase) =>
  `public.sold_comp_likely_condition_gap(${lit(c.source)}, ${c.comp}, ${c.baseline}, ${lit(c.baselineFinish)},
     ${c.byFinish == null ? "null" : `${lit(JSON.stringify(c.byFinish))}::jsonb`}, ${lit(c.name)}, ${lit(c.set)},
     ${lit(c.cardType)}, ${c.release == null ? "null::date" : `${lit(c.release)}::date`}, ${lit(c.matched)}, ${lit(c.console)})`;

// ---------------------------------------------------------------------------
// 2/3. Seeding helpers for the view + digest scenarios
// ---------------------------------------------------------------------------

const card = (n: number) => `00000000-0000-4000-8109-${String(n).padStart(12, "0")}`;

/** A 2007 Holo with a self-consistent $200 Holofoil market (or an inconsistent one). */
const insertCard = (n: number, opts: { consistent?: boolean; release?: string } = {}) => {
  const low = opts.consistent === false ? 25000 : 9000; // low > market => inconsistent
  return `insert into public.pokemon_card_images
     (id, name, card_number, card_set, series, rarity, tcgplayer_product_id,
      tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date)
   values ('${card(n)}', 'Ocgmon ${n}', '${n}/130', '${SET}', 'OCG Series', 'Holo Rare',
           ${991_090_000 + n}, 20000,
           '{"Holofoil":{"market_cents":20000,"low_cents":${low},"high_cents":50000}}'::jsonb,
           '${opts.release ?? "2007-05-23"}'::date);`;
};

/** $30 PriceCharting comp on the $200 Holo: 0.15x — a low-side outlier. */
const insertComp = (n: number) =>
  `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
   values ('${card(n)}', 'Holo', 'OCG outlier', 3000, null, 'pricecharting');`;

/** Mapping whose product names our card (same printing) or a different card. */
const insertMapping = (n: number, sameCard = true) =>
  `insert into public.pokemon_card_pricecharting_id (pokemon_card_image_id, pricecharting_id, matched_name, console_name)
   values ('${card(n)}', 'ocg-${n}', '${sameCard ? `Ocgmon ${n}` : "Othermon"} #${n}', 'Pokemon Diamond & Pearl');`;

const seedCg = (n: number) => [insertCard(n), insertComp(n), insertMapping(n)];
const seedPlain = (n: number) => [insertCard(n), insertComp(n), insertMapping(n, false)];

const digestLine = (tag: string) => `select '${tag}:' || public.run_data_health_digest(false)::text;`;
const txn = (body: string[]) => ["\\set ON_ERROR_STOP 1", "begin;", ...body, "rollback;"].join("\n");
const num = (d: Digest, k: string) => Number(d.metrics[k]);

/** Yesterday's digest row: outlier_count = a baseline run's, optional condition-gap keys. */
const prevRow = (outlierCountFrom: string, keys: string[] | null) =>
  `insert into public.data_health_digest (day_utc, ran_at, healthy, issue_count, issues, metrics)
   select current_date - 1, (current_date - 1)::timestamptz + interval '13 hours', true, 0, '[]'::jsonb,
          jsonb_build_object('outlier_count', (${outlierCountFrom}))
          ${keys ? `|| jsonb_build_object('outliers_condition_gap_keys', ${lit(JSON.stringify(keys))}::jsonb)` : ""}
   on conflict (day_utc) do update set ran_at = excluded.ran_at, metrics = excluded.metrics;`;

describeIfEnabled("outlier condition gap (20261109000000, integration)", () => {
  describe("sold_comp_likely_condition_gap(): rule F case table", () => {
    let out: Record<string, string>;
    beforeAll(() => {
      out = psql(
        txn(CASES.map(([, o], i) => `select 'C${i}:' || ${fCall({ ...BASE, ...o })};`)),
      );
    });
    it.each(CASES.map(([name, , want], i) => [name, i, want] as const))("%s", (_name, i, want) => {
      expect(out[`C${i}`]).toBe(want ? "true" : "false");
    });
  });

  describe("posture", () => {
    let posture: string;
    beforeAll(() => {
      posture = psql(
        txn([
          `select 'POSTURE:' || concat_ws('|', p.provolatile, p.prosecdef, p.proparallel)
             from pg_proc p
            where p.oid = 'public.sold_comp_likely_condition_gap(text, integer, integer, text, jsonb, text, text, text, date, text, text)'::regprocedure;`,
        ]),
      ).POSTURE;
    });
    it("is IMMUTABLE, SECURITY INVOKER, PARALLEL SAFE", () => {
      expect(posture).toBe("i|f|s");
    });
  });

  describe("admin_sold_comp_outliers.likely_cause + facets", () => {
    let out: Record<string, string>;
    beforeAll(() => {
      out = psql(
        txn([
          "select 'ROWS1:' || count(*) from public.admin_sold_comp_outliers;",
          ...seedCg(1),
          ...seedPlain(2), // product names a different card -> unknown
          insertCard(3, { consistent: false }), insertComp(3), insertMapping(3), // inconsistent TCG -> unknown
          "select 'ROWS2:' || count(*) from public.admin_sold_comp_outliers;",
          `select 'CAUSES:' || string_agg(coalesce(likely_cause, 'NULL'), ',' order by card_name)
             from public.admin_sold_comp_outliers where card_set = '${SET}';`,
          `select 'LASTCOL:' || column_name from information_schema.columns
            where table_schema = 'public' and table_name = 'admin_sold_comp_outliers'
            order by ordinal_position desc limit 1;`,
          `select 'FACET:' || coalesce((select n from public.admin_sold_comp_outlier_facets
                                         where dimension = 'likely_cause' and label = 'condition_gap'), 0);`,
        ]),
      );
    });
    it("row set unchanged by the label: all three seeded outliers are listed", () => {
      expect(Number(out.ROWS2) - Number(out.ROWS1)).toBe(3);
    });
    it("only the clean same-card, consistent-baseline row is condition_gap", () => {
      expect(out.CAUSES).toBe("condition_gap,NULL,NULL");
    });
    it("likely_cause is appended as the last column", () => {
      expect(out.LASTCOL).toBe("likely_cause");
    });
    it("facets count it under dimension likely_cause", () => {
      expect(Number(out.FACET)).toBeGreaterThanOrEqual(1);
    });
  });

  describe("digest: outlier_count excludes condition gaps; partition; outlier_growth", () => {
    let base: Digest;
    let cg: Digest;
    let plain: Digest;
    let viewRows: number;
    beforeAll(() => {
      const out = psql(
        txn([
          "create temp table ocg_base as select public.run_data_health_digest(false) as d;",
          "select 'BASE:' || d::text from ocg_base;",
          prevRow("select d -> 'metrics' -> 'outlier_count' from ocg_base", null),
          // Seven condition-gap outliers: +7 would trip "> 5" if counted.
          ...[11, 12, 13, 14, 15, 16, 17].flatMap(seedCg),
          digestLine("CG"),
          "select 'VIEWROWS:' || count(*) from public.admin_sold_comp_outliers;",
          // Then six ordinary outliers (wrong card): +6 must trip it.
          ...[21, 22, 23, 24, 25, 26].flatMap(seedPlain),
          digestLine("PLAIN"),
        ]),
      );
      base = JSON.parse(out.BASE) as Digest;
      cg = JSON.parse(out.CG) as Digest;
      plain = JSON.parse(out.PLAIN) as Digest;
      viewRows = Number(out.VIEWROWS);
    });

    it("seven condition-gap outliers: outlier_count unchanged, no outlier_growth", () => {
      expect(num(cg, "outlier_count")).toBe(num(base, "outlier_count"));
      expect(cg.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(0);
    });

    it("outliers_condition_gap reports them, with their keys", () => {
      expect(num(cg, "outliers_condition_gap") - num(base, "outliers_condition_gap")).toBe(7);
      const keys = cg.metrics.outliers_condition_gap_keys as string[];
      for (const n of [11, 12, 13, 14, 15, 16, 17]) expect(keys).toContain(`${card(n)}::Holo`);
    });

    it("the four buckets partition every row of admin_sold_comp_outliers", () => {
      expect(
        num(cg, "outlier_count") + num(cg, "outliers_launch_week") +
          num(cg, "outliers_condition_gap") + num(cg, "outliers_acknowledged"),
      ).toBe(viewRows);
    });

    it("six ordinary outliers still WARN outlier_growth", () => {
      expect(plain.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(1);
      expect(num(plain, "outlier_count") - num(base, "outlier_count")).toBe(6);
    });
  });

  describe("digest rebase: rows leaving the condition-gap class overnight are not growth", () => {
    const left = [31, 32, 33, 34, 35, 36];
    const fresh = [41, 42, 43, 44, 45, 46];
    let base: Digest;
    let rebased: Digest;
    let control: Digest;
    let noKeys: Digest;
    beforeAll(() => {
      // Today these six have an inconsistent TCG detail (not condition_gap),
      // but yesterday's digest listed them as condition gaps.
      const seedLeft = left.flatMap((n) => [insertCard(n, { consistent: false }), insertComp(n), insertMapping(n)]);
      const keys = left.map((n) => `${card(n)}::Holo`);
      const out = psql(
        txn([
          "create temp table ocg_d1 as select public.run_data_health_digest(false) as d;",
          prevRow("select d -> 'metrics' -> 'outlier_count' from ocg_d1", keys),
          digestLine("BASE"),
          ...seedLeft,
          digestLine("REBASED"),
          // Control: six genuinely new outliers on top still WARN.
          ...fresh.flatMap(seedPlain),
          digestLine("CONTROL"),
        ]),
      );
      base = JSON.parse(out.BASE) as Digest;
      rebased = JSON.parse(out.REBASED) as Digest;
      control = JSON.parse(out.CONTROL) as Digest;
      // Same seed, yesterday's row WITHOUT keys (pre-deploy digest): +6 warns.
      const out2 = psql(
        txn([
          "create temp table ocg_d1 as select public.run_data_health_digest(false) as d;",
          prevRow("select d -> 'metrics' -> 'outlier_count' from ocg_d1", null),
          ...seedLeft,
          digestLine("NOKEYS"),
        ]),
      );
      noKeys = JSON.parse(out2.NOKEYS) as Digest;
    });

    it("six rows back in outlier_count without tripping outlier_growth", () => {
      expect(num(rebased, "outlier_count") - num(base, "outlier_count")).toBe(6);
      expect(rebased.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(0);
    });

    it("outliers_left_condition_gap reports the rebase (6)", () => {
      expect(num(rebased, "outliers_left_condition_gap") - num(base, "outliers_left_condition_gap")).toBe(6);
    });

    it("control: six new outliers on top still WARN", () => {
      expect(control.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(1);
    });

    it("a previous run without keys rebases nothing (the +6 warns)", () => {
      expect(num(noKeys, "outliers_left_condition_gap")).toBe(0);
      expect(noKeys.issues.filter((i) => i.code === "outlier_growth")).toHaveLength(1);
    });
  });
});
