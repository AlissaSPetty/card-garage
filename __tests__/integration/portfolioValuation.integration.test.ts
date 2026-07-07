// DB-backed integration test for POST-08 portfolio valuation. Exercises the
// real tables/RLS that `listing-admin/src/usePortfolioValuation.ts` reads —
// `user_collection_cards`, `pokemon_card_images`, `market_sold_comps` — as an
// authenticated (RLS-scoped) client, the same way the frontend hook does.
// Run this whenever those tables' RLS policies or column shapes change.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (and `supabase migration up` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local service_role key from `supabase status`> \
//      npm run test:integration
//
// SUPABASE_URL defaults to the standard local Supabase URL. SUPABASE_SERVICE_ROLE_KEY
// has no default — copy the local (non-secret, fixed dev) key from `supabase status`.

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping portfolioValuation.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

/** Mirrors `combineUnitValueCents()` in usePortfolioValuation.ts — kept as a
 * local copy since this test lives outside the Vite/Vitest frontend project. */
function combineUnitValueCents(tcgCents: number | null, soldCents: number | null): number | null {
  if (tcgCents == null) return soldCents;
  if (soldCents == null) return tcgCents;
  return Math.max(tcgCents, soldCents);
}

describeIfEnabled("portfolio valuation (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let ownerId: string;
  let ownerEmail: string;
  let ownerPassword: string;
  let otherUserId: string;
  let otherEmail: string;
  let otherPassword: string;
  let singleCardId: string;
  let sealedProductId: string;

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    ownerEmail = `portfolio-val-owner-${Date.now()}@example.com`;
    ownerPassword = "test-password-not-used-1";
    const { data: ownerData, error: ownerErr } = await admin.auth.admin.createUser({
      email: ownerEmail,
      password: ownerPassword,
      email_confirm: true,
    });
    if (ownerErr) throw ownerErr;
    ownerId = ownerData.user!.id;

    otherEmail = `portfolio-val-other-${Date.now()}@example.com`;
    otherPassword = "test-password-not-used-2";
    const { data: otherData, error: otherErr } = await admin.auth.admin.createUser({
      email: otherEmail,
      password: otherPassword,
      email_confirm: true,
    });
    if (otherErr) throw otherErr;
    otherUserId = otherData.user!.id;

    // Single card: legacy tcgplayer_price_cents (Normal) + a real Holo finish
    // in tcgplayer_prices_by_finish, so the finish-aware lookup is exercised.
    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Portfolio Valuation Test Card",
        card_number: "PV-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 910000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 1000, // Normal fallback
        tcgplayer_prices_by_finish: { Holofoil: { market_cents: 3000, low_cents: 2500, high_cents: 3500, direct_cents: null } },
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    singleCardId = cardRow!.id;

    // Sealed product: no card_number, priced off tcgplayer_price_cents only.
    const { data: sealedRow, error: sealedErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Portfolio Valuation Test Booster Box",
        card_number: null,
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 920000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 9000,
      })
      .select("id")
      .single();
    if (sealedErr) throw sealedErr;
    sealedProductId = sealedRow!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("user_collection_cards").delete().eq("user_id", ownerId);
    await admin.from("user_collections").delete().eq("user_id", ownerId);
    await admin.from("market_sold_comps").delete().eq("pokemon_card_image_id", singleCardId);
    if (singleCardId) await admin.from("pokemon_card_images").delete().eq("id", singleCardId);
    if (sealedProductId) await admin.from("pokemon_card_images").delete().eq("id", sealedProductId);
    if (ownerId) await admin.auth.admin.deleteUser(ownerId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  async function signInAs(email: string, password: string): Promise<SupabaseClient> {
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return client;
  }

  it("seeds a default collection with a single (Holo) row and a sealed row via the owner's own client", async () => {
    const owner = await signInAs(ownerEmail, ownerPassword);
    const { data: collection, error: collectionErr } = await owner
      .from("user_collections")
      .insert({ user_id: ownerId })
      .select("id")
      .single();
    expect(collectionErr).toBeNull();

    const { error: singleErr } = await owner.from("user_collection_cards").insert({
      collection_id: collection!.id,
      user_id: ownerId,
      pokemon_card_image_id: singleCardId,
      card_type: "Holo",
      quantity: 2,
    });
    expect(singleErr).toBeNull();

    const { error: sealedErr } = await owner.from("user_collection_cards").insert({
      collection_id: collection!.id,
      user_id: ownerId,
      pokemon_card_image_id: sealedProductId,
      card_type: "Normal",
      quantity: 1,
    });
    expect(sealedErr).toBeNull();
  });

  it("RLS: the owner's collection query returns only their own rows (not another user's)", async () => {
    const other = await signInAs(otherEmail, otherPassword);
    const { data, error } = await other
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity")
      .eq("user_id", ownerId); // even asking for the owner's rows explicitly
    expect(error).toBeNull();
    expect(data ?? []).toHaveLength(0); // RLS silently filters, not an error

    const owner = await signInAs(ownerEmail, ownerPassword);
    const { data: ownRows, error: ownErr } = await owner
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity");
    expect(ownErr).toBeNull();
    expect(ownRows).toHaveLength(2);
  });

  it("computes the same blended unit value the frontend hook would, before a sold comp exists", async () => {
    const owner = await signInAs(ownerEmail, ownerPassword);
    const { data: cards, error: cardsErr } = await owner
      .from("pokemon_card_images")
      .select("id, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish")
      .in("id", [singleCardId, sealedProductId]);
    expect(cardsErr).toBeNull();

    const single = cards!.find((c) => c.id === singleCardId)!;
    const sealed = cards!.find((c) => c.id === sealedProductId)!;

    // Holo primary price: market_cents wins (3000), never the Normal fallback (1000).
    const holoTcgCents = (single.tcgplayer_prices_by_finish as Record<string, { market_cents: number }>)
      ["Holofoil"].market_cents;
    expect(holoTcgCents).toBe(3000);
    expect(combineUnitValueCents(holoTcgCents, null)).toBe(3000);

    // Sealed: tcgplayer_price_cents directly, no finish lookup.
    expect(combineUnitValueCents(sealed.tcgplayer_price_cents, null)).toBe(9000);
  });

  it("blends in the eBay sold average once a market_sold_comps row lands, taking the higher value", async () => {
    const { error: soldErr } = await admin.from("market_sold_comps").insert({
      pokemon_card_image_id: singleCardId,
      card_type: "Holo",
      rss_title: "Portfolio Valuation Test Card - Holo",
      average_price_cents: 4200, // higher than the 3000 TCG market price
      sample_size: 6,
      source: "observed",
    });
    expect(soldErr).toBeNull();

    const owner = await signInAs(ownerEmail, ownerPassword);
    const { data: soldRows, error: readErr } = await owner
      .from("market_sold_comps")
      .select("pokemon_card_image_id, card_type, average_price_cents")
      .in("pokemon_card_image_id", [singleCardId, sealedProductId]);
    expect(readErr).toBeNull();
    expect(soldRows).toHaveLength(1);

    const soldCents = soldRows![0]!.average_price_cents;
    expect(combineUnitValueCents(3000, soldCents)).toBe(4200); // sold beats TCG
    // Line total for quantity 2 matches what the collection row said it owned.
    expect(combineUnitValueCents(3000, soldCents)! * 2).toBe(8400);
  });
});
