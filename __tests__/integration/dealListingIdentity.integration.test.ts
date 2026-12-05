// DB-backed integration test for the deal-listing identity exclusions in
// market_deal_finder (migration 20261108000000):
//
//   1. a row whose linked listing failed the ingest identity rule
//      (listing_mismatch_reason non-null) is excluded;
//   2. INTERIM rule: an untitled row (listing_title null) on a variant catalog
//      card — a name qualifier ([Staff] / stamp / prerelease …) or the Jumbo
//      Cards set — is excluded;
//   3. an untitled row on a plain card is kept, and so is an untitled row whose
//      only "variant" signal is set membership outside Jumbo Cards (World
//      Championship Decks / Prize Pack — no title, no evidence);
//   4. a TITLED row with a null reason on a variant card is kept (the interim
//      self-retires as re-ingest fills listing_title);
//   5. anon sees the same rows (security_invoker view, affiliate surface).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration -- dealListingIdentity

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping dealListingIdentity.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("deal finder listing identity (integration, 20261108000000)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const stamp = Date.now();
  const SOLD_CENTS = 10000;
  const BIN_CENTS = 5000; // 50% under both anchors — inside the deal band
  const ids: Record<string, string> = {};

  type Seed = {
    name: string;
    cardSet: string;
    listingTitle: string | null;
    reason: string | null;
  };

  async function seedDeal(key: string, s: Seed) {
    const { data: card, error } = await admin
      .from("pokemon_card_images")
      .insert({
        tcgplayer_product_id: 970000000 + Math.floor(Math.random() * 1000000),
        name: s.name,
        card_number: "10/100",
        rarity: "Rare Holo",
        series: "DLI Test Series",
        card_set: s.cardSet,
        set_release_date: "2020-01-01",
        tcgplayer_price_cents: SOLD_CENTS,
      })
      .select("id")
      .single();
    if (error) throw error;
    const id = card!.id as string;
    ids[key] = id;
    const rss = await admin.from("market_rss_cards").insert({
      pokemon_card_image_id: id,
      rss_title: `DLI ${key} ${stamp}`,
      card_type: "Holo",
      average_price_cents: BIN_CENTS,
      price_cents_history: [BIN_CENTS],
      listing_url: `https://www.ebay.com/itm/dli-${key}-${stamp}`,
      ebay_item_id: `v1|dli-${key}-${stamp}|0`,
      listing_title: s.listingTitle,
      listing_mismatch_reason: s.reason,
      updated_at: new Date().toISOString(),
    });
    if (rss.error) throw rss.error;
    const sold = await admin.from("market_sold_comps").insert({
      pokemon_card_image_id: id,
      card_type: "Holo",
      rss_title: `DLI ${key} ${stamp}`,
      average_price_cents: SOLD_CENTS,
      sample_size: 5,
      source: "observed",
      last_checked_at: new Date().toISOString(),
    });
    if (sold.error) throw sold.error;
  }

  const dealRows = (client: SupabaseClient, key: string) =>
    client
      .from("market_deal_finder")
      .select("pokemon_card_image_id, headline_discount_pct")
      .eq("pokemon_card_image_id", ids[key]);

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY to run integration tests.");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const plainSet = `DLI Plain Set ${stamp}`;
    await seedDeal("reason", {
      name: "DLI Umbreon", cardSet: plainSet, listingTitle: "DLI Umbreon 10/100 DMG", reason: "played",
    });
    await seedDeal("untitledStaff", {
      name: "DLI Machamp (Prerelease) [Staff]", cardSet: plainSet, listingTitle: null, reason: null,
    });
    await seedDeal("untitledJumbo", {
      name: "DLI Charizard ex", cardSet: "Jumbo Cards", listingTitle: null, reason: null,
    });
    await seedDeal("untitledPlain", {
      name: "DLI Pikachu", cardSet: plainSet, listingTitle: null, reason: null,
    });
    await seedDeal("untitledWcd", {
      name: "DLI Musharna - 2013 (Ian Whiton)", cardSet: "World Championship Decks", listingTitle: null, reason: null,
    });
    await seedDeal("untitledPrizePack", {
      name: "DLI Rillaboom - 014/072", cardSet: "Prize Pack Series Cards", listingTitle: null, reason: null,
    });
    await seedDeal("titledStaff", {
      name: "DLI Delphox [Staff]",
      cardSet: plainSet,
      listingTitle: "DLI Delphox 10/100 Staff Promo",
      reason: null,
    });
  });

  afterAll(async () => {
    if (!admin) return;
    for (const id of Object.values(ids)) {
      await admin.from("market_sold_comps").delete().eq("pokemon_card_image_id", id);
      await admin.from("market_rss_cards").delete().eq("pokemon_card_image_id", id);
      await admin.from("pokemon_card_images").delete().eq("id", id);
    }
  });

  it.each(["reason", "untitledStaff", "untitledJumbo"])("excludes %s", async (key) => {
    const { data, error } = await dealRows(admin, key);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it.each(["untitledPlain", "untitledWcd", "untitledPrizePack", "titledStaff"])(
    "keeps %s",
    async (key) => {
      const { data, error } = await dealRows(admin, key);
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      expect(data![0].headline_discount_pct).toBe(50);
    },
  );

  it("anon sees the same include/exclude", async () => {
    const kept = await dealRows(anon, "titledStaff");
    expect(kept.error).toBeNull();
    expect(kept.data).toHaveLength(1);
    const hidden = await dealRows(anon, "reason");
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([]);
  });

  it("admin_pricecharting_suspicious_tail (depends on the view) still selects", async () => {
    const { error } = await admin.from("admin_pricecharting_suspicious_tail").select("*").limit(1);
    expect(error).toBeNull();
  });
});
