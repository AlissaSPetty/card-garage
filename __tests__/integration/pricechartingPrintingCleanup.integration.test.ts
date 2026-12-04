// DB-backed test for 20261079000000_cleanup_wrong_pricecharting_printings.sql
// (data-audit PR 8): the migration negative-caches and deletes exactly the
// wrong-PRINTING PriceCharting comps selected by rules A (number), B (sealed
// scope), C2 (variant tag) and C1n (special printing), leaves every
// neighbouring case alone, and narrows market_deal_finder's PriceCharting
// low-side exemption to comps on a live, unflagged mapping — identically for
// anon and for the service role.
//
// How (same as pricechartingCleanup.integration.test.ts): seeds rows, reads
// the deal view, runs the migration file's SQL VERBATIM — TWICE, to prove it
// is idempotent — reads the outcome back as JSON, then ROLLS BACK, all in one
// psql session inside the local Supabase db container. Nothing persists, and
// supabase_migrations.schema_migrations is never touched. The migration also
// sees the local DB's real rows; assertions are scoped to the seeded ids.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- pricechartingPrintingCleanup
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping pricechartingPrintingCleanup.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const MIGRATION = join(
  __dirname,
  "../../supabase/migrations/20261079000000_cleanup_wrong_pricecharting_printings.sql",
);

type Seed = {
  key: string;
  name: string;
  /** '' = blank (sealed when rarity is blank too). */
  cardNumber: string;
  rarity?: string | null;
  /** Holofoil per-finish market price; null = no per-finish detail. */
  holoMarket: number | null;
  /** Card-level tcgplayer_price_cents. */
  cardCents: number | null;
  /** PriceCharting Holo comp (+2 snapshots); null = none. */
  pcComp: number | null;
  /** Mapping row; undefined = no row (orphan). */
  mapping?: {
    id: string | null;
    matched: string;
    console?: string;
    cnm?: boolean;
    cons?: boolean;
  };
  /** A PPT comp + 2 snapshots on the Normal finish. */
  pptNormal?: number;
  /** Extra PC snapshots with no PC comp (comp since replaced by another source). */
  strayPcSnapshots?: boolean;
  /** A BIN row on the Holo finish -> candidate deal. */
  bin?: number;
};

const SEEDS: Seed[] = [
  // ---- rule A -----------------------------------------------------------
  { key: "a_gallery_vs_main", name: "PR8 Pikachu", cardNumber: "TG04/TG30", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-a1", matched: "Pikachu #26", cnm: true } },
  { key: "a_format_only_suffix", name: "PR8 Venusaur", cardNumber: "039a/185", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-a2", matched: "Venusaur #39a", cnm: true } },
  { key: "a_promo_prefix", name: "PR8 Pikachu Promo", cardNumber: "XY39", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-a3", matched: "Pikachu #39", cnm: true } },
  { key: "a_digitless_pc_number", name: "PR8 Crobat BREAK", cardNumber: "XY181", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-a4", matched: "Crobat BREAK #XY-P", cnm: true } },
  { key: "a_flag_false", name: "PR8 Raichu", cardNumber: "14/102", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-a5", matched: "Raichu #99", cnm: false } },
  // ---- rule B (sealed = blank number AND blank rarity) ---------------------
  { key: "b_unit_matched_case", name: "PR8 Booster Box", cardNumber: "", holoMarket: 10000, cardCents: 10000, pcComp: 60000,
    mapping: { id: "pc-b1", matched: "PR8 Booster Box Case" } },
  { key: "b_case_matched_unit", name: "PR8 Booster Box Case", cardNumber: "", holoMarket: 60000, cardCents: 60000, pcComp: 10000,
    mapping: { id: "pc-b2", matched: "PR8 Booster Box" } },
  { key: "b_product_matched_card", name: "PR8 Elite Trainer Box", cardNumber: "", holoMarket: 5000, cardCents: 5000, pcComp: 300,
    mapping: { id: "pc-b3", matched: "Pikachu #12" } },
  { key: "b_code_card_matched_product", name: "Code Card - PR8 Booster Pack", cardNumber: "", holoMarket: 10, cardCents: 10, pcComp: 450,
    mapping: { id: "pc-b4", matched: "PR8 Booster Pack" } },
  { key: "b_correct_sealed", name: "PR8 Booster Bundle", cardNumber: "", holoMarket: 3000, cardCents: 3000, pcComp: 2900,
    mapping: { id: "pc-b5", matched: "PR8 Booster Bundle" } },
  { key: "b_unnumbered_single", name: "PR8 Fire Energy", cardNumber: "", rarity: "Common", holoMarket: 100, cardCents: 100, pcComp: 150,
    mapping: { id: "pc-b6", matched: "Fire Energy #12" } },
  // ---- rule C2 ------------------------------------------------------------
  { key: "c2_reverse_tag", name: "PR8 Pikachu Plain", cardNumber: "25/102", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-c1", matched: "Pikachu [Reverse Holo] #25" } },
  { key: "c2_ours_has_tag", name: "PR8 Pikachu (1st Edition)", cardNumber: "26/102", holoMarket: 1000, cardCents: 1000, pcComp: 900,
    mapping: { id: "pc-c2", matched: "Pikachu [1st Edition] #26" } },
  // ---- rule C1n -----------------------------------------------------------
  { key: "c1n_master_ball", name: "PR8 Mienshao (Master Ball Pattern)", cardNumber: "053/086", holoMarket: 1145, cardCents: 1145, pcComp: 105,
    mapping: { id: "pc-d1", matched: "Mienshao #53" }, pptNormal: 900 },
  { key: "c1n_correct", name: "PR8 Ferrothorn (Master Ball Pattern)", cardNumber: "069/086", holoMarket: 1021, cardCents: 1021, pcComp: 1000,
    mapping: { id: "pc-d2", matched: "Ferrothorn [Master Ball] #69" } },
  { key: "c1n_staff", name: "PR8 Serperior - 064 [Staff]", cardNumber: "064", holoMarket: 2713, cardCents: 2713, pcComp: 911,
    mapping: { id: "pc-d3", matched: "Serperior #64" } },
  // ---- orphans (PC comp, no mapping row) ----------------------------------
  { key: "orphan_c1n", name: "PR8 Hilda (Poke Ball Pattern)", cardNumber: "084/086", holoMarket: 348, cardCents: 348, pcComp: 187 },
  { key: "orphan_plain", name: "PR8 Plain Orphan", cardNumber: "10/102", holoMarket: 500, cardCents: 500, pcComp: 450 },
  // ---- mappings with no PC comp -------------------------------------------
  { key: "nocomp_wrong_mapping", name: "PR8 Gallery Pikachu", cardNumber: "TG05/TG30", holoMarket: 1000, cardCents: 1000, pcComp: null,
    mapping: { id: "pc-n1", matched: "Pikachu #27", cnm: true }, pptNormal: 900, strayPcSnapshots: true },
  { key: "nocomp_already_negative", name: "PR8 Gallery Raichu", cardNumber: "TG06/TG30", holoMarket: 1000, cardCents: 1000, pcComp: null,
    mapping: { id: null, matched: "Raichu #28", cnm: true } },
  // ---- correct single ------------------------------------------------------
  { key: "correct_single", name: "PR8 Charizard", cardNumber: "4/102", holoMarket: 1000, cardCents: 1000, pcComp: 1100,
    mapping: { id: "pc-ok", matched: "Charizard #4" } },
  // ---- deal view ------------------------------------------------------------
  // Low side (comp 0.2x TCG), BIN 0.75x comp and well under 0.8x TCG.
  { key: "deal_low_flagged", name: "PR8 Deal Flagged", cardNumber: "040a/185", holoMarket: 10000, cardCents: 10000, pcComp: 2000,
    mapping: { id: "pc-e1", matched: "Deal Flagged #40a", cnm: true }, bin: 1500 },
  { key: "deal_low_console_flag", name: "PR8 Deal Console", cardNumber: "41/185", holoMarket: 10000, cardCents: 10000, pcComp: 2000,
    mapping: { id: "pc-e2", matched: "Deal Console #41", cons: true }, bin: 1500 },
  { key: "deal_low_unflagged", name: "PR8 Deal Clean", cardNumber: "42/185", holoMarket: 10000, cardCents: 10000, pcComp: 2000,
    mapping: { id: "pc-e3", matched: "Deal Clean #42" }, bin: 1500 },
  // High side: no per-finish price, card-level 1000, comp 5000 (5x) -> excluded by the 4x cap.
  { key: "deal_high_side", name: "PR8 Deal High", cardNumber: "43/185", holoMarket: null, cardCents: 1000, pcComp: 5000,
    mapping: { id: "pc-e4", matched: "Deal High #43" }, bin: 3000 },
  // A rule-selected card's deal disappears with its comp.
  { key: "deal_on_cleaned_card", name: "PR8 Deal Mienshao (Master Ball Pattern)", cardNumber: "054/086", holoMarket: 10000, cardCents: 10000, pcComp: 2000,
    mapping: { id: "pc-e5", matched: "Deal Mienshao #54" }, bin: 1500 },
];

const uuid = (i: number) => `00000000-0000-4000-8008-${String(i + 1).padStart(12, "0")}`;
const lit = (v: string | null | undefined) => (v == null ? "null" : `'${v.replace(/'/g, "''")}'`);

function seedSql(): string {
  const out: string[] = [];
  SEEDS.forEach((s, i) => {
    const id = uuid(i);
    const byFinish = s.holoMarket != null
      ? `'${JSON.stringify({ Holofoil: { market_cents: s.holoMarket, low_cents: null, high_cents: null, direct_cents: null } })}'::jsonb`
      : "null";
    out.push(
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, rarity, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish)
       values ('${id}', ${lit(s.name)}, ${lit(s.cardNumber)}, 'PR8 Test Set', 'PR8 Test Series', ${lit(s.rarity ?? null)}, ${990_800_000 + i}, ${s.cardCents ?? "null"}, ${byFinish});`,
    );
    if (s.mapping) {
      out.push(
        `insert into public.pokemon_card_pricecharting_id (pokemon_card_image_id, pricecharting_id, matched_name, console_name, card_number_mismatch, console_name_mismatch)
         values ('${id}', ${lit(s.mapping.id)}, ${lit(s.mapping.matched)}, ${lit(s.mapping.console ?? "Pokemon PR8 Test Set")}, ${s.mapping.cnm ?? false}, ${s.mapping.cons ?? false});`,
      );
    }
    const snaps = (finish: string, source: string, cents: number) => {
      for (let k = 0; k < 2; k++) {
        out.push(
          `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
           values ('${id}', '${finish}', ${cents}, ${source === "pricecharting" ? "null" : 40}, '${source}', now() - interval '${k} day');`,
        );
      }
    };
    const comp = (finish: string, source: string, cents: number) => {
      out.push(
        `insert into public.market_sold_comps (pokemon_card_image_id, card_type, rss_title, average_price_cents, sample_size, source)
         values ('${id}', '${finish}', 'PR8 ${s.key}', ${cents}, ${source === "pricecharting" ? "null" : 40}, '${source}');`,
      );
      snaps(finish, source, cents);
    };
    if (s.pcComp != null) comp("Holo", "pricecharting", s.pcComp);
    if (s.pptNormal != null) comp("Normal", "pokemonpricetracker", s.pptNormal);
    if (s.strayPcSnapshots) snaps("Holo", "pricecharting", 777);
    if (s.bin != null) {
      out.push(
        `insert into public.market_rss_cards (pokemon_card_image_id, rss_title, card_type, average_price_cents, price_cents_history, listing_url, ebay_item_id, updated_at)
         values ('${id}', 'PR8 ${s.key}', 'Holo', ${s.bin}, '[${s.bin}]'::jsonb, 'https://www.ebay.com/itm/pr8-${s.key}', 'v1|pr8-${s.key}|0', now());`,
      );
    }
  });
  return out.join("\n");
}

type Outcome = {
  key: string;
  map_exists: boolean;
  map_id: string | null;
  matched_name: string | null;
  pc_comps: number;
  pc_snaps: number;
  other_comps: number;
  other_snaps: number;
};

type Run = {
  outcomes: Map<string, Outcome>;
  dealsBefore: Set<string>;
  dealsAfter: Set<string>;
  dealsAfterAnon: Set<string>;
  notices: string[];
};

function keysValues(): string {
  return SEEDS.map((s, i) => `('${uuid(i)}'::uuid, '${s.key}')`).join(",");
}

function dealKeysSql(tag: string): string {
  return `select '${tag}:' || coalesce(json_agg(k.key), '[]'::json)::text
            from (values ${keysValues()}) as k(id, key)
           where exists (select 1 from public.market_deal_finder d where d.pokemon_card_image_id = k.id);`;
}

function runMigrationInRolledBackTxn(): Run {
  const migration = readFileSync(MIGRATION, "utf8");
  const sql = `
\\set ON_ERROR_STOP 1
begin;
${seedSql()}
${dealKeysSql("DEALS_BEFORE")}
-- Later migrations APPEND columns to market_deal_finder (20261105000000:
-- set_release_date), and create or replace view cannot drop columns, so
-- replaying this migration's older view body would fail. Drop it first (cascade
-- takes the dependent admin view too); the whole run is rolled back below.
drop view if exists public.market_deal_finder cascade;
${migration}
${migration}
select 'RESULT:' || json_agg(row_to_json(r))::text from (
  select k.key,
         (m.pokemon_card_image_id is not null) as map_exists,
         m.pricecharting_id as map_id, m.matched_name,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source = 'pricecharting') as pc_comps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.source = 'pricecharting') as pc_snaps,
         (select count(*) from public.market_sold_comps c where c.pokemon_card_image_id = k.id and c.source <> 'pricecharting') as other_comps,
         (select count(*) from public.market_sold_comp_snapshots s where s.pokemon_card_image_id = k.id and s.source <> 'pricecharting') as other_snaps
    from (values ${keysValues()}) as k(id, key)
    left join public.pokemon_card_pricecharting_id m on m.pokemon_card_image_id = k.id
) r;
${dealKeysSql("DEALS_AFTER")}
set local role anon;
${dealKeysSql("DEALS_ANON")}
reset role;
rollback;
`;
  const res = spawnSync(
    "docker",
    ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  );
  if (res.status !== 0) throw new Error(`psql failed:\n${res.stderr}\n${res.stdout}`);
  const lines = res.stdout.split("\n");
  const grab = (tag: string) => {
    const line = lines.find((l) => l.startsWith(`${tag}:`));
    if (!line) throw new Error(`no ${tag} line in psql output:\n${res.stdout}\n${res.stderr}`);
    return JSON.parse(line.slice(tag.length + 1));
  };
  const rows = grab("RESULT") as Outcome[];
  return {
    outcomes: new Map(rows.map((r) => [r.key, r])),
    dealsBefore: new Set(grab("DEALS_BEFORE") as string[]),
    dealsAfter: new Set(grab("DEALS_AFTER") as string[]),
    dealsAfterAnon: new Set(grab("DEALS_ANON") as string[]),
    notices: res.stderr.split("\n").filter((l) => l.includes("cleanup_wrong_pricecharting_printings:")),
  };
}

describeIfEnabled("20261079000000 cleanup of wrong PriceCharting printings (integration)", () => {
  let run: Run;

  beforeAll(() => {
    run = runMigrationInRolledBackTxn();
  });

  const get = (k: string): Outcome => {
    const r = run.outcomes.get(k);
    if (!r) throw new Error(`no outcome for ${k}`);
    return r;
  };

  /** Selected: mapping row kept/created with a NULL id, all PC comps + snapshots gone. */
  const expectCleaned = (k: string, matchedName: string | null) => {
    const r = get(k);
    expect(r.map_exists).toBe(true);
    expect(r.map_id).toBeNull();
    expect(r.matched_name).toBe(matchedName); // audit trail kept
    expect(r.pc_comps).toBe(0);
    expect(r.pc_snaps).toBe(0);
  };

  /** Untouched: mapping id as seeded, its PC comp + 2 snapshots intact. */
  const expectUntouched = (k: string, mapId: string | null, pcComps = 1) => {
    const r = get(k);
    expect(r.map_id).toBe(mapId);
    expect(r.pc_comps).toBe(pcComps);
    expect(r.pc_snaps).toBe(pcComps * 2);
  };

  describe("rule A — collector number", () => {
    it("selects a gallery card matched to a main-set number", () => {
      expectCleaned("a_gallery_vs_main", "Pikachu #26");
    });
    it("keeps a flagged mapping whose numbers are equal after normalization (leading zero + suffix)", () => {
      expectUntouched("a_format_only_suffix", "pc-a2");
    });
    it("keeps a flagged mapping whose only difference is an optional promo prefix", () => {
      expectUntouched("a_promo_prefix", "pc-a3");
    });
    it("keeps a flagged mapping whose PriceCharting number has no digit (#XY-P)", () => {
      expectUntouched("a_digitless_pc_number", "pc-a4");
    });
    it("needs the stored flag (no flag, no rule A)", () => {
      expectUntouched("a_flag_false", "pc-a5");
    });
  });

  describe("rule B — sealed scope", () => {
    it("selects a unit matched to a case", () => expectCleaned("b_unit_matched_case", "PR8 Booster Box Case"));
    it("selects a case matched to a unit", () => expectCleaned("b_case_matched_unit", "PR8 Booster Box"));
    it("selects a product matched to a card (#N)", () => expectCleaned("b_product_matched_card", "Pikachu #12"));
    it("selects a code card matched to the product", () => expectCleaned("b_code_card_matched_product", "PR8 Booster Pack"));
    it("keeps a correct sealed match", () => expectUntouched("b_correct_sealed", "pc-b5"));
    it("does not treat a blank-number card WITH a rarity as sealed", () => {
      expectUntouched("b_unnumbered_single", "pc-b6");
    });
  });

  describe("rules C2 / C1n — printing", () => {
    it("selects a product carrying a variant tag our card lacks (C2)", () => {
      expectCleaned("c2_reverse_tag", "Pikachu [Reverse Holo] #25");
    });
    it("keeps the tag when our card carries it", () => expectUntouched("c2_ours_has_tag", "pc-c2"));
    it("selects a Master Ball Pattern card matched to the plain product (C1n), keeping other sources", () => {
      expectCleaned("c1n_master_ball", "Mienshao #53");
      expect(get("c1n_master_ball").other_comps).toBe(1);
      expect(get("c1n_master_ball").other_snaps).toBe(2);
    });
    it("keeps a special printing matched to the special product", () => expectUntouched("c1n_correct", "pc-d2"));
    it("selects a Staff card matched to the non-Staff product", () => {
      expectCleaned("c1n_staff", "Serperior #64");
    });
  });

  describe("orphans and comp-less mappings", () => {
    it("selects a C1n orphan and creates its negative-cache row", () => {
      expectCleaned("orphan_c1n", null);
    });
    it("leaves an orphan no rule can judge exactly as it is (no mapping row created)", () => {
      const r = get("orphan_plain");
      expect(r.map_exists).toBe(false);
      expect(r.pc_comps).toBe(1);
      expect(r.pc_snaps).toBe(2);
    });
    it("negative-caches a live wrong mapping with no PC comp, removes its stray PC snapshots, keeps PPT", () => {
      expectCleaned("nocomp_wrong_mapping", "Pikachu #27");
      expect(get("nocomp_wrong_mapping").other_comps).toBe(1);
      expect(get("nocomp_wrong_mapping").other_snaps).toBe(2);
    });
    it("leaves an already negative-cached mapping alone", () => {
      const r = get("nocomp_already_negative");
      expect(r.map_exists).toBe(true);
      expect(r.map_id).toBeNull();
      expect(r.matched_name).toBe("Raichu #28");
    });
  });

  it("keeps a correct single", () => expectUntouched("correct_single", "pc-ok"));

  it("is idempotent: the second run selects nothing", () => {
    expect(run.notices).toHaveLength(2);
    expect(run.notices[1]).toMatch(/cleanup_wrong_pricecharting_printings: 0 cards/);
  });

  describe("market_deal_finder low-side exemption", () => {
    it("listed every low-side PriceCharting deal before the migration (the exemption was blanket)", () => {
      for (const k of ["deal_low_flagged", "deal_low_console_flag", "deal_low_unflagged", "deal_on_cleaned_card"]) {
        expect(run.dealsBefore.has(k)).toBe(true);
      }
      expect(run.dealsBefore.has("deal_high_side")).toBe(false);
    });

    it("excludes a low-side deal whose mapping carries card_number_mismatch", () => {
      expect(run.dealsAfter.has("deal_low_flagged")).toBe(false);
    });

    it("excludes a low-side deal whose mapping carries console_name_mismatch", () => {
      expect(run.dealsAfter.has("deal_low_console_flag")).toBe(false);
    });

    it("keeps a low-side deal on a live, unflagged mapping", () => {
      expect(run.dealsAfter.has("deal_low_unflagged")).toBe(true);
    });

    it("keeps a > 4x high-side deal excluded", () => {
      expect(run.dealsAfter.has("deal_high_side")).toBe(false);
    });

    it("drops the deal of a card whose comp the cleanup deleted", () => {
      expect(run.dealsAfter.has("deal_on_cleaned_card")).toBe(false);
    });

    it("answers identically for anon (the mapping is operator-only under RLS)", () => {
      expect([...run.dealsAfterAnon].sort()).toEqual([...run.dealsAfter].sort());
      expect(run.dealsAfterAnon.has("deal_low_unflagged")).toBe(true);
    });
  });
});
