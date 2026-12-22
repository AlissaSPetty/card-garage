// DB-backed integration test for catalog membership (20261116000000).
//
// The claim: every pokemon_card_images row lands in EXACTLY one of
//   * the singles grid  (pokemon_card_images_with_market_activity.is_single),
//   * the sealed catalog (pokemon_sealed_products_browse),
//   * "deliberately hidden" (code cards, case SKUs),
// and an unnumbered card that carries a rarity (Victory Medal, Jumbo promo) is
// a SINGLE — before 20261116000000 it was in neither grid. Queried as anon,
// the role that browses the catalog in production. Also checks the digest's
// catalog_orphans metric, which counts rows in none of the three.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration

import { randomUUID } from "node:crypto";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { isSingleCard } from "../../listing-admin/src/catalogKind";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping catalogOrphans.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type Fixture = {
  key: string;
  name: string;
  card_number: string | null;
  rarity: string | null;
  expect: "single" | "sealed" | "hidden";
};

describeIfEnabled("catalog membership: singles / sealed / hidden (20261116000000, integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const STAMP = Date.now();
  const CARD_SET = `CatOrphan Test Set ${STAMP}`;

  const FIXTURES: Fixture[] = [
    { key: "numbered", name: "Charizard", card_number: "4/102", rarity: "Rare Holo", expect: "single" },
    { key: "victory", name: "Victory Medal - 2010-2011 (Battle Road Spring)", card_number: null, rarity: "Promo", expect: "single" },
    { key: "jumbo", name: "Zorua and Celebi (Black and White Tour Promo)", card_number: "", rarity: "Promo", expect: "single" },
    { key: "none", name: "Grass Energy", card_number: null, rarity: "None", expect: "single" },
    { key: "codecard", name: "Code Card - Test Booster", card_number: null, rarity: "Code Card", expect: "hidden" },
    { key: "box", name: "Test Booster Box", card_number: null, rarity: null, expect: "sealed" },
    { key: "display", name: "Test Mini Tin Display", card_number: null, rarity: null, expect: "sealed" },
    { key: "case", name: "Test Booster Box Case", card_number: null, rarity: null, expect: "hidden" },
  ];

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const idByKey = new Map<string, string>();

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const rows = FIXTURES.map((f, i) => {
      const id = randomUUID();
      idByKey.set(f.key, id);
      return {
        id,
        name: f.name,
        card_number: f.card_number,
        rarity: f.rarity,
        series: "CatOrphan Test Series",
        card_set: CARD_SET,
        tcgplayer_product_id: 993_000_000 + (STAMP % 100_000) * 10 + i,
        tcgplayer_price_cents: 1000,
      };
    });
    const { error } = await admin.from("pokemon_card_images").insert(rows);
    if (error) throw error;
  });

  afterAll(async () => {
    if (idByKey.size > 0) {
      await admin.from("pokemon_card_images").delete().in("id", [...idByKey.values()]);
    }
  });

  it("the singles grid (is_single, as anon) holds numbered cards AND unnumbered cards with a rarity", async () => {
    const { data, error } = await anon
      .from("pokemon_card_images_with_market_activity")
      .select("id, name, card_number, rarity, card_number_sort_primary")
      .eq("card_set", CARD_SET)
      .eq("is_single", true)
      .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
      .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
      .order("name", { ascending: true });
    expect(error).toBeNull();
    const names = (data ?? []).map((r) => r.name);
    // Numbered first; the unnumbered ones (NULL sort keys) after, by name.
    expect(names).toEqual([
      "Charizard",
      "Grass Energy",
      "Victory Medal - 2010-2011 (Battle Road Spring)",
      "Zorua and Celebi (Black and White Tour Promo)",
    ]);
  });

  it("the sealed catalog holds only rarity-less product (displays included, cases not)", async () => {
    const { data, error } = await anon
      .from("pokemon_sealed_products_browse")
      .select("id, name")
      .eq("card_set", CARD_SET)
      .order("name", { ascending: true });
    expect(error).toBeNull();
    expect((data ?? []).map((r) => r.name)).toEqual(["Test Booster Box", "Test Mini Tin Display"]);
  });

  it("the client mirror (catalogKind.isSingleCard) agrees with SQL is_single on every fixture", async () => {
    const { data, error } = await anon
      .from("pokemon_card_images_with_market_activity")
      .select("id, name, card_number, rarity, is_single")
      .eq("card_set", CARD_SET);
    expect(error).toBeNull();
    expect(data).toHaveLength(FIXTURES.length);
    for (const r of data ?? []) {
      expect({ name: r.name, single: isSingleCard(r) }).toEqual({ name: r.name, single: r.is_single });
    }
  });

  it("the digest reports catalog_orphans = 0 (every fixture is single, sealed or deliberately hidden)", async () => {
    const { data, error } = await admin.rpc("run_data_health_digest", { p_notify: false });
    expect(error).toBeNull();
    const metrics = (data as { metrics: Record<string, unknown> }).metrics;
    expect(metrics.catalog_orphans).toBe(0);
    const issues = (data as { issues: Array<{ code: string }> }).issues;
    expect(issues.map((i) => i.code)).not.toContain("catalog_orphans");
  });
});
