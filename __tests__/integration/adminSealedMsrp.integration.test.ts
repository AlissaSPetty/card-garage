// DB-backed tests for 20261122000000_admin_sealed_msrp.sql:
//   * admin_sealed_msrp / admin_sealed_msrp_counts: membership identical to
//     pokemon_sealed_products_browse, era edges, status, count totals;
//   * admin_sealed_msrp_bulk(): set / clear / blank, hand-entered protection,
//     source-only change, override rows, validation, caps, ineligible ids,
//     idempotence, and a later refresh leaving every result alone;
//   * invariant #8/#9 posture, exercised as each role.
//
// How: one psql session inside the local Supabase db container. Whichever of
// the four migrations it needs is missing is applied INSIDE the transaction;
// everything ROLLS BACK.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js --runInBand adminSealedMsrp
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
    "Skipping adminSealedMsrp.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const migration = (file: string) => readFileSync(join(__dirname, "../../supabase/migrations", file), "utf8");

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

/** SQL for whichever of the migrations the stack does not have yet, in order. */
function ensureMigrationsSql(): string {
  const have = psql(`
    select not public.sealed_product_excluded('X Booster Bundle Display', null);
    select to_regproc('public.refresh_sealed_retail_price_defaults') is not null;
    select to_regclass('public.sealed_msrp_display_unit_count') is not null;
    select to_regclass('public.admin_sealed_msrp') is not null;`)
    .trim()
    .split("\n");
  return [
    "20261115000000_sealed_include_displays.sql",
    "20261120000000_sealed_retail_price_defaults.sql",
    "20261121000000_sealed_display_msrp.sql",
    "20261122000000_admin_sealed_msrp.sql",
  ]
    .filter((_, i) => have[i] !== "t")
    .map(migration)
    .join("\n");
}

type Seed = { key: string; name: string; release: string | null; cents?: number; cardNumber?: string; rarity?: string };

const TYPED = "ASM Test Booster Box"; // SV default 16164, SWSH 14364
const UNTYPED = "ASM Test Premium Collection"; // no product type, so no default
const DISPLAY = "ASM Test Booster Bundle Display"; // SV default 10 x 2694

const SEEDS: Seed[] = [
  { key: "untyped", name: UNTYPED, release: "2024-05-24" },
  { key: "typed", name: TYPED, release: "2024-05-24" },
  { key: "display", name: DISPLAY, release: "2024-05-24" },
  { key: "manual", name: TYPED, release: "2024-05-24", cents: 7777 },
  { key: "manual_untyped", name: UNTYPED, release: "2024-05-24", cents: 8888 },
  { key: "null_override", name: TYPED, release: "2024-05-24" },
  { key: "priced_override", name: TYPED, release: "2024-05-24" },
  { key: "era_sv", name: UNTYPED, release: "2023-03-31" },
  { key: "era_swsh_last", name: UNTYPED, release: "2023-03-30" },
  { key: "era_swsh", name: UNTYPED, release: "2020-02-07" },
  { key: "era_older", name: UNTYPED, release: "2020-02-06" },
  { key: "era_undated", name: UNTYPED, release: null },
  // Not in the sealed catalog.
  { key: "single", name: "ASM Test Pikachu", release: "2024-05-24", cardNumber: "001/100", rarity: "Common" },
  { key: "case", name: "ASM Test Booster Box Case", release: "2024-05-24" },
  { key: "code_card", name: "ASM Test Code Card - Booster Pack", release: "2024-05-24" },
];

const indexOf = (key: string) => {
  const i = SEEDS.findIndex((s) => s.key === key);
  if (i < 0) throw new Error(`unknown seed ${key}`);
  return i;
};
const uuid = (i: number) => `00000000-0000-4000-8122-${String(i + 1).padStart(12, "0")}`;
const idOf = (key: string) => uuid(indexOf(key));
const pidOf = (key: string) => 981_220_000 + indexOf(key);
const UNKNOWN_ID = "00000000-0000-4000-8122-0000000fffff";
const OPERATOR = "00000000-0000-4000-8122-00000000aaaa";
const MEMBER = "00000000-0000-4000-8122-00000000bbbb";

type Row = { cents: number | null; source: string | null; status: string | null; era: string | null; override: string };
type Rows = Record<string, Row>;
type Result = {
  action: string;
  requested: number;
  processed: number;
  skipped: { hand_entered: number; not_sealed: number; unchanged: number };
  skipped_items: { id: string; reason: string }[];
};

/** `override`: 'none' | 'null' | the cents of the override row. */
const rowsSql = (tag: string) => `
select '${tag}:' || json_object_agg(x.key, json_build_object(
         'cents', c.retail_price_cents, 'source', c.retail_price_source, 'status', v.status, 'era', v.era,
         'override', case when o.tcgplayer_product_id is null then 'none' else coalesce(o.retail_price_cents::text, 'null') end))
  from (values ${SEEDS.map((s, i) => `('${uuid(i)}'::uuid, ${q(s.key)})`).join(", ")}) as x(id, key)
  join public.pokemon_card_images c on c.id = x.id
  left join public.admin_sealed_msrp v on v.id = x.id
  left join public.sealed_retail_price_override o on o.tcgplayer_product_id = c.tcgplayer_product_id;`;

const ids = (...keys: string[]) => `array[${keys.map((k) => `'${idOf(k)}'`).join(",")}]::uuid[]`;

describeIfEnabled("admin_sealed_msrp", () => {
  let out: string;
  const rows = (tag: string) => tagged<Rows>(out, tag);
  const result = (tag: string) => tagged<Result>(out, tag);
  const skips = (over: Partial<Result["skipped"]> = {}) => ({ hand_entered: 0, not_sealed: 0, unchanged: 0, ...over });

  beforeAll(() => {
    const seed = SEEDS.map(
      (s, i) =>
        `insert into public.pokemon_card_images (id, name, card_number, rarity, card_set, series, tcgplayer_product_id, set_release_date, retail_price_cents)
         values ('${uuid(i)}', ${q(s.name)}, ${q(s.cardNumber ?? "")}, ${q(s.rarity ?? null)}, 'ASM Test Set', 'ASM Test Series', ${pidOf(s.key)},
                 ${s.release ? `'${s.release}'::date` : "null"}, ${s.cents ?? "null"});`,
    ).join("\n");

    const call = (tag: string, idsSql: string, args: string) =>
      `select '${tag}:' || public.admin_sealed_msrp_bulk(${idsSql}, ${args})::text;`;
    // One step = one call + the state after it, undone before the next step.
    const step = (tag: string, ...sql: string[]) =>
      `savepoint s; ${sql.join("\n")} ${rowsSql(`${tag}_ROWS`)} rollback to savepoint s;`;
    const refresh = "select public.refresh_sealed_retail_price_defaults();";
    const attempt = (key: string, role: string, uid: string | null, sql: string) =>
      `insert into access values (${q(key)}, pg_temp.attempt(${q(role)}, ${q(uid)}, ${q(sql)}));`;
    const error = (key: string, args: string) =>
      attempt(key, "authenticated", OPERATOR, `select public.admin_sealed_msrp_bulk(${args})`);

    const readRows = "select id from public.admin_sealed_msrp limit 5";
    const readCounts = "select n from public.admin_sealed_msrp_counts limit 5";
    const setOne = `select public.admin_sealed_msrp_bulk(${ids("untyped")}, 'set', 100)`;
    const roles: [string, string, string | null][] = [
      ["anon", "anon", null],
      ["member", "authenticated", MEMBER],
      ["operator", "authenticated", OPERATOR],
      ["service", "service_role", null],
    ];
    const many = (n: number) => `array(select gen_random_uuid() from generate_series(1, ${n}))`;

    out = psql(`
      begin;
      ${ensureMigrationsSql()}
      insert into auth.users (id, email) values ('${OPERATOR}', 'asm-operator@example.test'), ('${MEMBER}', 'asm-member@example.test');
      update public.profiles set is_operator = true where id = '${OPERATOR}';
      ${seed}
      insert into public.sealed_retail_price_override (tcgplayer_product_id, retail_price_cents, reason) values
        (${pidOf("null_override")}, null, 'test'), (${pidOf("priced_override")}, 12345, 'test');
      ${refresh}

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
      when others then
        return sqlerrm;
      end $f$;
      savepoint access;
      ${roles.map(([k, r, u]) => [attempt(`${k}_rows`, r, u, readRows), attempt(`${k}_counts`, r, u, readCounts), attempt(`${k}_set`, r, u, setOne)].join("\n")).join("\n")}
      ${attempt("member_bad_args", "authenticated", MEMBER, "select public.admin_sealed_msrp_bulk(null, 'nope')")}
      ${attempt("operator_view_write", "authenticated", OPERATOR, "update public.admin_sealed_msrp set retail_price_cents = 1")}
      ${attempt("operator_table_write", "authenticated", OPERATOR, `with u as (update public.pokemon_card_images set retail_price_cents = 1 where id = '${idOf("untyped")}' returning 1) select * from u`)}
      ${error("empty", "'{}'::uuid[], 'set', 100")}
      ${error("null_list", "null, 'set', 100")}
      ${error("over_cap", `${many(201)}, 'set', 100`)}
      ${error("over_cap_duplicates", `array_fill('${idOf("untyped")}'::uuid, array[201]), 'set', 100`)}
      ${error("at_cap", `${many(200)}, 'set', 100`)}
      ${error("bad_action", `${ids("untyped")}, 'nope'`)}
      ${error("null_action", `${ids("untyped")}, null`)}
      ${error("no_price", `${ids("untyped")}, 'set'`)}
      ${error("zero", `${ids("untyped")}, 'set', 0`)}
      ${error("negative", `${ids("untyped")}, 'set', -5`)}
      ${error("over_max", `${ids("untyped")}, 'set', 1000001`)}
      ${error("max", `${ids("untyped")}, 'set', 1000000`)}
      ${error("clear_with_price", `${ids("untyped")}, 'clear', 100`)}
      select 'ACCESS:' || json_object_agg(key, result) from access;
      rollback to savepoint access;

      -- Everything below runs as the function owner with the operator's JWT, so
      -- the state queries see every table.
      select set_config('request.jwt.claims', '{"sub":"${OPERATOR}","role":"authenticated"}', true);
      select 'MEMBERSHIP:' || json_build_object(
        'rows', (select count(*) from public.admin_sealed_msrp),
        'browse', (select count(*) from public.pokemon_sealed_products_browse),
        'missing_from_view', (select count(*) from public.pokemon_sealed_products_browse b where not exists (select 1 from public.admin_sealed_msrp a where a.id = b.id)),
        'counted', (select sum(n) from public.admin_sealed_msrp_counts),
        'counted_missing', (select sum(n) from public.admin_sealed_msrp_counts where status = 'missing'),
        'missing', (select count(*) from public.admin_sealed_msrp where status = 'missing'),
        'count_rows', (select count(*) from public.admin_sealed_msrp_counts));
      ${rowsSql("START")}

      ${step("SET", call("SET", ids("untyped", "typed", "display", "manual", "null_override", "priced_override"), "'set', 5000"), refresh)}
      ${step("SET_OVER", call("SET_OVER", ids("manual", "manual_untyped", "priced_override"), "'set', 5000, true"), refresh)}
      ${step("SOURCE_ONLY", call("SOURCE_ONLY", ids("typed"), "'set', 16164"), refresh)}
      ${step("SET_TWICE", call("SET_FIRST", ids("untyped"), "'set', 5000"), call("SET_TWICE", ids("untyped"), "'set', 5000, true"))}
      ${step("INELIGIBLE", call("INELIGIBLE", `${ids("single", "case", "code_card", "untyped", "untyped")} || array['${UNKNOWN_ID}', null]::uuid[]`, "'set', 5000"))}

      ${step("CLEAR", call("CLEAR", ids("manual", "manual_untyped", "null_override", "priced_override", "typed", "untyped"), "'clear'"), refresh)}
      ${step("CLEAR_OVERRIDE", call("CO1", ids("priced_override"), "'set', 5000, true"), call("CO2", ids("priced_override"), "'clear'"))}

      ${step("BLANK", call("BLANK", ids("typed", "display", "manual", "untyped", "priced_override", "null_override"), "'blank'"), refresh, call("BLANK_AGAIN", ids("typed", "display"), "'blank'"))}
      ${step("BLANK_CLEAR", call("BC1", ids("typed", "display", "manual"), "'blank'"), call("BC2", ids("typed", "display", "manual"), "'clear'"))}
      ${step("BLANK_SET", call("BS1", ids("typed", "display"), "'blank'"), call("BS2", ids("typed", "display"), "'set', 5000"), refresh)}

      -- Nothing but the named rows moves, catalog-wide.
      create temp table before_all on commit drop as select id, retail_price_cents c, retail_price_source s from public.pokemon_card_images;
      select public.admin_sealed_msrp_bulk(${ids("typed")}, 'blank');
      select 'COLLATERAL:' || json_agg(b.id) from before_all b join public.pokemon_card_images c using (id)
       where (b.c, b.s) is distinct from (c.retail_price_cents, c.retail_price_source);
      -- The refresh inside clear/blank must not leave its writer flag on.
      update public.pokemon_card_images set retail_price_cents = 4321 where id = '${idOf("untyped")}';
      select 'HAND_EDIT:' || to_json(retail_price_source) from public.pokemon_card_images where id = '${idOf("untyped")}';
      rollback;`);
  });

  describe("views", () => {
    it("lists exactly the sealed catalog, and the counts add up to it", () => {
      const m = tagged<Record<string, number>>(out, "MEMBERSHIP");
      expect(m.rows).toBeGreaterThan(0);
      expect(m.rows).toBe(m.browse);
      expect(m.missing_from_view).toBe(0);
      expect(m.counted).toBe(m.rows);
      expect(m.counted_missing).toBe(m.missing);
      expect(m.count_rows).toBeLessThan(1000);
    });

    it("derives era at both anchors", () => {
      const r = rows("START");
      expect(["era_sv", "era_swsh_last", "era_swsh", "era_older", "era_undated"].map((k) => r[k].era)).toEqual([
        "sv_me", "swsh", "swsh", "older", "undated",
      ]);
    });

    it("derives status from the stored value and source", () => {
      const r = rows("START");
      expect(r.untyped).toMatchObject({ cents: null, source: null, status: "missing" });
      expect(r.typed).toMatchObject({ cents: 16164, source: "type_default", status: "estimate" });
      expect(r.display).toMatchObject({ cents: 26940, source: "type_default", status: "estimate" });
      expect(r.manual).toMatchObject({ cents: 7777, source: "manual", status: "manual" });
      expect(r.null_override).toMatchObject({ cents: null, source: "override", status: "blanked" });
      expect(r.priced_override).toMatchObject({ cents: 12345, source: "override", status: "override" });
    });

    it("omits singles, cases and code cards", () => {
      for (const k of ["single", "case", "code_card"]) expect(rows("START")[k].status).toBeNull();
    });
  });

  describe("set", () => {
    it("writes manual values, skips hand-entered ones, and survives the next refresh", () => {
      expect(result("SET")).toMatchObject({ action: "set", requested: 6, processed: 4, skipped: skips({ hand_entered: 2 }) });
      expect(result("SET").skipped_items.map((s) => s.id).sort()).toEqual([idOf("manual"), idOf("priced_override")].sort());
      const r = rows("SET_ROWS");
      for (const k of ["untyped", "typed", "display"]) {
        expect(r[k]).toMatchObject({ cents: 5000, source: "manual", status: "manual" });
      }
      expect(r.null_override).toMatchObject({ cents: 5000, source: "manual", override: "none" });
      expect(r.manual).toMatchObject({ cents: 7777, source: "manual" });
      expect(r.priced_override).toMatchObject({ cents: 12345, source: "override" });
    });

    it("replaces hand-entered values with overwrite, leaving a priced override row underneath", () => {
      expect(result("SET_OVER")).toMatchObject({ processed: 3, skipped: skips() });
      const r = rows("SET_OVER_ROWS");
      for (const k of ["manual", "manual_untyped"]) expect(r[k]).toMatchObject({ cents: 5000, source: "manual" });
      expect(r.priced_override).toMatchObject({ cents: 5000, source: "manual", override: "12345" });
    });

    it("turns a default into a manual value even when the price is the same", () => {
      expect(result("SOURCE_ONLY")).toMatchObject({ processed: 1, skipped: skips() });
      expect(rows("SOURCE_ONLY_ROWS").typed).toMatchObject({ cents: 16164, source: "manual", status: "manual" });
    });

    it("is idempotent", () => {
      expect(result("SET_FIRST").processed).toBe(1);
      expect(result("SET_TWICE")).toMatchObject({ processed: 0, skipped: skips({ unchanged: 1 }) });
      expect(rows("SET_TWICE_ROWS").untyped).toMatchObject({ cents: 5000, source: "manual" });
    });

    it("skips and reports ids outside the sealed catalog, and counts duplicates once", () => {
      const res = result("INELIGIBLE");
      expect(res).toMatchObject({ requested: 6, processed: 1, skipped: skips({ not_sealed: 5 }) });
      const r = rows("INELIGIBLE_ROWS");
      for (const k of ["single", "case", "code_card"]) expect(r[k]).toMatchObject({ cents: null, source: null });
      expect(r.untyped.cents).toBe(5000);
    });
  });

  describe("clear", () => {
    it("re-derives the default at once and removes a NULL override; leaves automatic rows alone", () => {
      expect(result("CLEAR")).toMatchObject({ requested: 6, processed: 3, skipped: skips({ unchanged: 3 }) });
      const r = rows("CLEAR_ROWS");
      expect(r.manual).toMatchObject({ cents: 16164, source: "type_default" });
      expect(r.manual_untyped).toMatchObject({ cents: null, source: null, status: "missing" });
      expect(r.null_override).toMatchObject({ cents: 16164, source: "type_default", override: "none" });
      for (const k of ["priced_override", "typed", "untyped"]) expect(r[k]).toEqual(rows("START")[k]);
    });

    it("falls back to a priced override that sat under the manual value", () => {
      expect(rows("CLEAR_OVERRIDE_ROWS").priced_override).toMatchObject({ cents: 12345, source: "override", override: "12345" });
    });
  });

  describe("blank", () => {
    it("removes any value, keeps the default away, and survives the next refresh", () => {
      expect(result("BLANK")).toMatchObject({ requested: 6, processed: 5, skipped: skips({ unchanged: 1 }) });
      const r = rows("BLANK_ROWS");
      for (const k of ["typed", "display", "manual", "untyped", "priced_override", "null_override"]) {
        expect(r[k]).toMatchObject({ cents: null, source: "override", status: "blanked", override: "null" });
      }
      expect(result("BLANK_AGAIN")).toMatchObject({ processed: 0, skipped: skips({ unchanged: 2 }) });
    });

    it("round-trips: clear brings the default back, for a unit and a display", () => {
      const r = rows("BLANK_CLEAR_ROWS");
      expect(r.typed).toEqual(rows("START").typed);
      expect(r.display).toEqual(rows("START").display);
      expect(r.manual).toMatchObject({ cents: 16164, source: "type_default", override: "none" });
    });

    it("round-trips: set replaces the blank", () => {
      const r = rows("BLANK_SET_ROWS");
      for (const k of ["typed", "display"]) {
        expect(r[k]).toMatchObject({ cents: 5000, source: "manual", override: "none" });
      }
    });

    it("touches no other product, and leaves later hand edits tagged manual", () => {
      expect(tagged<string[]>(out, "COLLATERAL")).toEqual([idOf("typed")]);
      expect(tagged<string>(out, "HAND_EDIT")).toBe("manual");
    });
  });

  describe("access and validation", () => {
    const access = (key: string) => tagged<Record<string, string>>(out, "ACCESS")[key];

    it("lets only an operator read or write; service_role can read", () => {
      const got = Object.fromEntries(
        ["anon", "member", "operator", "service"].map((r) => [r, ["rows", "counts", "set"].map((a) => access(`${r}_${a}`))]),
      );
      const refused = "admin_sealed_msrp_bulk: operator only";
      expect(got).toEqual({
        anon: ["denied", "denied", "denied"],
        member: ["rows:0", "rows:0", refused],
        operator: ["rows:5", "rows:5", "rows:1"],
        service: ["rows:5", "rows:5", refused], // no auth.uid(), so no operator
      });
    });

    it("checks the operator before anything else, and offers no other write path", () => {
      expect(access("member_bad_args")).toBe("admin_sealed_msrp_bulk: operator only");
      expect(access("operator_view_write")).toMatch(/cannot update view/);
      expect(access("operator_table_write")).toMatch(/^(denied|rows:0)$/);
    });

    it("refuses an empty or over-cap list and accepts exactly 200", () => {
      expect(access("empty")).toMatch(/empty list/);
      expect(access("null_list")).toMatch(/empty list/);
      expect(access("over_cap")).toMatch(/201 products requested, the per-call cap is 200/);
      expect(access("over_cap_duplicates")).toMatch(/201 products requested/);
      expect(access("at_cap")).toBe("rows:1");
    });

    it("refuses bad actions and prices outside 1..1000000 cents", () => {
      expect(access("bad_action")).toMatch(/invalid action/);
      expect(access("null_action")).toMatch(/invalid action/);
      for (const k of ["no_price", "zero", "negative", "over_max"]) {
        expect(access(k)).toMatch(/price must be between 1 and 1000000 cents/);
      }
      expect(access("max")).toBe("rows:1");
      expect(access("clear_with_price")).toMatch(/clear takes no price/);
    });
  });
});
