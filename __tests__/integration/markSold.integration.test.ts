// DB-backed integration test for "Mark sold" on a deal card
// (migration 20261008000000 + the market-listing-mark-sold Edge Function's DB
// writes). The Edge Function itself needs live eBay creds, so this test does
// not invoke it; it pins the DB contract the function relies on, none of which
// any Vitest suite covers:
//
//   1. market_observed_sales.method admits 'user_confirmed' and still rejects
//      the removed 'disappearance' (the widened CHECK),
//   2. the partial unique index caps user_confirmed at one row per listing,
//   3. market_observed_sold_summary exposes user_confirmed_count and a single
//      user_confirmed sale reads as sample_size 1 at the sale price (this is
//      what lets the sold-queue worker's observed fallback seed a comp at
//      sample >= 1),
//   4. market_deal_finder drops a listing the moment its ebay_item_id lands in
//      market_listing_qty_ended (how the discount stops showing),
//   5. market_listing_qty_ended is anon-readable so the security_invoker deal
//      view still works for logged-out visitors,
//   6. market_sold_force_enqueue enqueues the card (the single-writer path the
//      function routes the sale through).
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
    "Skipping markSold.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const DEAL_SELECT =
  "pokemon_card_image_id, card_type, bin_price_cents, bin_ebay_item_id, sold_avg_cents, discount_pct";

describeIfEnabled("mark sold (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let cardId: string;

  const stamp = Date.now();
  const ITEM_ID = `v1|mark-sold-${stamp}|0`; // the deal listing's eBay item id
  const SOLD_CENTS = 10000;
  const BIN_CENTS = 5000; // 50% under comp — inside the [0.25, 0.80] band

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

    const { data: card, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        tcgplayer_product_id: 950000000 + Math.floor(Math.random() * 1000000),
        name: "Mark Sold Test Charizard",
        card_number: "4/102",
        series: "Mark Sold Test Series",
        card_set: `Mark Sold Test Set ${stamp}`,
        rarity: "Rare Holo",
        // tcg == sold so sold_comp_ratio_ok() passes (ratio 1.0).
        tcgplayer_price_cents: SOLD_CENTS,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    cardId = card!.id as string;

    // The BIN side of the deal.
    const { error: rssErr } = await admin.from("market_rss_cards").insert({
      pokemon_card_image_id: cardId,
      rss_title: "Mark Sold Test Charizard Holo",
      card_type: "Holo",
      average_price_cents: BIN_CENTS,
      listing_url: `https://www.ebay.com/itm/${stamp}`,
      ebay_item_id: ITEM_ID,
      updated_at: new Date().toISOString(),
    });
    if (rssErr) throw rssErr;

    // The sold-comp side (priced, non-placeholder).
    const { error: soldErr } = await admin.from("market_sold_comps").insert({
      pokemon_card_image_id: cardId,
      card_type: "Holo",
      rss_title: "Mark Sold Test Charizard Holo",
      average_price_cents: SOLD_CENTS,
      sample_size: 5,
      source: "observed",
      last_checked_at: new Date().toISOString(),
    });
    if (soldErr) throw soldErr;
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("market_listing_qty_ended").delete().eq("ebay_item_id", ITEM_ID);
    await admin.from("market_sold_finish_queue").delete().eq("pokemon_card_image_id", cardId);
    await admin.from("market_rss_cards").delete().eq("pokemon_card_image_id", cardId);
    // card delete cascades market_sold_comps + market_observed_sales.
    if (cardId) await admin.from("pokemon_card_images").delete().eq("id", cardId);
  });

  it("admits method='user_confirmed' and rejects the removed 'disappearance'", async () => {
    const ok = await admin.from("market_observed_sales").insert({
      pokemon_card_image_id: cardId,
      card_type: "Holo",
      ebay_item_id: ITEM_ID,
      price_cents: BIN_CENTS,
      quantity: 1,
      method: "user_confirmed",
      confidence: 0.97,
      observed_at: new Date().toISOString(),
    });
    expect(ok.error).toBeNull();

    const bad = await admin.from("market_observed_sales").insert({
      pokemon_card_image_id: cardId,
      card_type: "Holo",
      ebay_item_id: `${ITEM_ID}|dis`,
      price_cents: BIN_CENTS,
      quantity: 1,
      method: "disappearance",
      confidence: 0.5,
      observed_at: new Date().toISOString(),
    });
    expect(bad.error).not.toBeNull(); // CHECK violation
  });

  it("caps user_confirmed at one row per listing (partial unique index)", async () => {
    const dup = await admin.from("market_observed_sales").insert({
      pokemon_card_image_id: cardId,
      card_type: "Holo",
      ebay_item_id: ITEM_ID, // same listing as the first test
      price_cents: BIN_CENTS,
      quantity: 1,
      method: "user_confirmed",
      confidence: 0.97,
      observed_at: new Date().toISOString(),
    });
    expect(dup.error?.code).toBe("23505"); // unique violation
  });

  it("summary exposes user_confirmed_count; one confirmed sale reads as sample 1 at the price", async () => {
    const { data, error } = await admin
      .from("market_observed_sold_summary")
      .select("sample_size, average_price_cents, user_confirmed_count")
      .eq("pokemon_card_image_id", cardId)
      .eq("card_type", "Holo")
      .maybeSingle();
    expect(error).toBeNull();
    expect(data?.sample_size).toBe(1);
    expect(data?.user_confirmed_count).toBe(1);
    expect(data?.average_price_cents).toBe(BIN_CENTS);
  });

  it("shows the deal until its listing is marked ended, then drops it", async () => {
    const before = await admin
      .from("market_deal_finder")
      .select(DEAL_SELECT)
      .eq("pokemon_card_image_id", cardId);
    expect(before.error).toBeNull();
    expect(before.data?.length).toBe(1);
    expect(before.data?.[0].discount_pct).toBe(50);

    const { error: endErr } = await admin
      .from("market_listing_qty_ended")
      .insert({ ebay_item_id: ITEM_ID, ended_at: new Date().toISOString(), http_status: 404 });
    expect(endErr).toBeNull();

    const after = await admin
      .from("market_deal_finder")
      .select(DEAL_SELECT)
      .eq("pokemon_card_image_id", cardId);
    expect(after.error).toBeNull();
    expect(after.data?.length).toBe(0);
  });

  it("lets anon read market_listing_qty_ended (so the invoker deal view works logged-out)", async () => {
    const { data, error } = await anon
      .from("market_listing_qty_ended")
      .select("ebay_item_id")
      .eq("ebay_item_id", ITEM_ID);
    expect(error).toBeNull();
    expect(data?.length).toBe(1);

    // And the deal view still resolves for anon (returns nothing now — excluded).
    const deal = await anon
      .from("market_deal_finder")
      .select("pokemon_card_image_id")
      .eq("pokemon_card_image_id", cardId);
    expect(deal.error).toBeNull();
    expect(deal.data?.length).toBe(0);
  });

  it("market_sold_force_enqueue enqueues the card+finish", async () => {
    const { error } = await admin.rpc("market_sold_force_enqueue", {
      p_card_id: cardId,
      p_card_type: "Holo",
    });
    expect(error).toBeNull();

    const { data, error: qErr } = await admin
      .from("market_sold_finish_queue")
      .select("pokemon_card_image_id, card_type")
      .eq("pokemon_card_image_id", cardId)
      .eq("card_type", "Holo");
    expect(qErr).toBeNull();
    expect(data?.length).toBe(1);
  });
});

// Price-discovery PR 7 (20261105000000): market_deal_finder hides cards in
// presale / launch week (release day 0-7) and appends set_release_date so the
// client can label days 8+. NULL release date stays visible. Own fixtures, so
// the mark-sold cases above (which end their listing) can't interfere.
describeIfEnabled("deal finder launch-week hide (integration, price-discovery PR 7)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const stamp = Date.now();
  const SOLD_CENTS = 10000;
  const BIN_CENTS = 5000;
  const ids: Record<string, string> = {};

  /** UTC YYYY-MM-DD `days` days from today (negative = past) — current_date on Supabase. */
  const dayOffset = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  async function seedDeal(key: string, releaseDate: string | null, cardNumber: string | null) {
    const { data: card, error } = await admin
      .from("pokemon_card_images")
      .insert({
        tcgplayer_product_id: 960000000 + Math.floor(Math.random() * 1000000),
        name: `PD7 ${key}`,
        card_number: cardNumber,
        // Sealed (blank number) needs a blank rarity too, or the view reads it as a card.
        rarity: cardNumber ? "Rare Holo" : null,
        series: "PD7 Test Series",
        card_set: `PD7 Test Set ${key} ${stamp}`,
        set_release_date: releaseDate,
        tcgplayer_price_cents: SOLD_CENTS,
      })
      .select("id")
      .single();
    if (error) throw error;
    const id = card!.id as string;
    ids[key] = id;
    const cardType = cardNumber ? "Holo" : "Normal";
    const rss = await admin.from("market_rss_cards").insert({
      pokemon_card_image_id: id,
      rss_title: `PD7 ${key}`,
      card_type: cardType,
      average_price_cents: BIN_CENTS,
      listing_url: `https://www.ebay.com/itm/pd7-${key}-${stamp}`,
      ebay_item_id: `v1|pd7-${key}-${stamp}|0`,
      updated_at: new Date().toISOString(),
    });
    if (rss.error) throw rss.error;
    const sold = await admin.from("market_sold_comps").insert({
      pokemon_card_image_id: id,
      card_type: cardType,
      rss_title: `PD7 ${key}`,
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
      .select("pokemon_card_image_id, set_release_date, headline_discount_pct")
      .eq("pokemon_card_image_id", ids[key]);

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY to run integration tests.");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await seedDeal("launch3", dayOffset(-3), "1/100");
    await seedDeal("day0", dayOffset(0), "2/100");
    await seedDeal("day7", dayOffset(-7), "3/100");
    await seedDeal("day8", dayOffset(-8), "4/100");
    await seedDeal("day10", dayOffset(-10), "5/100");
    await seedDeal("presale", dayOffset(10), "6/100");
    await seedDeal("sealedLaunch", dayOffset(-3), null);
    await seedDeal("undated", null, "7/100");
    await seedDeal("settled", dayOffset(-400), "8/100");
  });

  afterAll(async () => {
    if (!admin) return;
    for (const id of Object.values(ids)) {
      await admin.from("market_rss_cards").delete().eq("pokemon_card_image_id", id);
      await admin.from("pokemon_card_images").delete().eq("id", id);
    }
  });

  it.each(["launch3", "day0", "day7", "presale", "sealedLaunch"])(
    "hides a card in presale / launch week (%s)",
    async (key) => {
      const { data, error } = await dealRows(admin, key);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    },
  );

  it("shows a day-8 / day-10 card with set_release_date appended", async () => {
    for (const [key, days] of [["day8", -8], ["day10", -10]] as const) {
      const { data, error } = await dealRows(admin, key);
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      expect(data![0].set_release_date).toBe(dayOffset(days));
      expect(data![0].headline_discount_pct).toBe(50);
    }
  });

  it("keeps a card with no release date (NULL phase) and a settled card", async () => {
    const undated = await dealRows(admin, "undated");
    expect(undated.error).toBeNull();
    expect(undated.data).toHaveLength(1);
    expect(undated.data![0].set_release_date).toBeNull();
    const settled = await dealRows(admin, "settled");
    expect(settled.data).toHaveLength(1);
  });

  it("anon can still read the view incl. set_release_date, and sees the same hide", async () => {
    const shown = await dealRows(anon, "day10");
    expect(shown.error).toBeNull();
    expect(shown.data).toHaveLength(1);
    expect(shown.data![0].set_release_date).toBe(dayOffset(-10));
    const hidden = await dealRows(anon, "launch3");
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([]);
  });
});
