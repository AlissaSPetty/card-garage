// DB-backed test for 20261084000000_retire_frozen_ppt_sold_comps.sql
// (workstream ppt-graded-only): the migration deletes every
// source='pokemonpricetracker' market_sold_comps row, KEEPS every snapshot
// (operator decision — PPT's history stays), detaches the snapshots from the
// deleted comps, and re-enqueues every deleted pair that is not
// low-value-excluded (review fix 5; market_sold_enqueue_background() still
// skips an unservable finish on its own).
//
// How: seeds rows, runs the migration file's SQL VERBATIM (twice — the second
// run must be a no-op), reads the outcome back as JSON, then ROLLS BACK — all
// in one psql session inside the local Supabase db container. Same harness as
// pricechartingCleanup.integration.test.ts (a migration is a DO block; there
// is no PostgREST surface for running one). The migration also sees whatever
// real rows the local DB holds; assertions are scoped to the seeded ids.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- pptFrozenCompsCleanup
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
    "Skipping pptFrozenCompsCleanup.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION = join(
  __dirname,
  "../../supabase/migrations/20261084000000_retire_frozen_ppt_sold_comps.sql",
);

type Comp = { finish: "Normal" | "Holo" | "Reverse Holo"; source: string; snaps: number };
type Seed = {
  key: string;
  cardNumber: string;
  cardCents: number | null;
  /** Per-finish TCG detail; null = no pricing JSON (tcgplayer_active_finishes falls back). */
  byFinish: Record<string, { market_cents: number }> | null;
  comps: Comp[];
  lowValueExcluded?: boolean;
  /** PPT-sourced snapshots on the card with NO comp row behind them. */
  orphanPptSnaps?: number;
};

const SEEDS: Seed[] = [
  { key: "ppt_priced_primary", cardNumber: "PPT-1", cardCents: 1300,
    byFinish: { Holofoil: { market_cents: 1300 } },
    comps: [{ finish: "Holo", source: "pokemonpricetracker", snaps: 2 }] },
  { key: "ppt_null_tcg_normal", cardNumber: "PPT-2", cardCents: null, byFinish: null,
    comps: [{ finish: "Normal", source: "pokemonpricetracker", snaps: 1 }] },
  { key: "ppt_null_tcg_holo", cardNumber: "PPT-3", cardCents: null, byFinish: null,
    comps: [{ finish: "Holo", source: "pokemonpricetracker", snaps: 3 }] },
  { key: "ppt_sealed", cardNumber: "", cardCents: null, byFinish: null,
    comps: [{ finish: "Normal", source: "pokemonpricetracker", snaps: 1 }] },
  { key: "ppt_low_value", cardNumber: "PPT-5", cardCents: 50,
    byFinish: { Normal: { market_cents: 50 } }, lowValueExcluded: true,
    comps: [{ finish: "Normal", source: "pokemonpricetracker", snaps: 1 }] },
  { key: "ppt_and_pc", cardNumber: "PPT-6", cardCents: 2000,
    byFinish: { Normal: { market_cents: 1500 }, Holofoil: { market_cents: 2000 } },
    comps: [
      { finish: "Normal", source: "pokemonpricetracker", snaps: 1 },
      { finish: "Holo", source: "pricecharting", snaps: 2 },
    ] },
  { key: "pc_only", cardNumber: "PPT-7", cardCents: 900,
    byFinish: { Holofoil: { market_cents: 900 } },
    comps: [{ finish: "Holo", source: "pricecharting", snaps: 1 }] },
  { key: "observed_null_tcg", cardNumber: "PPT-8", cardCents: null, byFinish: null,
    comps: [{ finish: "Normal", source: "observed", snaps: 1 }] },
  { key: "ppt_history_only", cardNumber: "PPT-9", cardCents: 700,
    byFinish: { Normal: { market_cents: 700 } },
    comps: [{ finish: "Normal", source: "browse_estimate", snaps: 1 }], orphanPptSnaps: 4 },
  // Priced under the threshold but NOT flagged: the predicate is the flag.
  { key: "ppt_sub_threshold_unflagged", cardNumber: "PPT-10", cardCents: 70,
    byFinish: { Normal: { market_cents: 70 } },
    comps: [{ finish: "Normal", source: "pokemonpricetracker", snaps: 1 }] },
  // Comp on a finish the card no longer lists: deleted, but the enqueue
  // function refuses an unservable finish.
  { key: "ppt_unservable_finish", cardNumber: "PPT-11", cardCents: 900,
    byFinish: { Holofoil: { market_cents: 900 } },
    comps: [{ finish: "Reverse Holo", source: "pokemonpricetracker", snaps: 1 }] },
];

const uuid = (i: number) => `00000000-0000-4000-8084-${String(i + 1).padStart(12, "0")}`;

function seedSql(): string {
  const out: string[] = [];
  SEEDS.forEach((s, i) => {
    const id = uuid(i);
    const bf = s.byFinish ? `'${JSON.stringify(s.byFinish)}'::jsonb` : "null";
    out.push(
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish)
       values ('${id}', 'PPTRET ${s.key}', '${s.cardNumber}', 'PPTRET Test Set', 'PPTRET Test Series', ${980_840_000 + i}, ${s.cardCents ?? "null"}, ${bf});`,
    );
    if (s.lowValueExcluded) {
      out.push(
        `insert into public.pokemon_card_market_refresh (pokemon_card_image_id, low_value_excluded_at, low_value_excluded_price_cents)
         values ('${id}', now(), ${s.cardCents})
         on conflict (pokemon_card_image_id) do update set low_value_excluded_at = now(), low_value_excluded_price_cents = ${s.cardCents};`,
      );
    }
    for (const c of s.comps) {
      out.push(
        `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
         values ('${id}', '${c.finish}', 'PPTRET ${s.key}', 1234, ${c.source === "pricecharting" ? "null" : 12}, '${c.source}');`,
      );
      for (let k = 0; k < c.snaps; k++) {
        out.push(
          `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, market_sold_comp_id, average_price_cents, sample_size, source, ingested_at)
           select '${id}', '${c.finish}', id, 1234, 12, '${c.source}', now() - interval '${k + 1} day'
             from public.market_sold_comps where pokemon_card_image_id = '${id}' and card_type = '${c.finish}';`,
        );
      }
    }
    for (let k = 0; k < (s.orphanPptSnaps ?? 0); k++) {
      out.push(
        `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
         values ('${id}', 'Normal', 999, 5, 'pokemonpricetracker', now() - interval '${40 + k} day');`,
      );
    }
  });
  return out.join("\n");
}

type Outcome = {
  key: string;
  ppt_comps: number;
  other_comps: number;
  snaps: number;
  ppt_snaps: number;
  attached_snaps: number;
  queued: { card_type: string; priority: number }[] | null;
};

function run(): {
  first: Map<string, Outcome>;
  second: Map<string, Outcome>;
  seededSnaps: number;
  comments: Record<string, string>;
} {
  const ids = SEEDS.map((s, i) => `('${uuid(i)}'::uuid, '${s.key}')`).join(",");
  const migration = readFileSync(MIGRATION, "utf8");
  const resultSelect = (tag: string) => `
select '${tag}:' || json_agg(row_to_json(r))::text from (
  select k.key,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source = 'pokemonpricetracker') as ppt_comps,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source is distinct from 'pokemonpricetracker') as other_comps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id) as snaps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.source = 'pokemonpricetracker') as ppt_snaps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.market_sold_comp_id is not null) as attached_snaps,
         (select json_agg(json_build_object('card_type', q.card_type, 'priority', q.priority) order by q.card_type)
            from public.market_sold_finish_queue q where q.pokemon_card_image_id = k.id) as queued
    from (values ${ids}) as k(id, key)
) r;`;
  const sql = `
\\set ON_ERROR_STOP 1
begin;
${seedSql()}
select 'SEEDED:' || count(*) from public.market_sold_comp_snapshots where pokemon_card_image_id in (select id from (values ${ids}) as k(id, key));
${migration}
${resultSelect("FIRST")}
${migration}
${resultSelect("SECOND")}
select 'COMMENTS:' || json_object_agg(a.attname, col_description('public.ppt_lookup_misses'::regclass, a.attnum))::text
  from pg_attribute a
 where a.attrelid = 'public.ppt_lookup_misses'::regclass and a.attname in ('last_empty_at', 'empties');
rollback;
`;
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
  const grab = (tag: string) => {
    const line = stdout.split("\n").find((l) => l.startsWith(`${tag}:`));
    if (!line) throw new Error(`no ${tag} line in psql output:\n${stdout}`);
    return line.slice(tag.length + 1);
  };
  const toMap = (json: string) => new Map((JSON.parse(json) as Outcome[]).map((r) => [r.key, r]));
  return {
    first: toMap(grab("FIRST")),
    second: toMap(grab("SECOND")),
    seededSnaps: Number(grab("SEEDED")),
    comments: JSON.parse(grab("COMMENTS")) as Record<string, string>,
  };
}

describeIfEnabled("20261084000000 retire frozen PPT sold comps (integration)", () => {
  let first: Map<string, Outcome>;
  let second: Map<string, Outcome>;
  let seededSnaps: number;
  let comments: Record<string, string>;

  beforeAll(() => {
    ({ first, second, seededSnaps, comments } = run());
  });

  const get = (m: Map<string, Outcome>, k: string): Outcome => {
    const r = m.get(k);
    if (!r) throw new Error(`no outcome for ${k}`);
    return r;
  };
  const expectedSnaps = (s: Seed) => s.comps.reduce((n, c) => n + c.snaps, 0) + (s.orphanPptSnaps ?? 0);

  it("deletes every pokemonpricetracker comp and nothing else", () => {
    for (const s of SEEDS) {
      const r = get(first, s.key);
      expect(r.ppt_comps).toBe(0);
      expect(r.other_comps).toBe(s.comps.filter((c) => c.source !== "pokemonpricetracker").length);
    }
  });

  it("keeps EVERY snapshot, PPT history included", () => {
    let total = 0;
    for (const s of SEEDS) {
      const r = get(first, s.key);
      expect(r.snaps).toBe(expectedSnaps(s));
      const pptSnaps = s.comps.filter((c) => c.source === "pokemonpricetracker").reduce((n, c) => n + c.snaps, 0)
        + (s.orphanPptSnaps ?? 0);
      expect(r.ppt_snaps).toBe(pptSnaps);
      total += r.snaps;
    }
    expect(total).toBe(seededSnaps);
  });

  it("detaches snapshots from deleted comps only", () => {
    expect(get(first, "ppt_priced_primary").attached_snaps).toBe(0);
    // the PriceCharting comp on the same card keeps its two attached snapshots
    expect(get(first, "ppt_and_pc").attached_snaps).toBe(2);
    expect(get(first, "pc_only").attached_snaps).toBe(1);
    expect(get(first, "observed_null_tcg").attached_snaps).toBe(1);
  });

  it("re-enqueues every deleted pair that is not low-value-excluded, at priority 35, on the deleted finish", () => {
    expect(get(first, "ppt_priced_primary").queued).toEqual([{ card_type: "Holo", priority: 35 }]);
    expect(get(first, "ppt_null_tcg_normal").queued).toEqual([{ card_type: "Normal", priority: 35 }]);
    expect(get(first, "ppt_null_tcg_holo").queued).toEqual([{ card_type: "Holo", priority: 35 }]);
    expect(get(first, "ppt_sealed").queued).toEqual([{ card_type: "Normal", priority: 35 }]);
    // only the PPT pair on a card that also has a PriceCharting comp
    expect(get(first, "ppt_and_pc").queued).toEqual([{ card_type: "Normal", priority: 35 }]);
    expect(get(first, "ppt_sub_threshold_unflagged").queued).toEqual([{ card_type: "Normal", priority: 35 }]);
  });

  it("does not enqueue a low-value-excluded pair, an unservable finish, or a card whose comps were not deleted", () => {
    for (const k of ["ppt_low_value", "ppt_unservable_finish", "pc_only", "observed_null_tcg", "ppt_history_only"]) {
      expect(get(first, k).queued).toBeNull();
    }
    // ... while the unservable PPT comp itself is still deleted
    expect(get(first, "ppt_unservable_finish").ppt_comps).toBe(0);
  });

  it("re-describes ppt_lookup_misses.last_empty_at / empties for the graded-only meaning", () => {
    expect(comments.last_empty_at).toContain("grade host");
    expect(comments.last_empty_at).toContain("no graded sales");
    expect(comments.last_empty_at).toContain("2026-11-30");
    expect(comments.last_empty_at).not.toMatch(/^Last time PPT knew the card but returned no ungraded/);
    expect(comments.empties).toContain("no graded sales");
  });

  it("is a no-op on re-run", () => {
    for (const s of SEEDS) {
      expect(get(second, s.key)).toEqual(get(first, s.key));
    }
  });
});
