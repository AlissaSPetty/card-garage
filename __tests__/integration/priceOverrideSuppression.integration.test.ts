// DB-backed integration test for the curated TCGplayer price override
// (migration 20261028000000_price_override_suppress_implausible.sql).
//
// WHY THIS CAN ONLY BE TESTED AGAINST A REAL POSTGRES. The whole mechanism is
// a BEFORE INSERT OR UPDATE trigger whose entire job is to survive a writer
// that does not know it exists — the nightly tcgcsv catalog ingest, which
// upserts on tcgplayer_product_id and re-sends the bogus price every night.
// There is no pure function to unit-test: the claims are
//
//   1. a card whose tcgplayer_product_id has an override row with a NULL
//      override_price_cents lands with BOTH price columns NULL — on INSERT and
//      again on every ingest-shaped UPDATE that re-sends the bogus value
//      (nulling only the legacy scalar would leave the number on screen,
//      because the display reads the per-finish JSON's
//      `market_cents ?? low_cents ?? direct_cents`);
//   2. plpgsql FOUND semantics: "row exists with a NULL value" (suppress) is
//      distinct from "no row" (leave the ingest value alone) — a card with no
//      override row must be completely untouched;
//   3. the non-null branch pins the price into BOTH columns and leaves no
//      stale wrong number anywhere in the JSON;
//   4. suppression does NOT cost the card its sold-comp eligibility: SQL
//      tcgplayer_active_finishes() reads a NULL prices JSON as "TCG data has
//      not arrived — do not delete anything" and returns all three finishes;
//   5. the table is an operator-only surface (invariant #8) and the seeded
//      production row is present.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping priceOverrideSuppression.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

/** The one product the migration seeds. Must never be deleted by this test. */
const SEEDED_PRODUCT_ID = 680957;

type PriceRow = {
  tcgplayer_product_id: number;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, Record<string, number | null>> | null;
};

const PRICE_SELECT =
  "tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish";

/** The exact shape the catalog ingest stores for the real $100k joke listing. */
const BOGUS_FINISH_JSON = {
  Holofoil: {
    low_cents: 10_000_000,
    high_cents: 10_000_000,
    direct_cents: null,
    market_cents: null,
  },
} as const;

describeIfEnabled("TCGplayer price override / suppression (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Unique per run so a leftover row from a failed run cannot satisfy a match.
  const STAMP = Date.now();
  const MARK = `ZzPriceOv${STAMP}`;
  // Fixture product ids, far out of the way of any real/seeded catalog row.
  const BASE_PID = 970_000_000 + (STAMP % 1_000_000) * 10;
  const PID = {
    suppressed: BASE_PID + 1, // override row, NULL value  → suppress
    control: BASE_PID + 2, // no override row           → untouched
    pinned: BASE_PID + 3, // override row, 5000        → pin
  };
  const PIN_CENTS = 5000;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let user: SupabaseClient;
  let userId: string | null = null;

  const readPrice = async (productId: number): Promise<PriceRow> => {
    const { data, error } = await admin
      .from("pokemon_card_images")
      .select(PRICE_SELECT)
      .eq("tcgplayer_product_id", productId)
      .single();
    expect(error).toBeNull();
    return data as PriceRow;
  };

  /**
   * Writes a card the way the nightly catalog ingest does — upsert on
   * tcgplayer_product_id, sending both price columns. Deliberately does NOT
   * read the result back from RETURNING: trg_pokemon_card_images_noop_suppress
   * makes suppressed rows absent from RETURNING (20260703045951), which is a
   * normal outcome here, not a failure.
   */
  const ingestUpsert = async (
    productId: number,
    priceCents: number | null,
    byFinish: Record<string, unknown> | null,
  ) => {
    const { error } = await admin.from("pokemon_card_images").upsert(
      {
        tcgplayer_product_id: productId,
        name: `${MARK} ${productId}`,
        card_number: "143/191",
        card_set: `${MARK} Set`,
        series: MARK,
        tcgplayer_price_cents: priceCents,
        tcgplayer_prices_by_finish: byFinish,
      },
      { onConflict: "tcgplayer_product_id" },
    );
    expect(error).toBeNull();
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // A signed-in NON-operator: the role that must not be able to read the
    // operator-curated override list.
    const email = `zzpriceov${STAMP}@example.com`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
    });
    if (createErr) throw createErr;
    userId = created.user?.id ?? null;
    user = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInErr } = await user.auth.signInWithPassword({
      email,
      password: "test-password-1234",
    });
    if (signInErr) throw signInErr;

    // Curate two of the three fixture products. `control` gets NO row — that
    // absence is the test for the FOUND branch.
    const { error: ovErr } = await admin.from("pokemon_card_price_override").insert([
      { tcgplayer_product_id: PID.suppressed, override_price_cents: null, note: `${MARK} suppress` },
      { tcgplayer_product_id: PID.pinned, override_price_cents: PIN_CENTS, note: `${MARK} pin` },
    ]);
    if (ovErr) throw ovErr;
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await admin
      .from("pokemon_card_images")
      .delete()
      .in("tcgplayer_product_id", [PID.suppressed, PID.control, PID.pinned]);
    // Never touches SEEDED_PRODUCT_ID.
    await admin
      .from("pokemon_card_price_override")
      .delete()
      .in("tcgplayer_product_id", [PID.suppressed, PID.pinned]);
    if (userId) await admin.auth.admin.deleteUser(userId);
  }, 60_000);

  describe("the INSERT path (a brand-new catalog row)", () => {
    it("suppresses BOTH price columns for an overridden product", async () => {
      await ingestUpsert(PID.suppressed, 10_000_000, { ...BOGUS_FINISH_JSON });

      const row = await readPrice(PID.suppressed);
      // The legacy scalar drives price-desc sorts...
      expect(row.tcgplayer_price_cents).toBeNull();
      // ...and the per-finish JSON is what actually renders (tcgPrimaryCents =
      // market ?? low ?? direct), so it must go too. Nulling one is not a fix.
      expect(row.tcgplayer_prices_by_finish).toBeNull();
    });

    it("leaves a product with no override row completely alone", async () => {
      await ingestUpsert(PID.control, 12_345, {
        Normal: { low_cents: 12_000, high_cents: 13_000, direct_cents: null, market_cents: 12_345 },
      });

      const row = await readPrice(PID.control);
      expect(row.tcgplayer_price_cents).toBe(12_345);
      expect(row.tcgplayer_prices_by_finish).toEqual({
        Normal: { low_cents: 12_000, high_cents: 13_000, direct_cents: null, market_cents: 12_345 },
      });
    });
  });

  describe("the UPDATE path (the nightly ingest re-clobber this exists to defeat)", () => {
    it("re-suppresses when the ingest re-sends the bogus price", async () => {
      // Precondition: already suppressed by the INSERT-path test.
      expect((await readPrice(PID.suppressed)).tcgplayer_price_cents).toBeNull();

      await ingestUpsert(PID.suppressed, 10_000_000, { ...BOGUS_FINISH_JSON });

      const row = await readPrice(PID.suppressed);
      expect(row.tcgplayer_price_cents).toBeNull();
      expect(row.tcgplayer_prices_by_finish).toBeNull();
    });

    it("suppresses a DIFFERENT bogus value too — the rule is the row, not the number", async () => {
      // The backfill/trigger must not be keyed on the specific 10000000 that
      // was measured; a joke listing that moves to $250k is the same defect.
      await ingestUpsert(PID.suppressed, 25_000_000, {
        Holofoil: { low_cents: 25_000_000, high_cents: 25_000_000, direct_cents: null, market_cents: null },
      });

      const row = await readPrice(PID.suppressed);
      expect(row.tcgplayer_price_cents).toBeNull();
      expect(row.tcgplayer_prices_by_finish).toBeNull();
    });

    it("still leaves the un-overridden control row alone on update", async () => {
      await ingestUpsert(PID.control, 22_222, {
        Normal: { low_cents: 22_000, high_cents: 23_000, direct_cents: null, market_cents: 22_222 },
      });

      const row = await readPrice(PID.control);
      expect(row.tcgplayer_price_cents).toBe(22_222);
      expect(row.tcgplayer_prices_by_finish?.Normal?.market_cents).toBe(22_222);
    });
  });

  describe("the non-null (pin) branch", () => {
    it("pins the legacy scalar and rewrites every finish, leaving no stale number", async () => {
      await ingestUpsert(PID.pinned, 999_999, {
        Normal: { low_cents: 999_999, high_cents: 999_999, direct_cents: 111, market_cents: null },
        Holofoil: { low_cents: 888, high_cents: 999, direct_cents: null, market_cents: 777 },
      });

      const row = await readPrice(PID.pinned);
      expect(row.tcgplayer_price_cents).toBe(PIN_CENTS);
      // Every finish key survives, carrying ONLY the pinned value as
      // market_cents. low/high/direct are nulled because CardPricingPanel's
      // Low/High tabs would otherwise still show the wrong original numbers.
      expect(row.tcgplayer_prices_by_finish).toEqual({
        Normal: { market_cents: PIN_CENTS, low_cents: null, high_cents: null, direct_cents: null },
        Holofoil: { market_cents: PIN_CENTS, low_cents: null, high_cents: null, direct_cents: null },
      });
    });

    it("refuses a 0 pin — 0 already means 'no price signal' to the finish tri-sync", async () => {
      const { error } = await admin
        .from("pokemon_card_price_override")
        .insert({ tcgplayer_product_id: BASE_PID + 9, override_price_cents: 0, note: `${MARK} zero` });
      expect(error).not.toBeNull();
    });
  });

  describe("sold-comp eligibility is preserved by suppression", () => {
    it("tcgplayer_active_finishes() still returns all three finishes", async () => {
      const { data: card, error: cardErr } = await admin
        .from("pokemon_card_images")
        .select("id")
        .eq("tcgplayer_product_id", PID.suppressed)
        .single();
      expect(cardErr).toBeNull();

      const { data, error } = await admin.rpc("tcgplayer_active_finishes", {
        p_card_id: (card as { id: string }).id,
      });
      expect(error).toBeNull();
      // A NULL prices JSON is the function's "TCG data has not arrived — do not
      // delete anything" fallback. If suppression instead wrote an empty JSON
      // object this would come back empty and every sold enqueuer would skip
      // the card, which is the failure mode the migration comment warns about.
      expect(new Set(data as string[])).toEqual(new Set(["Normal", "Holo", "Reverse Holo"]));
    });
  });

  describe("operator-only surface (invariant #8)", () => {
    it("hides every row from anon", async () => {
      const { data, error } = await anon.from("pokemon_card_price_override").select("*");
      // RLS with no anon SELECT policy: zero rows, not an error.
      expect(error).toBeNull();
      expect(data ?? []).toHaveLength(0);
    });

    it("hides every row from a signed-in non-operator", async () => {
      const { data, error } = await user.from("pokemon_card_price_override").select("*");
      expect(error).toBeNull();
      expect(data ?? []).toHaveLength(0);
    });

    it("refuses writes from anon and from a signed-in non-operator", async () => {
      for (const client of [anon, user]) {
        const { error } = await client
          .from("pokemon_card_price_override")
          .insert({ tcgplayer_product_id: BASE_PID + 8, override_price_cents: null });
        expect(error).not.toBeNull();
      }
      // And nothing landed.
      const { data } = await admin
        .from("pokemon_card_price_override")
        .select("tcgplayer_product_id")
        .eq("tcgplayer_product_id", BASE_PID + 8);
      expect(data ?? []).toHaveLength(0);
    });
  });

  describe("the seeded production row", () => {
    it("suppresses the measured $100k joke listing", async () => {
      const { data, error } = await admin
        .from("pokemon_card_price_override")
        .select("tcgplayer_product_id, override_price_cents, note")
        .eq("tcgplayer_product_id", SEEDED_PRODUCT_ID)
        .maybeSingle();
      expect(error).toBeNull();
      expect(data).not.toBeNull();
      // NULL is the whole point: it is the suppress marker, not a missing value.
      expect((data as { override_price_cents: number | null }).override_price_cents).toBeNull();
      expect((data as { note: string | null }).note ?? "").toMatch(/100,000|100000/);
    });
  });
});
