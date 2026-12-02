// DB-backed parity test for the SQL copy of the price-discovery rule
// (20261100000000_price_discovery_phase_and_delta_gate.sql): runs
// public.price_discovery_day() / public.price_discovery_phase() over EVERY case
// in __tests__/fixtures/priceDiscoveryCases.json — the same table both TS
// copies are pinned to by __tests__/listingPipeline/priceDiscoveryParity.test.ts
// — and checks the three constant functions and the grant posture.
//
// Driven through psql (docker exec) in a read-only query: the functions read
// no table and write nothing.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- priceDiscovery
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
    "Skipping priceDiscovery.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";

type Case = {
  name: string;
  release_date: string | null;
  as_of: string;
  is_sealed: boolean;
  expected_day: number | null;
  expected_phase: string | null;
};

const CASES: Case[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/priceDiscoveryCases.json"), "utf8"),
).cases;

function psqlJson<T>(query: string): T {
  let stdout: string;
  try {
    stdout = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: `select 'RESULT:' || (${query})::text;`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
  const line = stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  if (!line) throw new Error(`no RESULT line in psql output:\n${stdout}`);
  return JSON.parse(line.slice("RESULT:".length)) as T;
}

const lit = (v: string | null) => (v == null ? "null" : `'${v.replace(/'/g, "''")}'`);

describeIfEnabled("20261100000000 price_discovery_* SQL copy (integration)", () => {
  it("constant functions match the TS constants (7 / 60 / 45)", () => {
    const r = psqlJson<{ lw: number; singles: number; sealed: number; sealed_null: number }>(
      `select json_build_object(
         'lw', public.price_discovery_launch_week_last_day(),
         'singles', public.price_discovery_window_days(false),
         'sealed', public.price_discovery_window_days(true),
         'sealed_null', public.price_discovery_window_days(null))`,
    );
    expect(r).toEqual({ lw: 7, singles: 60, sealed: 45, sealed_null: 60 });
  });

  it("matches every fixture case (day and phase)", () => {
    const rows = CASES.map(
      (c, i) =>
        `(${i}, ${lit(c.release_date)}::date, ${lit(c.as_of)}::date, ${c.is_sealed})`,
    ).join(",\n");
    const got = psqlJson<{ i: number; day: number | null; phase: string | null }[]>(
      `select json_agg(json_build_object(
         'i', i,
         'day', public.price_discovery_day(r, a),
         'phase', public.price_discovery_phase(r, s, a)) order by i)
       from (values ${rows}) t(i, r, a, s)`,
    );
    expect(got).toHaveLength(CASES.length);
    for (const g of got) {
      const c = CASES[g.i];
      expect({ name: c.name, day: g.day, phase: g.phase }).toEqual({
        name: c.name,
        day: c.expected_day,
        phase: c.expected_phase,
      });
    }
  });

  it("is immutable, parallel safe, SECURITY INVOKER, and executable by anon/authenticated/service_role", () => {
    const fns = [
      "public.price_discovery_launch_week_last_day()",
      "public.price_discovery_window_days(boolean)",
      "public.price_discovery_day(date,date)",
      "public.price_discovery_phase(date,boolean,date)",
    ];
    const got = psqlJson<
      { fn: string; vol: string; par: string; definer: boolean; anon: boolean; auth: boolean; svc: boolean }[]
    >(
      `select json_agg(json_build_object(
         'fn', f, 'vol', p.provolatile, 'par', p.proparallel, 'definer', p.prosecdef,
         'anon', has_function_privilege('anon', f, 'execute'),
         'auth', has_function_privilege('authenticated', f, 'execute'),
         'svc', has_function_privilege('service_role', f, 'execute')) order by f)
       from unnest(array[${fns.map((f) => `'${f}'`).join(",")}]) f
       join pg_proc p on p.oid = f::regprocedure`,
    );
    expect(got).toHaveLength(fns.length);
    for (const g of got) {
      expect(g).toMatchObject({ vol: "i", par: "s", definer: false, anon: true, auth: true, svc: true });
    }
  });

  it("the delta refresh stays internal-only (invariant #9)", () => {
    const r = psqlJson<{ anon: boolean; auth: boolean; svc: boolean; definer: boolean }>(
      `select json_build_object(
         'anon', has_function_privilege('anon', 'public.refresh_tcgplayer_price_deltas()', 'execute'),
         'auth', has_function_privilege('authenticated', 'public.refresh_tcgplayer_price_deltas()', 'execute'),
         'svc', has_function_privilege('service_role', 'public.refresh_tcgplayer_price_deltas()', 'execute'),
         'definer', (select prosecdef from pg_proc where oid = 'public.refresh_tcgplayer_price_deltas()'::regprocedure))`,
    );
    expect(r).toEqual({ anon: false, auth: false, svc: true, definer: true });
  });
});
