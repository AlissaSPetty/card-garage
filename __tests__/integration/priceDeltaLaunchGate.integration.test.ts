// DB-backed test for the launch-week delta gate in
// 20261100000000_price_discovery_phase_and_delta_gate.sql (plan B.4):
// refresh_tcgplayer_price_deltas() NULLs a (card, finish) pair whose OLDER
// snapshot leg was ingested before (set_release_date + 8)::timestamptz — a
// presale or launch-week price — independently of the 20261070000000 freeze
// guard, and finalize_listing_catalog_generation_bump() therefore never ranks a
// launch-week card into Hot 24 / the sealed movers / dashboard_hot_mover_entries.
//
// How: one psql session (docker exec) seeds synthetic cards + snapshots, calls
// the real refresh and the real finalize as postgres (both are EXECUTE-revoked
// from the API roles — invariant #9 — so never via PostgREST), reads the result
// back as JSON, then ROLLS BACK. Nothing persists.
//
// Every launch-week card is given a far larger move than any settled card, so
// without the gate it would rank #1 — the "not in Hot 24" assertions are not
// vacuous, and the settled control cards prove finalize actually ranked.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- priceDeltaLaunchGate
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping priceDeltaLaunchGate.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";

/** Release-date expressions are relative to current_date so the test never ages out. */
type Snap = { finish: string; at: string; cents: number };
type CardSpec = {
  key: string;
  release: string; // SQL date expression or 'null'
  sealed?: boolean;
  snaps: Snap[];
  /** Seed a stale pre-existing delta to prove the refresh CLEARS it. */
  staleDelta?: number;
  freezeRecoveredOn?: string; // SQL date expression
};

const NOON = (day: number) => `(r + ${day})::timestamptz + interval '12 hours'`;

const CARDS: CardSpec[] = [
  {
    key: "lw_released_3d", // released 3 days ago, both legs in launch week
    release: "current_date - 3",
    snaps: [
      { finish: "Normal", at: NOON(1), cents: 1_000 },
      { finish: "Normal", at: NOON(2), cents: 601_000 },
    ],
    staleDelta: 999,
  },
  {
    key: "old_day5_new_day12", // released 20 d ago; old leg day 5 → still gated
    release: "current_date - 20",
    snaps: [
      { finish: "Normal", at: NOON(5), cents: 1_000 },
      { finish: "Normal", at: NOON(12), cents: 601_000 },
    ],
  },
  {
    key: "old_day9_new_day12", // old leg day 9 → real delta
    release: "current_date - 20",
    snaps: [
      { finish: "Normal", at: NOON(9), cents: 1_000 },
      { finish: "Normal", at: NOON(12), cents: 301_000 },
    ],
  },
  {
    key: "presale", // release 10 days in the future
    release: "current_date + 10",
    snaps: [
      { finish: "Normal", at: "now() - interval '2 days'", cents: 1_000 },
      { finish: "Normal", at: "now() - interval '1 day'", cents: 601_000 },
    ],
  },
  {
    key: "freeze_settled", // settled set, freeze-spanning pair → still NULL (regression)
    release: "current_date - 400",
    snaps: [
      { finish: "Normal", at: "(current_date - 3)::timestamptz + interval '12 hours'", cents: 1_000 },
      { finish: "Normal", at: "(current_date)::timestamptz + interval '1 hour'", cents: 601_000 },
    ],
    freezeRecoveredOn: "current_date - 1",
  },
  {
    key: "settled", // ordinary settled card → unchanged behaviour
    release: "current_date - 400",
    snaps: [
      { finish: "Normal", at: "now() - interval '3 days'", cents: 1_000 },
      { finish: "Normal", at: "now() - interval '1 day'", cents: 501_000 },
    ],
  },
  {
    key: "null_release", // no release date → no phase → nothing changes
    release: "null",
    snaps: [
      { finish: "Normal", at: "now() - interval '3 days'", cents: 2_000 },
      { finish: "Normal", at: "now() - interval '1 day'", cents: 1_500 },
    ],
  },
  {
    key: "boundary_at_day8", // old leg exactly at release + 8 → NOT gated (strict <)
    release: "current_date - 20",
    snaps: [
      { finish: "Normal", at: "(r + 8)::timestamptz", cents: 1_000 },
      { finish: "Normal", at: NOON(12), cents: 1_100 },
    ],
  },
  {
    key: "boundary_before_day8", // old leg one second before release + 8 → gated
    release: "current_date - 20",
    snaps: [
      { finish: "Normal", at: "(r + 8)::timestamptz - interval '1 second'", cents: 1_000 },
      { finish: "Normal", at: NOON(12), cents: 601_000 },
    ],
  },
  {
    key: "lw_multi_finish", // every finish gated → max_abs and sign NULL too
    release: "current_date - 4",
    snaps: [
      { finish: "Normal", at: NOON(1), cents: 1_000 },
      { finish: "Normal", at: NOON(3), cents: 601_000 },
      { finish: "Holofoil", at: NOON(1), cents: 2_000 },
      { finish: "Holofoil", at: NOON(3), cents: 902_000 },
    ],
  },
  {
    key: "lw_sealed", // launch-week sealed → not in the sealed movers
    release: "current_date - 2",
    sealed: true,
    snaps: [
      { finish: "Normal", at: NOON(0), cents: 1_000 },
      { finish: "Normal", at: NOON(1), cents: 601_000 },
    ],
  },
  {
    key: "settled_sealed", // settled sealed control → in the sealed movers
    release: "current_date - 400",
    sealed: true,
    snaps: [
      { finish: "Normal", at: "now() - interval '3 days'", cents: 1_000 },
      { finish: "Normal", at: "now() - interval '1 day'", cents: 401_000 },
    ],
  },
];

const LAUNCH_WEEK_KEYS = [
  "lw_released_3d",
  "old_day5_new_day12",
  "presale",
  "boundary_before_day8",
  "lw_multi_finish",
  "lw_sealed",
];

const idFor = (i: number) => `00000000-0000-4000-8110-${String(i + 1).padStart(12, "0")}`;

function buildSql(): string {
  const out: string[] = ["\\set ON_ERROR_STOP 1", "begin;"];
  CARDS.forEach((c, i) => {
    const id = idFor(i);
    const pid = 981_100_000 + i;
    const set = `PDGATE ${c.key}`;
    const stale = c.staleDelta ?? null;
    out.push(
      `insert into public.pokemon_card_images
         (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents, set_release_date,
          tcgplayer_delta_normal_cents, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign)
       values ('${id}', 'PDGATE ${c.key}', ${c.sealed ? "''" : "'1/100'"}, '${set}', 'PDGATE', ${pid}, 1000,
               ${c.release}, ${stale ?? "null"}, ${stale ?? "null"}, ${stale == null ? "null" : 1});`,
    );
    for (const s of c.snaps) {
      out.push(
        `insert into public.tcgplayer_price_snapshots
           (pokemon_card_image_id, tcgplayer_product_id, sub_type_name, market_price_cents, ingested_at)
         select '${id}', ${pid}, '${s.finish}', ${s.cents}, ${s.at}
           from (select (${c.release})::date as r) x;`,
      );
    }
    if (c.freezeRecoveredOn) {
      out.push(
        `insert into public.catalog_group_freeze_recovery (group_id, card_set, frozen_since, recovered_on, last_error)
         values (${981_100_000 + i}, '${set}', current_date - 10, ${c.freezeRecoveredOn}, 'priceDeltaLaunchGate test');`,
      );
    }
  });

  const ids = CARDS.map((_, i) => `'${idFor(i)}'`).join(",");
  out.push(
    "select public.refresh_tcgplayer_price_deltas();",
    `select 'DELTAS:' || json_object_agg(substring(name from 8), json_build_object(
       'normal', tcgplayer_delta_normal_cents,
       'holo', tcgplayer_delta_holo_cents,
       'rev', tcgplayer_delta_reverse_holo_cents,
       'max_abs', tcgplayer_card_max_abs_price_delta_cents,
       'sign', tcgplayer_card_price_delta_sign))::text
       from public.pokemon_card_images where id in (${ids});`,
    "select public.finalize_listing_catalog_generation_bump('priceDeltaLaunchGate-test');",
    `select 'FINAL:' || json_build_object(
       'hot', (select coalesce(json_agg(substring(c.name from 8)), '[]') from public.dashboard_hot_movers h
                 join public.pokemon_card_images c on c.id = h.pokemon_card_image_id where c.id in (${ids})),
       'sealed', (select coalesce(json_agg(substring(c.name from 8)), '[]') from public.dashboard_hot_sealed_movers h
                 join public.pokemon_card_images c on c.id = h.pokemon_card_image_id where c.id in (${ids})),
       'entries', (select coalesce(json_agg(distinct substring(c.name from 8)), '[]') from public.dashboard_hot_mover_entries e
                 join public.pokemon_card_images c on c.id = e.pokemon_card_image_id where c.id in (${ids})),
       'hot_in_launch_week_anywhere', (select count(*) from public.dashboard_hot_movers h
                 join public.pokemon_card_images c on c.id = h.pokemon_card_image_id
                 where public.price_discovery_phase(c.set_release_date, false, current_date) in ('presale', 'launch_week')),
       'sealed_in_launch_week_anywhere', (select count(*) from public.dashboard_hot_sealed_movers h
                 join public.pokemon_card_images c on c.id = h.pokemon_card_image_id
                 where public.price_discovery_phase(c.set_release_date, true, current_date) in ('presale', 'launch_week')),
       'entries_in_launch_week_now', (select count(*) from public.dashboard_hot_mover_entries e
                 join public.pokemon_card_images c on c.id = e.pokemon_card_image_id
                 where e.entered_at = now()
                   and public.price_discovery_phase(c.set_release_date, false, current_date) in ('presale', 'launch_week'))
     )::text;`,
    "rollback;",
  );
  return out.join("\n");
}

type Delta = { normal: number | null; holo: number | null; rev: number | null; max_abs: number | null; sign: number | null };
type Final = {
  hot: string[];
  sealed: string[];
  entries: string[];
  hot_in_launch_week_anywhere: number;
  sealed_in_launch_week_anywhere: number;
  entries_in_launch_week_now: number;
};

function run(): { deltas: Record<string, Delta>; final: Final } {
  let stdout: string;
  try {
    stdout = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: buildSql(), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
  const grab = (tag: string) => {
    const line = stdout.split("\n").find((l) => l.startsWith(tag));
    if (!line) throw new Error(`no ${tag} line in psql output:\n${stdout}`);
    return JSON.parse(line.slice(tag.length));
  };
  return { deltas: grab("DELTAS:"), final: grab("FINAL:") };
}

const NULL_DELTA: Delta = { normal: null, holo: null, rev: null, max_abs: null, sign: null };

describeIfEnabled("20261100000000 launch-week delta gate (integration)", () => {
  let deltas: Record<string, Delta>;
  let final: Final;
  beforeAll(() => {
    ({ deltas, final } = run());
  });

  it("released 3 days ago, two snapshots → NULL (and a stale delta is CLEARED)", () => {
    expect(deltas.lw_released_3d).toEqual(NULL_DELTA);
  });

  it("released 20 days ago, old leg day 5 / new leg day 12 → NULL", () => {
    expect(deltas.old_day5_new_day12).toEqual(NULL_DELTA);
  });

  it("old leg day 9 / new leg day 12 → real delta", () => {
    expect(deltas.old_day9_new_day12).toEqual({ normal: 300_000, holo: null, rev: null, max_abs: 300_000, sign: 1 });
  });

  it("presale (release in the future) → NULL", () => {
    expect(deltas.presale).toEqual(NULL_DELTA);
  });

  it("freeze-spanning settled card → still NULL (20261070000000 regression)", () => {
    expect(deltas.freeze_settled).toEqual(NULL_DELTA);
  });

  it("settled card → unchanged behaviour", () => {
    expect(deltas.settled).toEqual({ normal: 500_000, holo: null, rev: null, max_abs: 500_000, sign: 1 });
  });

  it("NULL release date → no gate", () => {
    expect(deltas.null_release).toEqual({ normal: -500, holo: null, rev: null, max_abs: 500, sign: -1 });
  });

  it("boundary: old leg exactly at release + 8 is NOT gated; one second earlier is", () => {
    expect(deltas.boundary_at_day8).toEqual({ normal: 100, holo: null, rev: null, max_abs: 100, sign: 1 });
    expect(deltas.boundary_before_day8).toEqual(NULL_DELTA);
  });

  it("launch-week card with two finishes → every finish, max_abs and sign NULL", () => {
    expect(deltas.lw_multi_finish).toEqual(NULL_DELTA);
  });

  it("sealed: launch week NULL, settled control real", () => {
    expect(deltas.lw_sealed).toEqual(NULL_DELTA);
    expect(deltas.settled_sealed).toEqual({ normal: 400_000, holo: null, rev: null, max_abs: 400_000, sign: 1 });
  });

  it("finalize ranked the settled controls (the gate assertions below are not vacuous)", () => {
    expect(final.hot).toEqual(expect.arrayContaining(["settled", "old_day9_new_day12"]));
    expect(final.entries).toEqual(expect.arrayContaining(["settled", "old_day9_new_day12"]));
    expect(final.sealed).toContain("settled_sealed");
  });

  it("finalize: no launch-week card in dashboard_hot_movers, the sealed movers or dashboard_hot_mover_entries", () => {
    for (const k of LAUNCH_WEEK_KEYS) {
      expect(final.hot).not.toContain(k);
      expect(final.sealed).not.toContain(k);
      expect(final.entries).not.toContain(k);
    }
    expect(final.hot).not.toContain("freeze_settled");
  });

  it("finalize: no card currently in presale/launch week anywhere in Hot 24 / sealed movers / new entries", () => {
    expect(final.hot_in_launch_week_anywhere).toBe(0);
    expect(final.sealed_in_launch_week_anywhere).toBe(0);
    expect(final.entries_in_launch_week_now).toBe(0);
  });
});
