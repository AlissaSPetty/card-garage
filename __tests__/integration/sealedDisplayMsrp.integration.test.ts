// DB-backed tests for 20261121000000_sealed_display_msrp.sql:
//   * sealed_msrp_display_unit_type() — against real catalog display names,
//     with sealed_msrp_product_type() still NULL for every one of them;
//   * refresh_sealed_retail_price_defaults() — display = unit type default for
//     the display's own era x units; precedence; missing count row; idempotence;
//     unit rows unaffected (seeded rows and the whole local catalog);
//   * invariant #8/#9 posture, exercised as each role.
//
// How: one psql session inside the local Supabase db container. Whichever of
// 20261120000000 / 20261121000000 is missing is applied INSIDE the
// transaction; everything ROLLS BACK. (20261115000000, which un-hides displays
// in the sealed view, is not needed: the refresh reads the base table.)
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js --runInBand sealedDisplayMsrp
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
    "Skipping sealedDisplayMsrp.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const migration = (file: string) => readFileSync(join(__dirname, "../../supabase/migrations", file), "utf8");
const BASE_SQL = migration("20261120000000_sealed_retail_price_defaults.sql");
const DISPLAY_SQL = migration("20261121000000_sealed_display_msrp.sql");

function psql(sql: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
}

const q = (s: string | null) => (s == null ? "null" : `'${s.replace(/'/g, "''")}'`);

function tagged<T>(out: string, tag: string): T {
  const line = out.split("\n").find((l) => l.startsWith(`${tag}:`));
  if (!line) throw new Error(`no ${tag} line in:\n${out}`);
  return JSON.parse(line.slice(tag.length + 1)) as T;
}

/** SQL for whichever of the two migrations the stack does not have yet. */
function ensureMigrationsSql(): string {
  const [base, display] = psql(`
    select to_regproc('public.refresh_sealed_retail_price_defaults') is not null;
    select to_regclass('public.sealed_msrp_display_unit_count') is not null;`)
    .trim()
    .split("\n");
  return `${base === "t" ? "" : BASE_SQL}\n${display === "t" ? "" : DISPLAY_SQL}`;
}

const BB = "build_battle_box";
const BUNDLE = "booster_bundle";
const BLISTER = "three_pack_blister";

type Product = { name: string; release: string | null; unit: string | null; cents: number | null };

const p = (name: string, release: string | null, unit: string | null, cents: number | null): Product => ({
  name,
  release,
  unit,
  cents,
});

// Real catalog names and release dates, except Flowing Fists (newer than the
// local catalog; its date is approximate). `unit` = expected
// sealed_msrp_display_unit_type(), `cents` = expected type_default.
const PRICED: Product[] = [
  p("Scarlet & Violet Build & Battle Box Display", "2023-03-31", BB, 21990),
  p("Paldea Evolved Build & Battle Box Display", "2023-06-09", BB, 21990),
  p("Obsidian Flames Build & Battle Box Display", "2023-08-11", BB, 21990),
  p("Paradox Rift Build & Battle Box Display", "2023-11-03", BB, 21990),
  p("Temporal Forces Build & Battle Box Display", "2024-03-22", BB, 21990),
  p("Twilight Masquerade Build & Battle Box Display", "2024-05-24", BB, 21990),
  p("Surging Sparks Build & Battle Box Display", "2024-11-08", BB, 21990),
  p("Journey Together Build & Battle Box Display", "2025-03-28", BB, 21990),
  p("Destined Rivals Build & Battle Box Display", "2025-05-30", BB, 21990),
  p("Mega Evolution Build & Battle Box Display", "2025-09-26", BB, 21990),
  p("Phantasmal Flames Build & Battle Box Display", "2025-11-14", BB, 21990),
  p("Perfect Order Build & Battle Box Display", "2026-03-27", BB, 21990),
  p("Pitch Black Build & Battle Box Display", "2026-07-17", BB, 21990),
  p("Flowing Fists Build & Battle Box Display", "2026-11-01", BB, 21990),
  p("Chaos Rising Build & Battle Display", "2026-05-22", BB, 21990),
  p("151 Booster Bundle Display", "2023-09-22", BUNDLE, 26940),
  p("Paldean Fates Booster Bundle Display", "2024-01-26", BUNDLE, 26940),
  p("Shrouded Fable Booster Bundle Display", "2024-08-02", BUNDLE, 26940),
  p("Prismatic Evolutions Booster Bundle Display", "2025-01-17", BUNDLE, 26940),
  p("Black Bolt Booster Bundle Display", "2025-07-18", BUNDLE, 26940),
  p("White Flare Booster Bundle Display", "2025-07-18", BUNDLE, 26940),
  p("Ascended Heroes Booster Bundle Display", "2026-01-30", BUNDLE, 26940),
  p("Temporal Forces 3 Pack Blister Display", "2024-03-22", BLISTER, 17988),
];

// Undated catalog rows are seeded with an SV date, so a NULL here comes from
// the classifier and not from the missing date.
const UNPRICED: Product[] = [
  p("151 Booster Bundle Display Case", "2023-09-22", null, null),
  p("Prismatic Evolution Booster Bundle Display Case", "2025-01-17", null, null),
  p("Prismatic Evolutions Mini Tin Display", "2025-01-17", null, null),
  p("Vibrant Paldea Mini Tin Collection Display", "2024-05-24", null, null),
  p("Mega Battle Deck Display (Mega Gengar ex/Mega Diancie ex)", "2025-09-26", null, null),
  p("Poke Ball Tin Display (Q4 2025)", "2025-11-14", null, null),
  p("Team Up Prerelease Kit Display", "2024-05-24", null, null),
  p("Shining Fates Mad Party Pin Collection Display", "2024-05-24", null, null),
  p("Champion's Path Pin Collection Display: Turffield, Hulbury, & Motostoke Gyms", "2024-05-24", null, null),
  p("2025 World Championship Deck Display", "2024-05-24", null, null),
  p("Sword & Shield Theme Deck Display", "2024-05-24", null, null),
  // Recognised unit, but no price for the era (NULL default / before any row).
  p("Silver Tempest Build & Battle Box Display", "2022-11-11", BB, null),
  p("Rebel Clash Build & Battle Display", "2020-05-01", BB, null),
  p("Cosmic Eclipse Build & Battle Display", "2019-11-01", BB, null),
];

// Synthetic shapes around the classifier's edges.
const SYNTHETIC: [string, string | null][] = [
  ["  SDM  Test   Booster Bundle   DISPLAY ", BUNDLE],
  ["SDM Test Build and Battle Display", BB],
  ["SDM Test 3-Pack Blister Display", BLISTER],
  ["SDM Test Booster Box Display", "booster_box"], // classifies, but has no count row
  ["SDM Test Booster Bundle Display (LGS)", null],
  ["SDM Test Booster Bundle Display [Set of 2]", null],
  ["SDM Test Booster Bundle [Set of 2] Display", null],
  ["SDM Test Booster Bundle (Dollar General Exclusive) Display", null],
  ["SDM Test Booster Bundle Display Display", null],
  ["SDM Test Booster Bundle Displays", null],
  ["SDM Test Enhanced Booster Display", null],
  ["SDM Test Booster Bundle", null], // a unit, not a display
  ["SDM Test Build & Battle", null],
  ["Display", null],
  ["", null],
];

const CATALOG = [...PRICED, ...UNPRICED];
const CLASSIFY: [string, string | null][] = [
  ...CATALOG.map((c): [string, string | null] => [c.name, c.unit]),
  ...SYNTHETIC,
];

describeIfEnabled("sealed_msrp_display_unit_type()", () => {
  let got: { i: number; unit: string | null; product: string | null }[];

  beforeAll(() => {
    const values = CLASSIFY.map(([n], i) => `(${i}, ${q(n)})`).join(", ");
    const out = psql(`
      begin;
      ${ensureMigrationsSql()}
      select 'CLS:' || json_agg(json_build_object(
               'i', x.i,
               'unit', public.sealed_msrp_display_unit_type(x.n),
               'product', public.sealed_msrp_product_type(x.n)) order by x.i)
        from (values ${values}) as x(i, n);
      select 'NULLIN:' || to_json(public.sealed_msrp_display_unit_type(null) is null);
      rollback;`);
    got = tagged(out, "CLS");
    expect(tagged<boolean>(out, "NULLIN")).toBe(true);
  });

  it.each(CLASSIFY.map(([n, t], i) => [n, t, i] as const))("%s -> %s", (_n, expected, i) => {
    expect(got[i].unit).toBe(expected);
  });

  it("leaves sealed_msrp_product_type() NULL for every display", () => {
    const displays = got.filter((g) => /display/i.test(CLASSIFY[g.i][0]));
    expect(displays.length).toBeGreaterThan(CATALOG.length);
    expect(displays.filter((g) => g.product !== null)).toEqual([]);
  });
});

type Seed = { key: string; name: string; release: string | null; cardNumber?: string; rarity?: string; cents?: number };

const SPECIAL: Seed[] = [
  // The single is hand-priced; its display must not derive from that.
  { key: "chaos_single_manual", name: "Chaos Rising Build & Battle Box", release: "2026-05-22", cents: 4999 },
  // Era: same type, both sides of the SV price change, plus no date.
  { key: "blister_swsh", name: "SDM Test 3 Pack Blister Display", release: "2023-03-30" },
  { key: "blister_sv", name: "SDM Test 3 Pack Blister Display", release: "2023-03-31" },
  { key: "undated", name: "SDM Test Booster Bundle Display", release: null },
  // Not tight-sealed.
  { key: "numbered", name: "SDM Test Booster Bundle Display", release: "2024-05-24", cardNumber: "001/100" },
  { key: "with_rarity", name: "SDM Test Booster Bundle Display", release: "2024-05-24", rarity: "Code Card" },
  // Priced unit, classified display, no count row.
  { key: "no_count_type", name: "SDM Test Booster Box Display", release: "2024-05-24" },
  // Precedence.
  { key: "manual", name: "SDM Test Booster Bundle Display", release: "2024-05-24", cents: 7777 },
  { key: "manual_override", name: "SDM Test Booster Bundle Display", release: "2024-05-24", cents: 8888 },
  { key: "override", name: "SDM Test Booster Bundle Display", release: "2024-05-24" },
  { key: "override_null", name: "SDM Test Booster Bundle Display", release: "2024-05-24" },
  { key: "feed", name: "SDM Test Booster Bundle Display", release: "2024-05-24" },
  // Units: priced as themselves, not multiplied.
  { key: "unit_bb", name: "SDM Test Build & Battle Box", release: "2024-05-24" },
  { key: "unit_bundle", name: "SDM Test Booster Bundle", release: "2024-05-24" },
  { key: "unit_blister_swsh", name: "SDM Test 3 Pack Blister", release: "2021-06-18" },
  { key: "unit_blister_sv", name: "SDM Test 3 Pack Blister", release: "2024-05-24" },
  { key: "unit_box", name: "SDM Test Booster Box", release: "2024-05-24" },
];

const SEEDS: Seed[] = [...CATALOG.map((c) => ({ key: c.name, name: c.name, release: c.release })), ...SPECIAL];

// Synthetic ids, far outside real tcgplayer ids.
const indexOf = (key: string) => {
  const i = SEEDS.findIndex((s) => s.key === key);
  if (i < 0) throw new Error(`unknown seed ${key}`);
  return i;
};
const uuid = (i: number) => `00000000-0000-4000-8121-${String(i + 1).padStart(12, "0")}`;
const pidOf = (key: string) => 981_210_000 + indexOf(key);
const OPERATOR = "00000000-0000-4000-8121-00000000aaaa";
const MEMBER = "00000000-0000-4000-8121-00000000bbbb";

type Row = { key: string; cents: number | null; source: string | null };

const rowsSql = (tag: string) => `
select '${tag}:' || json_agg(json_build_object('key', x.key, 'cents', c.retail_price_cents, 'source', c.retail_price_source))
  from (values ${SEEDS.map((s, i) => `('${uuid(i)}'::uuid, ${q(s.key)})`).join(", ")}) as x(id, key)
  join public.pokemon_card_images c on c.id = x.id;`;

describeIfEnabled("refresh_sealed_retail_price_defaults() on displays", () => {
  let after: Record<string, Row>;
  let noCounts: Record<string, Row>;
  let restored: Record<string, Row>;
  let countEdit: Record<string, Row>;
  let counts: Record<string, number>;
  let rerun: { changed: number; by_source: Record<string, number> };
  let changedByCounts: { name: string; display: boolean }[];
  let handEdit: string;
  let privileges: Record<string, boolean>;
  let access: Record<string, string>;

  const byKey = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.key, r]));
  const blank = { cents: null, source: null };

  beforeAll(() => {
    const seed = SEEDS.map(
      (s, i) =>
        `insert into public.pokemon_card_images (id, name, card_number, rarity, card_set, series, tcgplayer_product_id, set_release_date, retail_price_cents)
         values ('${uuid(i)}', ${q(s.name)}, ${q(s.cardNumber ?? "")}, ${q(s.rarity ?? null)}, 'SDM Test Set', 'SDM Test Series', ${pidOf(s.key)},
                 ${s.release ? `'${s.release}'::date` : "null"}, ${s.cents ?? "null"});`,
    ).join("\n");
    const attempt = (key: string, role: string, uid: string | null, sql: string) =>
      `insert into access values (${q(key)}, pg_temp.attempt(${q(role)}, ${q(uid)}, ${q(sql)}));`;
    const readCounts = "select * from public.sealed_msrp_display_unit_count";
    const addCount = "insert into public.sealed_msrp_display_unit_count (unit_type, units) values ('sdm_test', 2)";
    const editCount = "update public.sealed_msrp_display_unit_count set units = 99";
    const classify = "select public.sealed_msrp_display_unit_type('x')";
    const refresh = "select public.refresh_sealed_retail_price_defaults()";

    const out = psql(`
      begin;
      ${ensureMigrationsSql()}
      select 'COUNTS:' || json_object_agg(unit_type, units) from public.sealed_msrp_display_unit_count;
      ${seed}
      insert into public.sealed_retail_price_override (tcgplayer_product_id, retail_price_cents, reason) values
        (${pidOf("override")}, 12345, 'test'),
        (${pidOf("override_null")}, null, 'test: suppress default'),
        (${pidOf("manual_override")}, 11111, 'test: must not beat manual');
      select set_config('cardgarage.retail_price_writer', 'feed', true);
      update public.pokemon_card_images set retail_price_cents = 5555, retail_price_source = 'feed:test'
       where id = '${uuid(indexOf("feed"))}';
      select set_config('cardgarage.retail_price_writer', '', true);

      select public.refresh_sealed_retail_price_defaults();
      ${rowsSql("AFTER")}
      select 'RERUN:' || public.refresh_sealed_retail_price_defaults()::text;

      -- Count rows only ever affect displays: snapshot the WHOLE catalog, drop
      -- them (which is the pre-20261121000000 behaviour), diff, restore.
      create temp table with_counts on commit drop as
        select id, name, retail_price_cents c, retail_price_source s from public.pokemon_card_images;
      create temp table saved_counts on commit drop as select * from public.sealed_msrp_display_unit_count;
      delete from public.sealed_msrp_display_unit_count;
      select public.refresh_sealed_retail_price_defaults();
      ${rowsSql("NO_COUNTS")}
      select 'CHANGED_BY_COUNTS:' || json_agg(json_build_object('name', w.name, 'display', w.name ~* '\\sdisplay$'))
        from with_counts w join public.pokemon_card_images c using (id)
       where (w.c, w.s) is distinct from (c.retail_price_cents, c.retail_price_source);
      insert into public.sealed_msrp_display_unit_count select * from saved_counts;
      select public.refresh_sealed_retail_price_defaults();
      ${rowsSql("RESTORED")}

      -- Editing N re-derives displays of that type only.
      update public.sealed_msrp_display_unit_count set units = 6 where unit_type = 'three_pack_blister';
      select public.refresh_sealed_retail_price_defaults();
      ${rowsSql("COUNT_EDIT")}

      -- The refresh clears its writer flag, so a later hand edit is manual.
      update public.pokemon_card_images set retail_price_cents = 20000 where id = '${uuid(indexOf("blister_sv"))}';
      select 'HAND_EDIT:' || to_json(retail_price_source) from public.pokemon_card_images where id = '${uuid(indexOf("blister_sv"))}';

      select 'PRIVILEGES:' || json_build_object(
        'anon_classifier', has_function_privilege('anon', 'public.sealed_msrp_display_unit_type(text)', 'execute'),
        'auth_classifier', has_function_privilege('authenticated', 'public.sealed_msrp_display_unit_type(text)', 'execute'),
        'service_classifier', has_function_privilege('service_role', 'public.sealed_msrp_display_unit_type(text)', 'execute'),
        'anon_refresh', has_function_privilege('anon', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'auth_refresh', has_function_privilege('authenticated', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'service_refresh', has_function_privilege('service_role', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'refresh_is_definer', (select prosecdef from pg_proc where oid = 'public.refresh_sealed_retail_price_defaults()'::regprocedure),
        'rls', (select relrowsecurity from pg_class where oid = 'public.sealed_msrp_display_unit_count'::regclass)
      );

      -- The same posture, exercised as each role.
      insert into auth.users (id, email) values ('${OPERATOR}', 'sdm-operator@example.test'), ('${MEMBER}', 'sdm-member@example.test');
      update public.profiles set is_operator = true where id = '${OPERATOR}';
      create temp table access (key text, result text) on commit drop;
      create function pg_temp.attempt(p_role text, p_uid text, p_sql text) returns text language plpgsql as $f$
      declare n bigint;
      begin
        perform set_config('request.jwt.claims',
          case when p_uid is null then '' else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
        execute format('set local role %I', p_role);
        execute p_sql;
        get diagnostics n = row_count;
        reset role;
        return 'rows:' || n;
      exception when insufficient_privilege then
        return 'denied';
      end $f$;
      ${attempt("anon_read", "anon", null, readCounts)}
      ${attempt("anon_insert", "anon", null, addCount)}
      ${attempt("anon_classify", "anon", null, classify)}
      ${attempt("anon_refresh", "anon", null, refresh)}
      ${attempt("member_read", "authenticated", MEMBER, readCounts)}
      ${attempt("member_insert", "authenticated", MEMBER, addCount)}
      ${attempt("member_refresh", "authenticated", MEMBER, refresh)}
      ${attempt("operator_read", "authenticated", OPERATOR, readCounts)}
      ${attempt("operator_insert", "authenticated", OPERATOR, addCount)}
      ${attempt("operator_update", "authenticated", OPERATOR, editCount)}
      ${attempt("service_read", "service_role", null, readCounts)}
      ${attempt("service_insert", "service_role", null, addCount)}
      ${attempt("service_classify", "service_role", null, classify)}
      ${attempt("service_refresh", "service_role", null, refresh)}
      select 'ACCESS:' || json_object_agg(key, result) from access;
      rollback;`);

    counts = tagged(out, "COUNTS");
    after = byKey(tagged<Row[]>(out, "AFTER"));
    rerun = tagged(out, "RERUN");
    noCounts = byKey(tagged<Row[]>(out, "NO_COUNTS"));
    changedByCounts = tagged(out, "CHANGED_BY_COUNTS");
    restored = byKey(tagged<Row[]>(out, "RESTORED"));
    countEdit = byKey(tagged<Row[]>(out, "COUNT_EDIT"));
    handEdit = tagged(out, "HAND_EDIT");
    privileges = tagged(out, "PRIVILEGES");
    access = tagged(out, "ACCESS");
  });

  it("seeds only the three operator-approved counts", () => {
    expect(counts).toEqual({ build_battle_box: 10, booster_bundle: 10, three_pack_blister: 12 });
  });

  it.each(PRICED.map((c) => [c.name, c.cents] as const))("%s = %d", (name, cents) => {
    expect(after[name]).toMatchObject({ cents, source: "type_default" });
  });

  it.each(UNPRICED.map((c) => c.name))("%s stays blank", (name) => {
    expect(after[name]).toMatchObject(blank);
  });

  it("uses the type default, not the single product's manual price", () => {
    expect(after.chaos_single_manual).toMatchObject({ cents: 4999, source: "manual" });
    expect(after["Chaos Rising Build & Battle Display"].cents).toBe(2199 * 10);
  });

  it("resolves the unit price by the display's own release era", () => {
    expect(after.blister_swsh).toMatchObject({ cents: 1299 * 12, source: "type_default" });
    expect(after.blister_sv).toMatchObject({ cents: 1499 * 12, source: "type_default" });
    expect(after.undated).toMatchObject(blank);
  });

  it("skips rows with a card number or rarity, and unit types without a count row", () => {
    for (const k of ["numbered", "with_rarity", "no_count_type"]) expect(after[k]).toMatchObject(blank);
  });

  it("applies precedence manual > override > feed > type_default to displays", () => {
    expect(after.manual).toMatchObject({ cents: 7777, source: "manual" });
    expect(after.manual_override).toMatchObject({ cents: 8888, source: "manual" });
    expect(after.override).toMatchObject({ cents: 12345, source: "override" });
    expect(after.override_null).toMatchObject({ cents: null, source: "override" });
    expect(after.feed).toMatchObject({ cents: 5555, source: "feed:test" });
  });

  it("prices unit rows as single units", () => {
    expect(after.unit_bb.cents).toBe(2199);
    expect(after.unit_bundle.cents).toBe(2694);
    expect(after.unit_blister_swsh.cents).toBe(1299);
    expect(after.unit_blister_sv.cents).toBe(1499);
    expect(after.unit_box.cents).toBe(16164);
  });

  it("is idempotent and keeps the return shape", () => {
    expect(Object.keys(rerun).sort()).toEqual(["by_source", "changed"]);
    expect(rerun.changed).toBe(0);
    expect(rerun.by_source.type_default).toBeGreaterThanOrEqual(PRICED.length);
  });

  it("blanks default-priced displays when their count row is missing, and nothing else in the catalog", () => {
    for (const { name } of PRICED) expect(noCounts[name]).toMatchObject(blank);
    for (const k of SPECIAL.map((s) => s.key).filter((k) => !k.startsWith("blister_"))) {
      expect(noCounts[k]).toEqual(after[k]);
    }
    expect(changedByCounts.length).toBeGreaterThanOrEqual(PRICED.length + 2);
    expect(changedByCounts.filter((c) => !c.display)).toEqual([]);
    expect(restored).toEqual(after);
  });

  it("re-derives only displays of the edited type when N changes", () => {
    const moved = Object.keys(after).filter((k) => countEdit[k].cents !== after[k].cents);
    expect(moved.sort()).toEqual(["Temporal Forces 3 Pack Blister Display", "blister_sv", "blister_swsh"].sort());
    expect(countEdit.blister_sv).toMatchObject({ cents: 1499 * 6, source: "type_default" });
  });

  it("clears the writer flag, so a later hand edit is tagged manual", () => {
    expect(handEdit).toBe("manual");
  });

  it("keeps the invariant #8/#9 grant posture", () => {
    expect(privileges).toEqual({
      anon_classifier: false,
      auth_classifier: false,
      service_classifier: true,
      anon_refresh: false,
      auth_refresh: false,
      service_refresh: true,
      refresh_is_definer: true,
      rls: true,
    });
  });

  it("enforces it at runtime: operator read-only, service_role full, everyone else nothing", () => {
    expect(access).toEqual({
      anon_read: "denied",
      anon_insert: "denied",
      anon_classify: "denied",
      anon_refresh: "denied",
      member_read: "rows:0",
      member_insert: "denied",
      member_refresh: "denied",
      operator_read: "rows:3",
      operator_insert: "denied",
      operator_update: "denied",
      service_read: "rows:3",
      service_insert: "rows:1",
      service_classify: "rows:1",
      service_refresh: "rows:1",
    });
  });
});
