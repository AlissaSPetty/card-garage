// DB-backed tests for sealed-unit-identity:
//   * 20261111000000_sealed_unit_identity_schema.sql — listing_title columns;
//   * 20261112000000_sealed_unit_identity_cleanup.sql — the one-off DELETE of
//     browse_estimate comps (and the same products' browse_estimate snapshots)
//     on TIGHT-sealed case / display / set_of_n products.
//
// How: seeds rows, runs the cleanup migration's SQL VERBATIM (twice — the
// second run must be a no-op), reads the outcome back as JSON, then ROLLS
// BACK — one psql session inside the local Supabase db container (same
// harness as pptFrozenCompsCleanup.integration.test.ts). Assertions are scoped
// to the seeded ids. A second test runs the migration's marked predicate block
// over a fixture catalog and asserts it selects exactly the names the
// TypeScript sealedCatalogClass() puts in case | display | set_of_n.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npx jest -c jest.integration.config.js --runInBand sealedUnitIdentityCleanup
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sealedCatalogClass } from "../../supabase/functions/_shared/listing/sealed_unit_class";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping sealedUnitIdentityCleanup.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION_SQL = readFileSync(
  join(__dirname, "../../supabase/migrations/20261112000000_sealed_unit_identity_cleanup.sql"),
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

type Comp = { source: string | null; snaps: { source: string; n: number }[] };
type Seed = {
  key: string;
  name: string;
  cardNumber?: string;
  rarity?: string | null;
  comp: Comp | null;
  /** browse_estimate snapshots with no comp row (history only). */
  orphanBeSnaps?: number;
  expectCompDeleted: boolean;
  /** browse_estimate snapshots expected to remain after the cleanup. */
  expectBeSnapsLeft: number;
};

const SEEDS: Seed[] = [
  { key: "case_be", name: "SUI Lost Origin Booster Box Case",
    comp: { source: "browse_estimate", snaps: [{ source: "browse_estimate", n: 2 }, { source: "observed", n: 1 }] },
    expectCompDeleted: true, expectBeSnapsLeft: 0 },
  { key: "display_be", name: "SUI Crown Zenith Mini Tin Display",
    comp: { source: "browse_estimate", snaps: [{ source: "browse_estimate", n: 1 }] },
    expectCompDeleted: true, expectBeSnapsLeft: 0 },
  { key: "set_of_n_be", name: "SUI Paldean Fates Tins [Set of 3]",
    comp: { source: "browse_estimate", snaps: [{ source: "browse_estimate", n: 3 }] },
    orphanBeSnaps: 2, expectCompDeleted: true, expectBeSnapsLeft: 0 },
  { key: "set_of_2_paren_be", name: "SUI Mega Mewtwo Collection (Set of 2)",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: true, expectBeSnapsLeft: 0 },
  { key: "bundle_of_n_be", name: "SUI Art Bundle [Bundle of 4]",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: true, expectBeSnapsLeft: 0 },
  // KEPT: comp from another source (its old browse_estimate history stays — plan scope).
  { key: "case_pricecharting", name: "SUI Pitch Black Booster Box Case",
    comp: { source: "pricecharting", snaps: [{ source: "browse_estimate", n: 2 }] },
    expectCompDeleted: false, expectBeSnapsLeft: 2 },
  { key: "case_observed", name: "SUI Pitch Black Elite Trainer Box Case",
    comp: { source: "observed", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  // KEPT: single-unit sealed product.
  { key: "single_be", name: "SUI Lost Origin Booster Box",
    comp: { source: "browse_estimate", snaps: [{ source: "browse_estimate", n: 1 }] },
    expectCompDeleted: false, expectBeSnapsLeft: 1 },
  { key: "retail_multi_be", name: "SUI Costco Galar Pals Mini Tins 5-Pack",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  // KEPT: not TIGHT sealed.
  { key: "numberless_single_case", name: "SUI World Championship Deck Case", rarity: "Promo",
    comp: { source: "browse_estimate", snaps: [{ source: "browse_estimate", n: 1 }] },
    expectCompDeleted: false, expectBeSnapsLeft: 1 },
  { key: "code_card_case", name: "SUI Code Card - Booster Box Case",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  { key: "numbered_case", name: "SUI Case Card", cardNumber: "001/100",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  // KEPT: "case" words that are not a case of product.
  { key: "pencil_case", name: "SUI Back to School Pencil Case",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  { key: "case_file", name: "SUI Detective Pikachu Charizard GX Case File",
    comp: { source: "browse_estimate", snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
  // KEPT: verified-empty placeholder (source null) on a case product.
  { key: "case_placeholder", name: "SUI Fusion Strike Booster Box Case",
    comp: { source: null, snaps: [] }, expectCompDeleted: false, expectBeSnapsLeft: 0 },
];

const uuid = (i: number) => `00000000-0000-4000-8112-${String(i + 1).padStart(12, "0")}`;

function seedSql(): string {
  const out: string[] = [];
  SEEDS.forEach((s, i) => {
    const id = uuid(i);
    out.push(
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents, rarity)
       values ('${id}', ${q(s.name)}, ${q(s.cardNumber ?? "")}, 'SUI Test Set', 'SUI Test Series', ${981_120_000 + i}, 50000, ${q(s.rarity ?? null)});`,
    );
    if (s.comp) {
      const valued = s.comp.source != null;
      out.push(
        `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
         values ('${id}', 'Normal', ${q(s.name)}, ${valued ? 1234 : "null"}, ${valued ? 12 : 0}, ${q(s.comp.source)});`,
      );
      for (const sn of s.comp.snaps) {
        for (let k = 0; k < sn.n; k++) {
          out.push(
            `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, market_sold_comp_id, average_price_cents, sample_size, source, ingested_at)
             select '${id}', 'Normal', id, 1234, 12, '${sn.source}', now() - interval '${k + 1} day'
               from public.market_sold_comps where pokemon_card_image_id = '${id}' and card_type = 'Normal';`,
          );
        }
      }
    }
    for (let k = 0; k < (s.orphanBeSnaps ?? 0); k++) {
      out.push(
        `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
         values ('${id}', 'Normal', 999, 5, 'browse_estimate', now() - interval '${40 + k} day');`,
      );
    }
  });
  return out.join("\n");
}

const outcomeSql = (tag: string) => `
select '${tag}:' || coalesce(json_agg(json_build_object(
  'key', x.key,
  'comps', (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = x.id),
  'be_snaps', (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = x.id and s.source = 'browse_estimate'),
  'other_snaps', (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = x.id and s.source <> 'browse_estimate'),
  'other_snaps_detached', (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = x.id and s.source <> 'browse_estimate' and s.market_sold_comp_id is null)
) order by x.key), '[]')
from (values ${SEEDS.map((s, i) => `('${uuid(i)}'::uuid, '${s.key}')`).join(", ")}) as x(id, key);`;

type Outcome = { key: string; comps: number; be_snaps: number; other_snaps: number; other_snaps_detached: number };

function parseTag(out: string, tag: string): Outcome[] {
  const line = out.split("\n").find((l) => l.startsWith(`${tag}:`));
  if (!line) throw new Error(`no ${tag} line in:\n${out}`);
  return JSON.parse(line.slice(tag.length + 1));
}

describeIfEnabled("20261111000000 schema", () => {
  it("adds nullable listing_title text to market_listing_qty_observations and market_observed_sales", () => {
    const out = psql(`
      select table_name || ':' || data_type || ':' || is_nullable
        from information_schema.columns
       where table_schema = 'public' and column_name = 'listing_title'
         and table_name in ('market_listing_qty_observations', 'market_observed_sales')
       order by table_name;`);
    expect(out.trim().split("\n")).toEqual([
      "market_listing_qty_observations:text:YES",
      "market_observed_sales:text:YES",
    ]);
  });
});

describeIfEnabled("20261112000000 cleanup", () => {
  let before: Outcome[];
  let after: Outcome[];
  let rerun: Outcome[];
  let notices: string;

  beforeAll(() => {
    const out = psql(`
      begin;
      set client_min_messages = notice;
      ${seedSql()}
      ${outcomeSql("BEFORE")}
      ${MIGRATION_SQL}
      ${outcomeSql("AFTER")}
      ${MIGRATION_SQL}
      ${outcomeSql("RERUN")}
      rollback;`);
    notices = out;
    before = parseTag(out, "BEFORE");
    after = parseTag(out, "AFTER");
    rerun = parseTag(out, "RERUN");
  });

  it("seeded as intended", () => {
    expect(before.find((o) => o.key === "case_be")).toEqual({
      key: "case_be", comps: 1, be_snaps: 2, other_snaps: 1, other_snaps_detached: 0,
    });
    expect(before.find((o) => o.key === "set_of_n_be")!.be_snaps).toBe(5);
  });

  it.each(SEEDS.map((s) => [s.key, s] as const))("%s", (key, s) => {
    const a = after.find((o) => o.key === key)!;
    const b = before.find((o) => o.key === key)!;
    expect(a.comps).toBe(s.expectCompDeleted ? 0 : b.comps);
    expect(a.be_snaps).toBe(s.expectBeSnapsLeft);
    // Non-browse_estimate snapshots are never deleted.
    expect(a.other_snaps).toBe(b.other_snaps);
  });

  it("a kept non-browse_estimate snapshot of a deleted comp is detached by the FK (ON DELETE SET NULL)", () => {
    expect(after.find((o) => o.key === "case_be")!.other_snaps_detached).toBe(1);
  });

  it("is idempotent: a second run changes nothing", () => {
    expect(rerun).toEqual(after);
  });

  it("does not run outside the transaction (rolled back)", () => {
    const out = psql(`select count(*) from public.pokemon_card_images where name like 'SUI %' and id::text like '00000000-0000-4000-8112-%';`);
    expect(out.trim()).toBe("0");
    expect(notices).toBeDefined();
  });
});

describeIfEnabled("migration predicate ↔ sealedCatalogClass() parity", () => {
  it("selects exactly the case | display | set_of_n names", () => {
    const start = MIGRATION_SQL.indexOf("-- >>> sealed unit class predicate");
    const end = MIGRATION_SQL.indexOf("-- <<< sealed unit class predicate");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = MIGRATION_SQL.slice(MIGRATION_SQL.indexOf("\n", start) + 1, end);

    type Row = { name: string; card_number: string; rarity: string | null };
    const names = new Map<string, Row>();
    const add = (name: string, card_number = "", rarity: string | null = null) =>
      names.set(`${name}|${card_number}|${rarity}`, { name, card_number, rarity });
    const labels = JSON.parse(
      readFileSync(join(__dirname, "../fixtures/sealedUnitClassLabels.json"), "utf8"),
    ) as { labelled: { catalogName: string }[]; holdout: { catalogName: string }[] };
    for (const x of [...labels.labelled, ...labels.holdout]) add(x.catalogName);
    const est = JSON.parse(
      readFileSync(join(__dirname, "../fixtures/browseEstimateIdentitySample.json"), "utf8"),
    ) as { rows: { name: string; card_number: string | null; rarity: string | null }[] };
    for (const r of est.rows) add(r.name, r.card_number ?? "", r.rarity);
    for (const n of [
      "Pokemon TCG: Back to School Pencil Case", "Detective Pikachu: Charizard GX Case File",
      "Detective Pikachu On the Case Figure Collection", "Mega Mewtwo Collection (Set of 2)",
      "Rebel Clash Booster Pack Art Bundle [Set of 4]", "Some Product [Bundle of 3]",
      "Eevee Evolutions Tin [Jolteon V] (Live Code Card)", "Code Card - Lost Origin Booster Box Case",
      "Pokemon Showcase Box", "Display Stand Collection", "Booster Box Cases", "Twin Displays",
    ]) add(n);
    add("World Championship Deck Case", "", "Promo");
    add("Numbered Case", "001/100", null);
    add("Blank Rarity Case", "", "  ");

    const rows = [...names.values()];
    const values = rows
      .map((r) => `(${q(r.name)}, ${q(r.card_number)}, ${q(r.rarity)})`)
      .join(",\n");
    const out = psql(`
      select json_agg(pci.name order by pci.name)
        from (values ${values}) as pci(name, card_number, rarity)
       where true
       ${block};`);
    const sqlSelected = (JSON.parse(out.trim() || "null") ?? []) as string[];
    const tsSelected = rows
      .filter((r) => {
        const c = sealedCatalogClass(r.name, r.card_number, r.rarity);
        return c === "case" || c === "display" || c === "set_of_n";
      })
      .map((r) => r.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(rows.length).toBeGreaterThan(100);
    expect(tsSelected.length).toBeGreaterThan(20);
    expect([...sqlSelected].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(tsSelected);
  });
});
