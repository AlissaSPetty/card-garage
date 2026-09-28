// DB-backed integration test for market_deal_finder's both-anchors rule
// (migration 20261073000000, data-audit PR 1). Pins what no Vitest suite can:
//
//   1. a listing >= 20% under the comp but NOT >= 20% under the per-finish
//      TCGplayer market is excluded; under both is included,
//   2. with no per-finish TCGplayer price the rule is comp-only (as before),
//   3. the ratio guard reads the PER-FINISH price (a comp 10x the card-level
//      Normal price but ~1x its own Holo price passes), and falls back to the
//      card-level price when the finish has none (so it is never looser),
//   4. condition exclusions: graded on anything (case/whitespace-insensitive),
//      any non-new stated condition on SEALED; Used on a single and an
//      unstated condition stay visible,
//   5. tcg_market_cents carries the per-finish baseline (NULL when none), and
//      anon can still read the view (security_invoker + the function call),
//   6. headline_discount_pct / headline_savings_cents (what DealCard shows and
//      every client filter/sort reads) equal the comp-based discount_pct /
//      savings_cents when TCGplayer is NULL or >= the comp, and are measured
//      against TCGplayer (same round() semantics) when it is below the comp.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping dealFinderBothAnchors.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type Fixture = {
  key: string;
  cardType: "Normal" | "Holo";
  /** null card_number + null rarity = sealed (the catalog's discriminator). */
  cardNumber: string | null;
  rarity: string | null;
  legacyTcgCents: number | null;
  pricesByFinish: Record<string, Record<string, number | null>> | null;
  binCents: number;
  soldCents: number;
  condition: string | null;
};

const SOLD = 10000;

// Every BIN is 50% under the comp (inside [0.25, 0.80]) unless noted, so each
// case isolates the one gate it is about.
const FIXTURES: Fixture[] = [
  {
    // 5000 / 6000 = 0.83 of TCG -> NOT 20% under the market -> excluded.
    key: "under-comp-not-tcg",
    cardType: "Holo",
    cardNumber: "1/100",
    rarity: "Rare Holo",
    legacyTcgCents: 6000,
    pricesByFinish: { Holofoil: { market_cents: 6000, low_cents: 5500 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    // 5000 / 8000 = 0.625 of TCG -> under both -> included.
    key: "under-both",
    cardType: "Holo",
    cardNumber: "2/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    // No TCGplayer price at all -> comp-only rule -> included.
    key: "no-tcg",
    cardType: "Normal",
    cardNumber: "3/100",
    rarity: "Promo",
    legacyTcgCents: null,
    pricesByFinish: null,
    binCents: 5000,
    soldCents: SOLD,
    condition: null,
  },
  {
    // Card-level price is the (cheap) Normal price; the Holo comp is 10x it
    // but ~1.1x its OWN finish's price. Old guard (card-level) rejected this;
    // the per-finish guard passes it. 5000 < 0.8 x 9000 -> included.
    key: "per-finish-guard",
    cardType: "Holo",
    cardNumber: "4/100",
    rarity: "Rare Holo",
    legacyTcgCents: 1000,
    pricesByFinish: { Normal: { market_cents: 1000 }, Holofoil: { market_cents: 9000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    // No Holo price (TCGplayer lists only Reverse Holo); the guard falls back
    // to the card-level 1000 -> comp is 10x -> excluded (never looser).
    key: "guard-fallback",
    cardType: "Holo",
    cardNumber: "5/100",
    rarity: "Rare Holo",
    legacyTcgCents: 1000,
    pricesByFinish: { "Reverse Holofoil": { market_cents: 1000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    key: "graded-single",
    cardType: "Holo",
    cardNumber: "6/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Graded",
  },
  {
    // Case + stray whitespace must not defeat the exclusion.
    key: "graded-messy",
    cardType: "Holo",
    cardNumber: "7/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "  GRADED ",
  },
  {
    key: "graded-localized",
    cardType: "Holo",
    cardNumber: "8/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Valutata",
  },
  {
    // "Non gradata" = Ungraded (it) — must NOT be caught by the graded list.
    key: "ungraded-localized",
    cardType: "Holo",
    cardNumber: "9/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Non gradata",
  },
  {
    key: "single-used",
    cardType: "Holo",
    cardNumber: "10/100",
    rarity: "Rare Holo",
    legacyTcgCents: 8000,
    pricesByFinish: { Holofoil: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Used",
  },
  {
    key: "sealed-used",
    cardType: "Normal",
    cardNumber: null,
    rarity: null,
    legacyTcgCents: 8000,
    pricesByFinish: { Normal: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Used",
  },
  {
    key: "sealed-open-box",
    cardType: "Normal",
    cardNumber: null,
    rarity: null,
    legacyTcgCents: 8000,
    pricesByFinish: { Normal: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Open Box/Used",
  },
  {
    key: "sealed-new",
    cardType: "Normal",
    cardNumber: null,
    rarity: null,
    legacyTcgCents: 8000,
    pricesByFinish: { Normal: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "New/Factory Sealed",
  },
  {
    key: "sealed-unstated",
    cardType: "Normal",
    cardNumber: null,
    rarity: null,
    legacyTcgCents: 8000,
    pricesByFinish: { Normal: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: null,
  },
  {
    // TCGplayer ABOVE the comp -> comp is the headline anchor; the headline
    // columns must be byte-identical to discount_pct / savings_cents.
    key: "tcg-above-comp",
    cardType: "Holo",
    cardNumber: "11/100",
    rarity: "Rare Holo",
    legacyTcgCents: 12000,
    pricesByFinish: { Holofoil: { market_cents: 12000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    // Tie -> comp headline (the value is the same either way).
    key: "tcg-equals-comp",
    cardType: "Holo",
    cardNumber: "12/100",
    rarity: "Rare Holo",
    legacyTcgCents: SOLD,
    pricesByFinish: { Holofoil: { market_cents: SOLD } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
  {
    // TCGplayer below the comp, just clearing the TCG leg: 6000/7700 = 0.779.
    // vs comp: 1 - 6000/9000 = 33.3% -> 33; vs TCG: 22.08% -> 22.
    key: "tcg-below-comp-near-floor",
    cardType: "Holo",
    cardNumber: "13/100",
    rarity: "Rare Holo",
    legacyTcgCents: 7700,
    pricesByFinish: { Holofoil: { market_cents: 7700 } },
    binCents: 6000,
    soldCents: 9000,
    condition: "Ungraded",
  },
  {
    // Blank card_number but a rarity = a CARD (unnumbered energy / Blue Border
    // promo), not a sealed product, so "Ungraded" is a normal single condition.
    key: "blank-number-card",
    cardType: "Normal",
    cardNumber: null,
    rarity: "Common",
    legacyTcgCents: 8000,
    pricesByFinish: { Normal: { market_cents: 8000 } },
    binCents: 5000,
    soldCents: SOLD,
    condition: "Ungraded",
  },
];

describeIfEnabled("market_deal_finder both anchors (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const stamp = Date.now();
  const cardIds = new Map<string, string>();

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    for (const f of FIXTURES) {
      const { data: card, error: cardErr } = await admin
        .from("pokemon_card_images")
        .insert({
          tcgplayer_product_id: 960000000 + Math.floor(Math.random() * 1000000),
          name: `Both Anchors ${f.key}`,
          card_number: f.cardNumber,
          series: "Both Anchors Test Series",
          card_set: `Both Anchors Test Set ${stamp}`,
          rarity: f.rarity,
          tcgplayer_price_cents: f.legacyTcgCents,
          tcgplayer_prices_by_finish: f.pricesByFinish,
        })
        .select("id")
        .single();
      if (cardErr) throw cardErr;
      const cardId = card!.id as string;
      cardIds.set(f.key, cardId);

      const { error: rssErr } = await admin.from("market_rss_cards").insert({
        pokemon_card_image_id: cardId,
        rss_title: `Both Anchors ${f.key}`,
        card_type: f.cardType,
        average_price_cents: f.binCents,
        price_cents_history: [f.binCents],
        listing_url: `https://www.ebay.com/itm/both-${stamp}-${f.key}`,
        ebay_item_id: `v1|both-${stamp}-${f.key}|0`,
        listing_condition: f.condition,
        updated_at: new Date().toISOString(),
      });
      if (rssErr) throw rssErr;

      const { error: soldErr } = await admin.from("market_sold_comps").insert({
        pokemon_card_image_id: cardId,
        card_type: f.cardType,
        rss_title: `Both Anchors ${f.key}`,
        average_price_cents: f.soldCents,
        sample_size: 5,
        source: "observed",
        last_checked_at: new Date().toISOString(),
      });
      if (soldErr) throw soldErr;
    }
  });

  afterAll(async () => {
    if (!admin) return;
    for (const cardId of cardIds.values()) {
      await admin.from("market_rss_cards").delete().eq("pokemon_card_image_id", cardId);
      // card delete cascades market_sold_comps.
      await admin.from("pokemon_card_images").delete().eq("id", cardId);
    }
  });

  async function dealFor(key: string, client: SupabaseClient = admin) {
    const { data, error } = await client
      .from("market_deal_finder")
      .select(
        "pokemon_card_image_id, discount_pct, savings_cents, tcg_market_cents, bin_condition, headline_discount_pct, headline_savings_cents",
      )
      .eq("pokemon_card_image_id", cardIds.get(key)!);
    expect(error).toBeNull();
    return data ?? [];
  }

  it("excludes a listing under the comp but not 20% under the TCGplayer market", async () => {
    expect(await dealFor("under-comp-not-tcg")).toHaveLength(0);
  });

  it("includes a listing under both; discount stays vs the comp; tcg_market_cents is per-finish", async () => {
    const rows = await dealFor("under-both");
    expect(rows).toHaveLength(1);
    expect(rows[0].discount_pct).toBe(50);
    expect(rows[0].tcg_market_cents).toBe(8000);
  });

  it("falls back to the comp-only rule when there is no TCGplayer baseline", async () => {
    const rows = await dealFor("no-tcg");
    expect(rows).toHaveLength(1);
    expect(rows[0].tcg_market_cents).toBeNull();
    expect(rows[0].bin_condition).toBeNull(); // unstated condition stays visible
  });

  it("judges the ratio guard against the per-finish price, not the card-level one", async () => {
    const rows = await dealFor("per-finish-guard");
    expect(rows).toHaveLength(1);
    expect(rows[0].tcg_market_cents).toBe(9000);
  });

  it("falls back to the card-level price for the guard when the finish has no price", async () => {
    expect(await dealFor("guard-fallback")).toHaveLength(0);
  });

  it("excludes graded listings, case/whitespace-insensitively and localized", async () => {
    expect(await dealFor("graded-single")).toHaveLength(0);
    expect(await dealFor("graded-messy")).toHaveLength(0);
    expect(await dealFor("graded-localized")).toHaveLength(0);
    expect(await dealFor("ungraded-localized")).toHaveLength(1);
  });

  it("keeps Used on a single", async () => {
    expect(await dealFor("single-used")).toHaveLength(1);
  });

  it("excludes non-new stated conditions on sealed; keeps new and unstated", async () => {
    expect(await dealFor("sealed-used")).toHaveLength(0);
    expect(await dealFor("sealed-open-box")).toHaveLength(0);
    expect(await dealFor("sealed-new")).toHaveLength(1);
    expect(await dealFor("sealed-unstated")).toHaveLength(1);
  });

  it("treats a blank-number card with a rarity as a single, not sealed", async () => {
    expect(await dealFor("blank-number-card")).toHaveLength(1);
  });

  it("stays anon-readable, including tcg_market_cents and the headline columns", async () => {
    const rows = await dealFor("under-both", anon);
    expect(rows).toHaveLength(1);
    expect(rows[0].tcg_market_cents).toBe(8000);
    expect(rows[0].headline_discount_pct).toBe(38);
    expect(rows[0].headline_savings_cents).toBe(3000);
  });

  describe("headline_discount_pct / headline_savings_cents", () => {
    it("equal the comp-based columns when there is no TCGplayer price", async () => {
      const [row] = await dealFor("no-tcg");
      expect(row.headline_discount_pct).toBe(row.discount_pct);
      expect(row.headline_savings_cents).toBe(row.savings_cents);
      expect(row.headline_discount_pct).toBe(50);
      expect(row.headline_savings_cents).toBe(5000);
    });

    it("equal the comp-based columns when TCGplayer is above the comp", async () => {
      const rows = await dealFor("tcg-above-comp");
      expect(rows).toHaveLength(1);
      expect(rows[0].tcg_market_cents).toBe(12000);
      expect(rows[0].headline_discount_pct).toBe(rows[0].discount_pct);
      expect(rows[0].headline_savings_cents).toBe(rows[0].savings_cents);
      expect(rows[0].headline_discount_pct).toBe(50);
    });

    it("equal the comp-based columns on a comp/TCG tie", async () => {
      const rows = await dealFor("tcg-equals-comp");
      expect(rows).toHaveLength(1);
      expect(rows[0].headline_discount_pct).toBe(rows[0].discount_pct);
      expect(rows[0].headline_savings_cents).toBe(rows[0].savings_cents);
    });

    it("are measured against TCGplayer when it is below the comp (numeric round, half away from zero)", async () => {
      // under-both: comp 10000, TCG 8000, BIN 5000 -> 37.5% rounds to 38.
      const [a] = await dealFor("under-both");
      expect(a.discount_pct).toBe(50);
      expect(a.savings_cents).toBe(5000);
      expect(a.headline_discount_pct).toBe(38);
      expect(a.headline_savings_cents).toBe(3000);

      const [b] = await dealFor("tcg-below-comp-near-floor");
      expect(b.discount_pct).toBe(33);
      expect(b.savings_cents).toBe(3000);
      expect(b.headline_discount_pct).toBe(22);
      expect(b.headline_savings_cents).toBe(1700);

      // per-finish-guard: TCG (Holo) 9000 -> 1 - 5000/9000 = 44.4% -> 44.
      const [c] = await dealFor("per-finish-guard");
      expect(c.headline_discount_pct).toBe(44);
      expect(c.headline_savings_cents).toBe(4000);
    });

    it("never exceed the comp-based discount and never fall below the 20% floor", async () => {
      for (const key of cardIds.keys()) {
        for (const row of await dealFor(key)) {
          expect(row.headline_discount_pct).toBeLessThanOrEqual(row.discount_pct);
          expect(row.headline_discount_pct).toBeGreaterThanOrEqual(20);
          expect(row.headline_savings_cents).toBeLessThanOrEqual(row.savings_cents);
        }
      }
    });
  });
});
