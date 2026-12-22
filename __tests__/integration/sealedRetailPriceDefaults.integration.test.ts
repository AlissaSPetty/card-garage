// DB-backed tests for 20261120000000_sealed_retail_price_defaults.sql:
//   * sealed_msrp_product_type() — the narrow MSRP classifier, against real
//     catalog product-name shapes (positives AND the conservative negatives:
//     cases, displays, sets-of-N, store exclusives, collections, vintage ...);
//   * refresh_sealed_retail_price_defaults() — era resolution, precedence
//     (manual > override > feed > type_default), idempotence;
//   * trg_apply_retail_price_provenance — hand edits tagged 'manual';
//   * invariant #8/#9 grant posture.
//
// How: one psql session inside the local Supabase db container. If the
// migration is not applied yet it is applied INSIDE the transaction; rows are
// seeded, outcomes read back as JSON, then everything ROLLS BACK.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js --runInBand sealedRetailPriceDefaults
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
    "Skipping sealedRetailPriceDefaults.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION_SQL = readFileSync(
  join(__dirname, "../../supabase/migrations/20261120000000_sealed_retail_price_defaults.sql"),
  "utf8",
);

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

/** Applies the migration inside the caller's transaction when not yet applied. */
function ensureMigrationSql(): string {
  const applied = psql(`select to_regproc('public.refresh_sealed_retail_price_defaults') is not null;`).trim() === "t";
  return applied ? "" : MIGRATION_SQL;
}

// Real catalog names (local stack, 2026-12-10) unless marked synthetic.
const CLASSIFY: [string, string | null][] = [
  ["Surging Sparks Booster Box", "booster_box"],
  ["XY Fates Collide Booster Box", "booster_box"],
  ["Mega Evolution Elite Trainer Box [Mega Lucario]", "elite_trainer_box"],
  ["Battle Styles Elite Trainer Box [Rapid Strike Urshifu] (Blue)", "elite_trainer_box"],
  ["Elite Trainer Box [Groudon]", "elite_trainer_box"],
  ["Evolving Skies Pokemon Center Elite Trainer Box [Glaceon/Vaporeon/Sylveon/Espeon] (Exclusive)", "pokemon_center_etb"],
  ["Perfect Order Pokemon Center Elite Trainer Box", "pokemon_center_etb"],
  ["Surging Sparks Booster Bundle (LGS)", "booster_bundle"],
  ["Prismatic Evolutions Booster Bundle", "booster_bundle"],
  ["Destined Rivals Booster Pack", "booster_pack"],
  ["Pitch Black Sleeved Booster Pack", "sleeved_booster_pack"],
  ["Chaos Rising Build & Battle Box", "build_battle_box"],
  ["Paradox Rift Build & Battle Stadium", "build_battle_stadium"],
  ["Paldea Evolved 3 Pack Blister [Tinkatink]", "three_pack_blister"],
  ["Chaos Rising 3-Pack Blister [Charmeleon]", "three_pack_blister"],
  ["Surging Sparks 3 Pack Blisters [Zapdos]", "three_pack_blister"],
  ["Lost Origin Premium Checklane Blister [Torterra]", "premium_checklane_blister"],
  ["Silver Tempest Single Pack Blister [Cranidos]", "checklane_blister"],
  // Conservative NULLs: multi-unit / partial / extras / exclusives / vintage.
  ["Surging Sparks Booster Box Case", null],
  ["Evolving Skies Half Booster Box", null],
  ["Journey Together Enhanced Booster Box", null],
  ["Paldea Evolved Pokemon Center Elite Trainer Box (Exclusive) Case", null],
  ["Evolving Skies Elite Trainer Box [Set of 2]", null],
  ["Astral Radiance Sleeved Booster Pack Art Bundle [Set of 5]", null],
  ["Stellar Crown Sleeved Booster Master Carton", null],
  ["Crown Zenith Pokemon Center Elite Trainer Box Plus", null],
  ["Prismatic Evolutions Elite Trainer Box (Dollar General Exclusive)", null],
  ["Fusion Strike Elite Trainer Box & 6 Bonus Cards (Sam's Club)", null],
  ["Costco Pokemon Evolving Skies Elite Trainer Box and Tin", null],
  ["Prismatic Evolutions Booster Bundle + Surprise Box Bundle (Sam's Club)", null],
  ["Greninja ex Battle Deck & 2 Booster Bundle", null],
  ["Trick or Trade BOOster Bundle 2024 (120 ct)", null],
  ["Flashfire Collector Pin 3 Pack Blister [Mega Charizard X]", null],
  ["Gym Heroes Booster Box [1st Edition]", null],
  ["Base Set Booster Box [Revised Unlimited Edition]", null],
  ["DEV SEED Scarlet & Violet Booster Box", null],
  ["Forbidden Light 3-Card Booster Pack", null],
  ["Celebrations Booster Pack", null],
  ["McDonald's 25th Anniversary Booster Pack", null],
  ["Scarlet & Violet Ultra-Premium Collection", null], // synthetic
  ["Paldean Fates Tins [Set of 3]", null], // synthetic
  ["Crown Zenith Mini Tin Display", null], // synthetic
  ["Code Card - Booster Box", null], // synthetic
  ["", null],
];

describeIfEnabled("sealed_msrp_product_type()", () => {
  let got: Record<string, string | null>;

  beforeAll(() => {
    const values = CLASSIFY.map(([n], i) => `(${i}, ${q(n)})`).join(", ");
    const out = psql(`
      begin;
      ${ensureMigrationSql()}
      select 'CLS:' || json_object_agg(x.i, public.sealed_msrp_product_type(x.n))
        from (values ${values}) as x(i, n);
      rollback;`);
    got = tagged<Record<string, string | null>>(out, "CLS");
  });

  it.each(CLASSIFY.map(([n, t], i) => [n, t, i] as const))("%s -> %s", (_n, expected, i) => {
    expect(got[String(i)]).toBe(expected);
  });
});

type Row = { key: string; cents: number | null; source: string | null };

// Synthetic products in the seeded set; ids are far outside real tcgplayer ids.
const PID = (i: number) => 981_140_000 + i;
const SEEDS: { key: string; name: string; release: string | null; cardNumber?: string; rarity?: string; cents?: number }[] = [
  { key: "etb_sv", name: "SRP Test Elite Trainer Box", release: "2024-05-24" },
  { key: "etb_me", name: "SRP Test Elite Trainer Box [Mega Test]", release: "2026-07-17" },
  { key: "etb_swsh_unknown", name: "SRP Test2 Elite Trainer Box", release: "2021-06-18" },
  { key: "box_swsh", name: "SRP Test Booster Box", release: "2021-06-18" },
  { key: "box_sv", name: "SRP Test2 Booster Box", release: "2024-11-08" },
  { key: "box_pre_era", name: "SRP Test3 Booster Box", release: "2019-05-03" },
  { key: "box_no_release", name: "SRP Test4 Booster Box", release: null },
  { key: "box_case", name: "SRP Test Booster Box Case", release: "2024-11-08" },
  { key: "single_named_etb", name: "SRP Test Elite Trainer Box", release: "2024-05-24", cardNumber: "001/100" },
  { key: "numberless_rarity", name: "SRP Test5 Booster Box", release: "2024-05-24", rarity: "Promo" },
  { key: "manual", name: "SRP Test6 Booster Box", release: "2024-11-08", cents: 7777 },
  { key: "override", name: "SRP Test7 Booster Box", release: "2024-11-08" },
  { key: "override_null", name: "SRP Test8 Booster Box", release: "2024-11-08" },
  { key: "override_manual", name: "SRP Test9 Booster Box", release: "2024-11-08", cents: 8888 },
  { key: "override_unclassified", name: "SRP Test Ultra-Premium Collection", release: "2024-11-08" },
  { key: "feed", name: "SRP Test10 Booster Box", release: "2024-11-08" },
  { key: "hand_edit_after", name: "SRP Test11 Booster Box", release: "2024-11-08" },
  { key: "override_removed", name: "SRP Test12 Booster Box", release: "2024-11-08" },
];

const uuid = (i: number) => `00000000-0000-4000-8114-${String(i + 1).padStart(12, "0")}`;
const idOf = (key: string) => uuid(SEEDS.findIndex((s) => s.key === key));
const pidOf = (key: string) => PID(SEEDS.findIndex((s) => s.key === key));

const rowsSql = (tag: string) => `
select '${tag}:' || json_agg(json_build_object('key', x.key, 'cents', p.retail_price_cents, 'source', p.retail_price_source) order by x.key)
  from (values ${SEEDS.map((s, i) => `('${uuid(i)}'::uuid, '${s.key}')`).join(", ")}) as x(id, key)
  join public.pokemon_card_images p on p.id = x.id;`;

describeIfEnabled("refresh_sealed_retail_price_defaults()", () => {
  let initial: Record<string, Row>;
  let after: Record<string, Row>;
  let rerunChanged: number;
  let priceEdit: Row;
  let handEdit: Row;
  let handEditAfterRefresh: Row;
  let overrideRemoved: Row;
  let grants: Record<string, boolean>;

  const byKey = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.key, r]));

  beforeAll(() => {
    const seed = SEEDS.map(
      (s, i) =>
        `insert into public.pokemon_card_images (id, name, card_number, rarity, card_set, series, tcgplayer_product_id, set_release_date, retail_price_cents)
         values ('${uuid(i)}', ${q(s.name)}, ${q(s.cardNumber ?? "")}, ${q(s.rarity ?? null)}, 'SRP Test Set', 'SRP Test Series', ${PID(i)},
                 ${s.release ? `'${s.release}'::date` : "null"}, ${s.cents ?? "null"});`,
    ).join("\n");

    const out = psql(`
      begin;
      ${ensureMigrationSql()}
      ${seed}
      ${rowsSql("INITIAL")}
      insert into public.sealed_retail_price_override (tcgplayer_product_id, retail_price_cents, reason) values
        (${pidOf("override")}, 12345, 'test'),
        (${pidOf("override_null")}, null, 'test: suppress default'),
        (${pidOf("override_manual")}, 11111, 'test: must not beat manual'),
        (${pidOf("override_unclassified")}, 21999, 'test: override on an unclassified product'),
        (${pidOf("override_removed")}, 13000, 'test');
      -- A future feed writer: sets the GUC and writes the source itself.
      select set_config('cardgarage.retail_price_writer', 'feed', true);
      update public.pokemon_card_images set retail_price_cents = 5555, retail_price_source = 'feed:test' where id = '${idOf("feed")}';
      select set_config('cardgarage.retail_price_writer', '', true);
      select public.refresh_sealed_retail_price_defaults();
      ${rowsSql("AFTER")}
      select 'RERUN:' || (public.refresh_sealed_retail_price_defaults() ->> 'changed');

      -- A default price edit re-derives type_default rows WITHOUT tagging them manual.
      update public.sealed_retail_price_default set msrp_cents = 4899 where product_type = 'elite_trainer_box' and effective_from = '2023-03-31';
      select public.refresh_sealed_retail_price_defaults();
      select 'PRICE_EDIT:' || json_build_object('key', 'etb_sv', 'cents', retail_price_cents, 'source', retail_price_source)
        from public.pokemon_card_images where id = '${idOf("etb_sv")}';

      -- A hand edit of a type_default row in the SAME transaction as a refresh
      -- is tagged manual (the refresh clears its writer flag), and survives.
      update public.pokemon_card_images set retail_price_cents = 15000 where id = '${idOf("hand_edit_after")}';
      select 'HAND_EDIT:' || json_build_object('key', 'hand_edit_after', 'cents', retail_price_cents, 'source', retail_price_source)
        from public.pokemon_card_images where id = '${idOf("hand_edit_after")}';
      select public.refresh_sealed_retail_price_defaults();
      select 'HAND_EDIT_AFTER_REFRESH:' || json_build_object('key', 'hand_edit_after', 'cents', retail_price_cents, 'source', retail_price_source)
        from public.pokemon_card_images where id = '${idOf("hand_edit_after")}';

      -- Deleting an override falls back to the type default.
      delete from public.sealed_retail_price_override where tcgplayer_product_id = ${pidOf("override_removed")};
      select public.refresh_sealed_retail_price_defaults();
      select 'OVERRIDE_REMOVED:' || json_build_object('key', 'override_removed', 'cents', retail_price_cents, 'source', retail_price_source)
        from public.pokemon_card_images where id = '${idOf("override_removed")}';

      select 'GRANTS:' || json_build_object(
        'anon_exec_refresh', has_function_privilege('anon', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'auth_exec_refresh', has_function_privilege('authenticated', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'service_exec_refresh', has_function_privilege('service_role', 'public.refresh_sealed_retail_price_defaults()', 'execute'),
        'anon_exec_classifier', has_function_privilege('anon', 'public.sealed_msrp_product_type(text)', 'execute'),
        'anon_select_defaults', has_table_privilege('anon', 'public.sealed_retail_price_default', 'select'),
        'anon_select_overrides', has_table_privilege('anon', 'public.sealed_retail_price_override', 'select'),
        'auth_insert_defaults', has_table_privilege('authenticated', 'public.sealed_retail_price_default', 'insert'),
        'anon_select_source_col', has_column_privilege('anon', 'public.pokemon_card_images', 'retail_price_source', 'select'),
        'rls_defaults', (select relrowsecurity from pg_class where oid = 'public.sealed_retail_price_default'::regclass),
        'rls_overrides', (select relrowsecurity from pg_class where oid = 'public.sealed_retail_price_override'::regclass),
        'cron_job', exists (select 1 from cron.job where jobname = 'refresh-sealed-retail-price-defaults')
      );
      rollback;`);
    initial = byKey(tagged<Row[]>(out, "INITIAL"));
    after = byKey(tagged<Row[]>(out, "AFTER"));
    rerunChanged = Number(tagged<number>(out, "RERUN"));
    priceEdit = tagged<Row>(out, "PRICE_EDIT");
    handEdit = tagged<Row>(out, "HAND_EDIT");
    handEditAfterRefresh = tagged<Row>(out, "HAND_EDIT_AFTER_REFRESH");
    overrideRemoved = tagged<Row>(out, "OVERRIDE_REMOVED");
    grants = tagged<Record<string, boolean>>(out, "GRANTS");
  });

  it("tags a value inserted without a source as manual; leaves blank rows sourceless", () => {
    expect(initial.manual).toEqual({ key: "manual", cents: 7777, source: "manual" });
    expect(initial.etb_sv).toEqual({ key: "etb_sv", cents: null, source: null });
  });

  it("resolves type defaults by release era", () => {
    expect(after.etb_sv).toMatchObject({ cents: 4999, source: "type_default" });
    expect(after.etb_me).toMatchObject({ cents: 4999, source: "type_default" });
    expect(after.box_swsh).toMatchObject({ cents: 14364, source: "type_default" });
    expect(after.box_sv).toMatchObject({ cents: 16164, source: "type_default" });
  });

  it("gives no default for unknown-price eras, pre-era, undated, multi-unit, or non-tight-sealed rows", () => {
    for (const k of ["etb_swsh_unknown", "box_pre_era", "box_no_release", "box_case", "single_named_etb", "numberless_rarity"]) {
      expect(after[k]).toMatchObject({ cents: null, source: null });
    }
  });

  it("applies precedence manual > override > feed > type_default", () => {
    expect(after.manual).toMatchObject({ cents: 7777, source: "manual" });
    expect(after.override_manual).toMatchObject({ cents: 8888, source: "manual" });
    expect(after.override).toMatchObject({ cents: 12345, source: "override" });
    expect(after.override_null).toMatchObject({ cents: null, source: "override" });
    expect(after.override_unclassified).toMatchObject({ cents: 21999, source: "override" });
    expect(after.feed).toMatchObject({ cents: 5555, source: "feed:test" });
  });

  it("is idempotent", () => {
    expect(rerunChanged).toBe(0);
  });

  it("re-derives type_default rows when a default price changes (not tagged manual)", () => {
    expect(priceEdit).toMatchObject({ cents: 4899, source: "type_default" });
  });

  it("tags a hand edit as manual even in the same transaction as a refresh, and keeps it", () => {
    expect(handEdit).toMatchObject({ cents: 15000, source: "manual" });
    expect(handEditAfterRefresh).toMatchObject({ cents: 15000, source: "manual" });
  });

  it("falls back to the type default when an override is deleted", () => {
    expect(overrideRemoved).toMatchObject({ cents: 16164, source: "type_default" });
  });

  it("keeps the invariant #8/#9 posture", () => {
    expect(grants).toEqual({
      anon_exec_refresh: false,
      auth_exec_refresh: false,
      service_exec_refresh: true,
      anon_exec_classifier: false,
      anon_select_defaults: false,
      anon_select_overrides: false,
      auth_insert_defaults: false,
      anon_select_source_col: true,
      rls_defaults: true,
      rls_overrides: true,
      cron_job: true,
    });
  });
});
