// DB-backed test for 20261075000000_cleanup_wrong_pricecharting_matches.sql
// (data-audit PR 4): the migration negative-caches and deletes exactly the
// gross (> 8x a self-consistent TCG baseline) and non-Pokémon PriceCharting
// comps, and leaves every neighbouring case alone.
//
// How: seeds rows, runs the migration file's SQL VERBATIM, reads the outcome
// back as JSON, then ROLLS BACK — all in one psql session inside the local
// Supabase db container. Nothing persists, and the migration is exercised
// without touching supabase_migrations.schema_migrations (so it also works on a
// local stack whose migration history has drifted). The migration also sees
// whatever real rows the local DB holds; assertions are scoped to the seeded
// ids, and the rollback undoes its effect on those too.
//
// Why psql rather than supabase-js like the sibling suites: a migration is a
// DO block, and there is no PostgREST surface for running one.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- pricechartingCleanup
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
    "Skipping pricechartingCleanup.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION = join(
  __dirname,
  "../../supabase/migrations/20261075000000_cleanup_wrong_pricecharting_matches.sql",
);

/** Seeded cards. id suffix NN -> uuid 00000000-0000-4000-8000-0000000000NN. */
type Seed = {
  key: string;
  /** Holofoil per-finish detail; null = no Holofoil entry (card-level fallback). */
  holo: { market: number; low: number | null; high: number | null } | null;
  cardCents: number | null;
  /** The PriceCharting Holo comp, null = none. */
  pcComp: number | null;
  /** Mapping row: undefined = no row. */
  mapping?: { id: string; console: string | null };
  /** An extra PPT comp (Normal finish) + snapshot on the same card. */
  pptNormal?: number;
  /** A PPT comp on the Holo finish instead of a PC one. */
  pptHolo?: number;
};

const SEEDS: Seed[] = [
  { key: "gross", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 9000,
    mapping: { id: "pc-shared", console: "Pokemon Base Set" } },
  { key: "non_pokemon_normal_ratio", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-comic", console: "Comic Books Pokemon Adventures" }, pptNormal: 900 },
  { key: "band_4_to_8x", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 6000,
    mapping: { id: "pc-48", console: "Pokemon Base Set" } },
  { key: "ppt_over_8x", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: null,
    mapping: { id: "pc-ppt", console: "Pokemon Base Set" }, pptHolo: 9000 },
  { key: "pokemon_normal_ratio", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-ok", console: "Pokemon Jungle" } },
  { key: "self_inconsistent_baseline", holo: { market: 1000, low: 2000, high: 3000 }, cardCents: 1000, pcComp: 9000,
    mapping: { id: "pc-si", console: "Pokemon Base Set" } },
  { key: "card_level_fallback_gross", holo: null, cardCents: 1000, pcComp: 9000,
    mapping: { id: "pc-cl", console: "Pokemon Base Set" } },
  { key: "shares_id_with_gross", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-shared", console: "Pokemon Base Set" } },
  { key: "gross_no_mapping_row", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 9000 },
  { key: "non_pokemon_no_comp", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: null,
    mapping: { id: "pc-ds", console: "Nintendo DS" } },
  { key: "null_console_name", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-null", console: null } },
  { key: "accented_pokemon", holo: { market: 1000, low: 800, high: 1200 }, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-acc", console: "Pokémon Base Set" } },
  { key: "no_tcg_price_non_pokemon", holo: null, cardCents: null, pcComp: 5000,
    mapping: { id: "pc-yugi", console: "YuGiOh 2025 Mega Pack Tin" } },
];

const uuid = (i: number) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
const lit = (v: string | null) => (v == null ? "null" : `'${v.replace(/'/g, "''")}'`);

function seedSql(): string {
  const out: string[] = [];
  SEEDS.forEach((s, i) => {
    const id = uuid(i);
    const byFinish = s.holo
      ? `'${JSON.stringify({ Holofoil: { market_cents: s.holo.market, low_cents: s.holo.low, high_cents: s.holo.high, direct_cents: null } })}'::jsonb`
      : "null";
    out.push(
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish)
       values ('${id}', 'PR4 ${s.key}', 'PR4-${i}', 'PR4 Test Set', 'PR4 Test Series', ${990_000_000 + i}, ${s.cardCents ?? "null"}, ${byFinish});`,
    );
    if (s.mapping) {
      out.push(
        `insert into public.pokemon_card_pricecharting_id (pokemon_card_image_id, pricecharting_id, matched_name, console_name)
         values ('${id}', ${lit(s.mapping.id)}, 'PR4 product ${s.key}', ${lit(s.mapping.console)});`,
      );
    }
    const comp = (finish: string, source: string, cents: number) => {
      out.push(
        `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
         values ('${id}', '${finish}', 'PR4 ${s.key}', ${cents}, ${source === "pricecharting" ? "null" : 40}, '${source}');`,
      );
      // Two snapshots per comp, so "all of them" is distinguishable from "one".
      for (let k = 0; k < 2; k++) {
        out.push(
          `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
           values ('${id}', '${finish}', ${cents}, ${source === "pricecharting" ? "null" : 40}, '${source}', now() - interval '${k} day');`,
        );
      }
    };
    if (s.pcComp != null) comp("Holo", "pricecharting", s.pcComp);
    if (s.pptNormal != null) comp("Normal", "pokemonpricetracker", s.pptNormal);
    if (s.pptHolo != null) comp("Holo", "pokemonpricetracker", s.pptHolo);
  });
  return out.join("\n");
}

type Outcome = {
  key: string;
  map_exists: boolean;
  map_id: string | null;
  matched_name: string | null;
  console_name: string | null;
  pc_comps: number;
  pc_snaps: number;
  other_comps: number;
  other_snaps: number;
};

function runMigrationInRolledBackTxn(): { outcomes: Map<string, Outcome>; notices: string } {
  const ids = SEEDS.map((_, i) => `('${uuid(i)}'::uuid, '${SEEDS[i].key}')`).join(",");
  const sql = `
\\set ON_ERROR_STOP 1
begin;
${seedSql()}
${readFileSync(MIGRATION, "utf8")}
select 'RESULT:' || json_agg(row_to_json(r))::text from (
  select k.key,
         (m.pokemon_card_image_id is not null) as map_exists,
         m.pricecharting_id as map_id, m.matched_name, m.console_name,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source = 'pricecharting') as pc_comps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.source = 'pricecharting') as pc_snaps,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source <> 'pricecharting') as other_comps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.source <> 'pricecharting') as other_snaps
    from (values ${ids}) as k(id, key)
    left join public.pokemon_card_pricecharting_id m on m.pokemon_card_image_id = k.id
) r;
rollback;
`;
  let stdout: string;
  let stderr = "";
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
  const line = stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  if (!line) throw new Error(`no RESULT line in psql output:\n${stdout}\n${stderr}`);
  const rows = JSON.parse(line.slice("RESULT:".length)) as Outcome[];
  return { outcomes: new Map(rows.map((r) => [r.key, r])), notices: stderr };
}

describeIfEnabled("20261075000000 cleanup of wrong PriceCharting matches (integration)", () => {
  let o: Map<string, Outcome>;

  beforeAll(() => {
    o = runMigrationInRolledBackTxn().outcomes;
  });

  const get = (k: string): Outcome => {
    const r = o.get(k);
    if (!r) throw new Error(`no outcome for ${k}`);
    return r;
  };

  const expectCleaned = (k: string) => {
    const r = get(k);
    expect(r.map_exists).toBe(true); // row KEPT (or created) — the negative cache
    expect(r.map_id).toBeNull();
    expect(r.pc_comps).toBe(0);
    expect(r.pc_snaps).toBe(0);
  };

  const expectUntouched = (k: string, mapId: string | null, pcComps: number) => {
    const r = get(k);
    expect(r.map_id).toBe(mapId);
    expect(r.pc_comps).toBe(pcComps);
    expect(r.pc_snaps).toBe(pcComps * 2);
  };

  it("deletes a gross (> 8x self-consistent per-finish baseline) comp and negative-caches its mapping", () => {
    expectCleaned("gross");
    // audit trail of what was rejected is kept
    expect(get("gross").matched_name).toBe("PR4 product gross");
    expect(get("gross").console_name).toBe("Pokemon Base Set");
  });

  it("deletes a non-Pokémon comp at a NORMAL ratio, and keeps the card's other-source comps", () => {
    expectCleaned("non_pokemon_normal_ratio");
    expect(get("non_pokemon_normal_ratio").other_comps).toBe(1);
    expect(get("non_pokemon_normal_ratio").other_snaps).toBe(2);
  });

  it("uses the card-level price when the finish has no per-finish detail", () => {
    expectCleaned("card_level_fallback_gross");
  });

  it("creates a NULL mapping row for a gross comp that had no mapping row", () => {
    expectCleaned("gross_no_mapping_row");
  });

  it("negative-caches a non-Pokémon mapping that has no comp", () => {
    expectCleaned("non_pokemon_no_comp");
  });

  it("cleans a non-Pokémon comp on a card with no TCG price (any ratio)", () => {
    expectCleaned("no_tcg_price_non_pokemon");
  });

  it("leaves the 4x–8x band alone", () => {
    expectUntouched("band_4_to_8x", "pc-48", 1);
  });

  it("leaves a PPT comp > 8x alone (source-scoped)", () => {
    const r = get("ppt_over_8x");
    expect(r.map_id).toBe("pc-ppt");
    expect(r.other_comps).toBe(1);
    expect(r.other_snaps).toBe(2);
  });

  it("leaves a Pokémon PriceCharting comp at a normal ratio alone", () => {
    expectUntouched("pokemon_normal_ratio", "pc-ok", 1);
  });

  it("keeps a gross comp whose TCG baseline is self-contradictory (20261017000000 rule)", () => {
    expectUntouched("self_inconsistent_baseline", "pc-si", 1);
  });

  it("only nulls the SELECTED card's mapping when its PriceCharting id is shared", () => {
    expectUntouched("shares_id_with_gross", "pc-shared", 1);
  });

  it("does not select a mapping with no console_name (no game evidence)", () => {
    expectUntouched("null_console_name", "pc-null", 1);
  });

  it("treats an accented 'Pokémon' console-name as Pokémon", () => {
    expectUntouched("accented_pokemon", "pc-acc", 1);
  });
});
