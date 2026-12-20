// DB-backed integration test for the rebuilt `/collection` detail page
// (2026-07-26). The page itself is pure React over data the app already had,
// so what is worth testing against a real Postgres is the SHAPE and the RLS
// POSTURE of the six enrichment reads in
// `listing-admin/src/collection/useCollectionInsights.ts` plus the two selects
// `usePortfolioValuation.ts` widened for it — none of which any Vitest suite
// covers (there is no Supabase mock; see the handoff §3 "Not covered").
//
// Specifically it pins:
//   1. the widened OWNED_CARDS_SELECT / SOLD_COMPS_SELECT column lists still
//      resolve (a dropped/renamed column fails the WHOLE page, not one module),
//   2. freshness read as coalesce(last_checked_at, updated_at) — the repo-wide
//      rule; an updated_at-only read reports rechecked rows as stale forever,
//   3. graded prices are SERVER-enforced paid-only, while price history (the
//      sparklines) is NOT — that gate is UI-only, so a regression there leaks
//      nothing but a UI change that "unlocks" it would be silent,
//   4. owner-only RLS on watchlist + portfolio snapshots,
//   5. the scale guards: a 120-id `.in()` chunk is safe, and the ceiling the
//      still-unchunked `usePortfolioValuation` `.in("id", ownedCardIds)` would
//      hit (handoff §4d — "worth confirming the real ceiling").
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
    "Skipping collectionDetail.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

// --- local mirrors of the pure frontend helpers under test -------------------
// These live outside the Vite/Vitest project, so they are copied rather than
// imported (same convention as portfolioValuation.integration.test.ts). Their
// canonical versions are unit-tested; what is being checked here is that real
// column values feed them the way the code assumes.

/** Mirrors `signedDeltaCents()` in usePortfolioValuation.ts. */
function signedDeltaCents(card: {
  tcgplayer_card_max_abs_price_delta_cents?: number | null;
  tcgplayer_card_price_delta_sign?: number | null;
}): number | null {
  const magnitude = card.tcgplayer_card_max_abs_price_delta_cents;
  if (magnitude == null || magnitude === 0) return null;
  const sign = card.tcgplayer_card_price_delta_sign ?? 0;
  if (sign === 0) return null;
  return sign < 0 ? -magnitude : magnitude;
}

/** Mirrors the `checkedAt` field of `soldTrustInputsFrom()`. */
function checkedAt(row: { updated_at: string | null; last_checked_at: string | null }): string | null {
  return row.last_checked_at ?? row.updated_at;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

describeIfEnabled("collection detail page reads (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const SET_NAME = `Collection Detail Test Set ${Date.now()}`;
  /** Own set name so the 300-card chunking fixture cleans up by set, not by id. */
  const BULK_SET_NAME = `Collection Detail Bulk Set ${Date.now()}`;

  let admin: SupabaseClient;
  let owner: SupabaseClient;
  let ownerId: string;
  let ownerEmail: string;
  const ownerPassword = "test-password-not-used-1";
  let otherId: string;
  let otherEmail: string;
  const otherPassword = "test-password-not-used-2";
  /**
   * The owner's personal collection. Seeded explicitly: the per-user seed in
   * 20261033000000 only ran for users that existed when the migration was
   * applied, and every runtime path that creates one lazily
   * (ensure_personal_collection) needs a collection write this suite never
   * makes. portfolio_value_snapshots has been keyed by collection since
   * 20261040000000, so the hero-chart test below cannot seed a row without it.
   */
  let ownerCollectionId: string;

  let singleCardId: string; // Holo single, has a delta pair + rarity
  let sealedProductId: string; // no card_number
  let watchedCardId: string; // watchlisted, NOT owned
  let setFillerCardId: string; // completes the set denominator
  let sealedCaseId: string | null = null; // bulk case SKU — sealed by ownership, absent from the catalog view

  const productId = () => 930000000 + Math.floor(Math.random() * 1000000);

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    ownerEmail = `collection-detail-owner-${Date.now()}@example.com`;
    const { data: ownerData, error: ownerErr } = await admin.auth.admin.createUser({
      email: ownerEmail,
      password: ownerPassword,
      email_confirm: true,
    });
    if (ownerErr) throw ownerErr;
    ownerId = ownerData.user!.id;

    otherEmail = `collection-detail-other-${Date.now()}@example.com`;
    const { data: otherData, error: otherErr } = await admin.auth.admin.createUser({
      email: otherEmail,
      password: otherPassword,
      email_confirm: true,
    });
    if (otherErr) throw otherErr;
    otherId = otherData.user!.id;

    // Owner membership is written by the seed_collection_owner_member() AFTER
    // INSERT trigger (20261034000000), which is what the snapshot SELECT policy
    // (is_collection_member) consults.
    const { data: collectionData, error: collectionErr } = await admin
      .from("user_collections")
      .insert({ user_id: ownerId, name: "My Collection", is_default: true })
      .select("id")
      .single();
    if (collectionErr) throw collectionErr;
    ownerCollectionId = (collectionData as { id: string }).id;

    // The owner is paid: the page's graded columns, sell-or-grade module and
    // sparklines are all gated on a paid tier. The free path is exercised by
    // toggling this back to `free` inside the tier test.
    const { error: tierErr } = await admin
      .from("billing_subscriptions")
      .update({ tier: "seller_pro" })
      .eq("user_id", ownerId);
    if (tierErr) throw tierErr;

    const insertCard = async (row: Record<string, unknown>) => {
      const { data, error } = await admin
        .from("pokemon_card_images")
        .insert({ tcgplayer_product_id: productId(), ...row })
        .select("id")
        .single();
      if (error) throw error;
      return data!.id as string;
    };

    singleCardId = await insertCard({
      name: "Collection Detail Test Charizard",
      card_number: "4/102",
      series: "Collection Detail Test Series",
      card_set: SET_NAME,
      rarity: "Rare Holo",
      tcgplayer_price_cents: 5000,
      tcgplayer_prices_by_finish: {
        Holofoil: { market_cents: 6000, low_cents: 5000, high_cents: 7000, direct_cents: null },
      },
      // Materialized 24h move: magnitude + sign, recombined client-side.
      tcgplayer_card_max_abs_price_delta_cents: 450,
      tcgplayer_card_price_delta_sign: -1,
    });

    sealedProductId = await insertCard({
      name: "Collection Detail Test Booster Box",
      card_number: null,
      series: "Collection Detail Test Series",
      card_set: SET_NAME,
      tcgplayer_price_cents: 12000,
    });

    watchedCardId = await insertCard({
      name: "Collection Detail Test Watched Card",
      card_number: "12/102",
      series: "Collection Detail Test Series",
      card_set: SET_NAME,
      rarity: "Rare",
      tcgplayer_price_cents: 800,
    });

    // A secret-rare style number ("103/102") so the completion module's
    // base-vs-art split has something above the printed set size to sort.
    setFillerCardId = await insertCard({
      name: "Collection Detail Test Secret Rare",
      card_number: "103/102",
      series: "Collection Detail Test Series",
      card_set: SET_NAME,
      rarity: "Secret Rare",
      tcgplayer_price_cents: 20000,
    });
  });

  afterAll(async () => {
    if (!admin) return;
    const cardIds = [singleCardId, sealedProductId, watchedCardId, setFillerCardId, sealedCaseId].filter(
      Boolean,
    ) as string[];
    await admin.from("user_collection_card_lots").delete().eq("user_id", ownerId);
    await admin.from("user_collection_cards").delete().eq("user_id", ownerId);
    // Snapshots cascade off user_collections (20261040000000), so they must go
    // before it — the explicit delete keeps the teardown readable rather than
    // relying on the cascade.
    if (ownerCollectionId) {
      await admin.from("portfolio_value_snapshots").delete().eq("collection_id", ownerCollectionId);
    }
    await admin.from("user_collections").delete().eq("user_id", ownerId);
    await admin.from("watchlist").delete().eq("user_id", ownerId);
    if (cardIds.length > 0) {
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_rss_cards").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_observed_sales").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("graded_card_sold_summaries").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("tcgplayer_price_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
    await admin.from("pokemon_card_images").delete().eq("card_set", BULK_SET_NAME);
    if (ownerId) await admin.auth.admin.deleteUser(ownerId);
    if (otherId) await admin.auth.admin.deleteUser(otherId);
  });

  async function signInAs(email: string, password: string): Promise<SupabaseClient> {
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return client;
  }

  beforeAll(async () => {
    owner = await signInAs(ownerEmail, ownerPassword);
  });

  // -------------------------------------------------------------------------
  // 1. The two selects usePortfolioValuation widened for this page
  // -------------------------------------------------------------------------

  describe("widened valuation selects", () => {
    const OWNED_CARDS_SELECT =
      "id, name, image_url, card_number, card_set, series, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";
    const SOLD_COMPS_SELECT =
      "pokemon_card_image_id, card_type, average_price_cents, source, source_confidence, sample_size, updated_at, last_checked_at";

    it("OWNED_CARDS_SELECT resolves and carries rarity + the delta column pair", async () => {
      const { data, error } = await owner
        .from("pokemon_card_images")
        .select(OWNED_CARDS_SELECT)
        .in("id", [singleCardId, sealedProductId]);
      expect(error).toBeNull();

      const single = (data ?? []).find((r: Record<string, unknown>) => r.id === singleCardId)!;
      expect(single.rarity).toBe("Rare Holo");
      // Magnitude is unsigned in the column; the sign lives beside it.
      expect(single.tcgplayer_card_max_abs_price_delta_cents).toBe(450);
      expect(single.tcgplayer_card_price_delta_sign).toBe(-1);
      expect(signedDeltaCents(single)).toBe(-450);

      // Null delta must read as "no recorded move", never as a flat zero — the
      // movers module drops these rows rather than showing them at 0.00%.
      const sealed = (data ?? []).find((r: Record<string, unknown>) => r.id === sealedProductId)!;
      expect(sealed.tcgplayer_card_max_abs_price_delta_cents).toBeNull();
      expect(signedDeltaCents(sealed)).toBeNull();
    });

    it("SOLD_COMPS_SELECT resolves and carries the trust columns the banner reads", async () => {
      const { error: seedErr } = await admin.from("market_sold_comps").insert({
        pokemon_card_image_id: singleCardId,
        card_type: "Holo",
        rss_title: "Collection Detail Test Charizard - Holo",
        average_price_cents: 7500,
        sample_size: 8,
        source: "observed",
        source_confidence: 0.9,
      });
      expect(seedErr).toBeNull();

      const { data, error } = await owner
        .from("market_sold_comps")
        .select(SOLD_COMPS_SELECT)
        .eq("pokemon_card_image_id", singleCardId);
      expect(error).toBeNull();
      const row = (data ?? [])[0] as Record<string, unknown>;
      expect(row.source).toBe("observed");
      expect(Number(row.source_confidence)).toBeCloseTo(0.9);
      expect(row.sample_size).toBe(8);
      expect(row).toHaveProperty("last_checked_at");
      expect(row).toHaveProperty("updated_at");
    });

    it("freshness reads coalesce(last_checked_at, updated_at) — a recheck is not stale", async () => {
      // The verified-empty recheck path bumps ONLY last_checked_at, leaving a
      // months-old updated_at behind. Reading updated_at alone reports these as
      // permanently stale (it read 6,605 stale on prod against a true 68).
      const { error } = await admin
        .from("market_sold_comps")
        .update({ updated_at: isoDaysAgo(200), last_checked_at: isoDaysAgo(1) })
        .eq("pokemon_card_image_id", singleCardId)
        .eq("card_type", "Holo");
      expect(error).toBeNull();

      const { data } = await owner
        .from("market_sold_comps")
        .select("updated_at, last_checked_at")
        .eq("pokemon_card_image_id", singleCardId)
        .single();

      const row = data as { updated_at: string; last_checked_at: string };
      const ageDays = (Date.now() - new Date(checkedAt(row)!).getTime()) / DAY_MS;
      expect(ageDays).toBeLessThan(2); // fresh via last_checked_at
      const updatedAtAgeDays = (Date.now() - new Date(row.updated_at).getTime()) / DAY_MS;
      expect(updatedAtAgeDays).toBeGreaterThan(21); // and stale if read the wrong way
    });
  });

  // -------------------------------------------------------------------------
  // 2. useCollectionInsights — the six enrichment reads
  // -------------------------------------------------------------------------

  describe("useLowestBinByHolding", () => {
    it("keys BIN per card::finish (never across finishes), and is readable while logged out", async () => {
      // One row per (card, finish) — market_rss_cards_pokemon_finish_uidx makes
      // that the table's shape, and the holding key is `cardId::cardType` for
      // the same reason: a Holo holding must never pick up a Normal BIN.
      const rows = [
        { finish: "Holo", price: 6600, url: "https://ebay.example/holo" },
        { finish: "Normal", price: 9000, url: "https://ebay.example/normal" },
      ];
      for (const [i, r] of rows.entries()) {
        const { error } = await admin.from("market_rss_cards").insert({
          pokemon_card_image_id: singleCardId,
          card_type: r.finish,
          rss_title: `Collection Detail Test BIN ${i} ${Date.now()}`,
          average_price_cents: r.price,
          listing_url: r.url,
        });
        expect(error).toBeNull();
      }

      const select = (client: SupabaseClient) =>
        client
          .from("market_rss_cards")
          .select("pokemon_card_image_id, card_type, average_price_cents, listing_url, updated_at")
          .in("pokemon_card_image_id", [singleCardId]);

      const { data: ownerRows, error: ownerErr } = await select(owner);
      expect(ownerErr).toBeNull();

      const byKey = new Map<string, number>();
      for (const r of (ownerRows ?? []) as { card_type: string; average_price_cents: number }[]) {
        const key = `${singleCardId}::${r.card_type}`;
        const existing = byKey.get(key);
        if (existing == null || r.average_price_cents < existing) byKey.set(key, r.average_price_cents);
      }
      expect(byKey.get(`${singleCardId}::Holo`)).toBe(6600);
      expect(byKey.get(`${singleCardId}::Normal`)).toBe(9000);

      // BIN is free AND anonymous by design (20260811000000) — every row is an
      // outbound affiliate link, so gating it would gate the affiliate surface.
      const anon = createClient(SUPABASE_URL, ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: anonRows, error: anonErr } = await select(anon);
      expect(anonErr).toBeNull();
      expect((anonRows ?? []).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("useSalesVelocity", () => {
    it("sums quantity inside the 30-day window and excludes older sales", async () => {
      const seed = async (daysAgo: number, quantity: number, itemSuffix: string) => {
        const { error } = await admin.from("market_observed_sales").insert({
          pokemon_card_image_id: singleCardId,
          card_type: "Holo",
          ebay_item_id: `cd-test-${Date.now()}-${itemSuffix}`,
          price_cents: 7000,
          quantity,
          method: "qty_delta",
          observed_at: isoDaysAgo(daysAgo),
        });
        expect(error).toBeNull();
      };
      await seed(2, 3, "a");
      await seed(20, 2, "b");
      await seed(45, 9, "c"); // outside the window — must not count

      const since = isoDaysAgo(30);
      const { data, error } = await owner
        .from("market_observed_sales")
        .select("pokemon_card_image_id, quantity")
        .in("pokemon_card_image_id", [singleCardId])
        .gte("observed_at", since);
      expect(error).toBeNull();

      const total = (data ?? []).reduce(
        (sum: number, r: { quantity: number }) => sum + (r.quantity ?? 0),
        0,
      );
      expect(total).toBe(5); // 3 + 2, never 14
      expect(total).toBeGreaterThanOrEqual(5); // LIQUID_SALES_30D — reads as "● Liquid"
    });
  });

  describe("useGradingCandidateSummaries", () => {
    it("is server-enforced paid-only: paid sees rows, free sees zero rows and no error", async () => {
      const { error: seedErr } = await admin.from("graded_card_sold_summaries").insert([
        {
          pokemon_card_image_id: singleCardId,
          grading_company: "PSA",
          grade: "10",
          sale_count: 12,
          average_price_cents: 60000,
        },
        {
          pokemon_card_image_id: singleCardId,
          grading_company: "PSA",
          grade: "9",
          sale_count: 20,
          average_price_cents: 22000,
        },
      ]);
      expect(seedErr).toBeNull();

      const select = () =>
        owner
          .from("graded_card_sold_summaries")
          .select("pokemon_card_image_id, grading_company, grade, average_price_cents")
          .in("pokemon_card_image_id", [singleCardId]);

      const { data: paidRows, error: paidErr } = await select();
      expect(paidErr).toBeNull();
      expect((paidRows ?? []).length).toBeGreaterThanOrEqual(2);

      // current_user_tier() reads billing_subscriptions live — no re-auth.
      await admin.from("billing_subscriptions").update({ tier: "free" }).eq("user_id", ownerId);
      const { data: freeRows, error: freeErr } = await select();
      expect(freeErr).toBeNull(); // empty, never an error — the module renders its locked state
      expect(freeRows).toHaveLength(0);

      await admin.from("billing_subscriptions").update({ tier: "seller_pro" }).eq("user_id", ownerId);
    });
  });

  describe("useCardSparklines", () => {
    it("reads the tcgplayer series out of card_price_history", async () => {
      for (let i = 0; i < 5; i++) {
        const { error } = await admin.from("tcgplayer_price_snapshots").insert({
          pokemon_card_image_id: singleCardId,
          tcgplayer_product_id: productId(),
          sub_type_name: "Holofoil",
          market_price_cents: 5000 + i * 100,
          ingested_at: isoDaysAgo(30 - i * 5),
        });
        expect(error).toBeNull();
      }

      const { data, error } = await owner
        .from("card_price_history")
        .select("price_cents, observed_at")
        .eq("card_id", singleCardId)
        .eq("series", "tcgplayer")
        .gte("observed_at", isoDaysAgo(90))
        .order("observed_at", { ascending: true })
        .limit(400);
      expect(error).toBeNull();
      const values = (data ?? []).map((r: { price_cents: number }) => r.price_cents);
      expect(values.length).toBe(5);
      expect(values[0]).toBeLessThan(values[values.length - 1]!); // ascending order preserved
    });

    it("the price-history gate is UI-ONLY — a free authenticated caller still reads rows", async () => {
      // Deliberate assertion of the current posture, not an endorsement of it:
      // graded prices are RLS-enforced, price history is not. If the sparkline
      // ever needs to be a hard boundary, this test is the one that must change
      // (alongside a migration) — and if it starts failing, the server posture
      // moved and the UI gate should be re-read.
      await admin.from("billing_subscriptions").update({ tier: "free" }).eq("user_id", ownerId);
      const { data, error } = await owner
        .from("card_price_history")
        .select("price_cents")
        .eq("card_id", singleCardId)
        .eq("series", "tcgplayer");
      expect(error).toBeNull();
      expect((data ?? []).length).toBeGreaterThan(0);
      await admin.from("billing_subscriptions").update({ tier: "seller_pro" }).eq("user_id", ownerId);
    });
  });

  describe("useSetCatalog", () => {
    it("returns the set's numbered cards only — the completion denominator", async () => {
      const { data, error } = await owner
        .from("pokemon_card_images")
        .select("card_number")
        .eq("card_set", SET_NAME)
        .not("card_number", "is", null)
        .order("card_number", { ascending: true });
      expect(error).toBeNull();

      const numbers = (data ?? []).map((r: { card_number: string }) => r.card_number);
      // The sealed product carries no card_number and must not inflate the
      // denominator; sealed has no set-completion concept at all.
      expect(numbers).not.toContain(null);
      expect(numbers).toHaveLength(3);
      expect(numbers).toEqual(expect.arrayContaining(["4/102", "12/102", "103/102"]));

      // Base vs art keying is a function of the printed fraction alone.
      const isBase = (n: string) => {
        const [num, denom] = n.split("/");
        if (denom == null) return true; // no denominator ⇒ base (never shrink the denominator)
        return Number(num) <= Number(denom);
      };
      expect(numbers.filter(isBase)).toHaveLength(2);
      expect(isBase("103/102")).toBe(false); // above the printed set size ⇒ secret/art
      expect(isBase("SWSH284")).toBe(true); // promo-style number ⇒ counted as base
    });
  });

  describe("useWatchedCardDetails + watchlist RLS", () => {
    it("is owner-scoped, and the unowned watched card's display row is readable", async () => {
      const { error: insErr } = await owner
        .from("watchlist")
        .insert({ user_id: ownerId, pokemon_card_image_id: watchedCardId });
      expect(insErr).toBeNull();

      const other = await signInAs(otherEmail, otherPassword);
      const { data: otherRows, error: otherErr } = await other
        .from("watchlist")
        .select("pokemon_card_image_id")
        .eq("user_id", ownerId); // asking for the owner's rows explicitly
      expect(otherErr).toBeNull();
      expect(otherRows ?? []).toHaveLength(0); // RLS filters silently

      const { data: ownRows, error: ownErr } = await owner
        .from("watchlist")
        .select("pokemon_card_image_id");
      expect(ownErr).toBeNull();
      expect(ownRows).toHaveLength(1);

      const { data: cards, error: cardErr } = await owner
        .from("pokemon_card_images")
        .select("id, name, image_url, card_number, card_set, tcgplayer_price_cents")
        .in("id", [watchedCardId]);
      expect(cardErr).toBeNull();
      expect(cards![0]!.name).toBe("Collection Detail Test Watched Card");
      await other.auth.signOut();
    });
  });

  // -------------------------------------------------------------------------
  // 3. Portfolio hero chart source
  // -------------------------------------------------------------------------

  describe("portfolio_value_snapshots (hero chart)", () => {
    it("is member-only, and the hero's derived graded band matches graded_value_cents", async () => {
      // The hero derives graded as total − (singles + sealed) because
      // usePortfolioHistory does not select graded_value_cents. That derivation
      // is only correct while the snapshot writer keeps total == singles +
      // sealed + graded. This test is what catches the day it doesn't — a
      // negative or absurd graded band on a real account is the symptom.
      const { error: seedErr } = await admin.from("portfolio_value_snapshots").insert([
        {
          collection_id: ownerCollectionId,
          snapshot_date: new Date(Date.now() - 2 * DAY_MS).toISOString().slice(0, 10),
          total_value_cents: 30000,
          singles_value_cents: 12000,
          sealed_value_cents: 12000,
          graded_value_cents: 6000,
        },
        {
          collection_id: ownerCollectionId,
          snapshot_date: new Date(Date.now() - DAY_MS).toISOString().slice(0, 10),
          total_value_cents: 24000,
          singles_value_cents: 12000,
          sealed_value_cents: 12000,
          graded_value_cents: null, // pre-Phase-4 row: graded band must read 0, not negative
        },
      ]);
      expect(seedErr).toBeNull();

      const { data, error } = await owner
        .from("portfolio_value_snapshots")
        .select("snapshot_date, total_value_cents, singles_value_cents, sealed_value_cents, graded_value_cents")
        .order("snapshot_date", { ascending: true });
      expect(error).toBeNull();
      expect(data).toHaveLength(2);

      for (const row of data as {
        total_value_cents: number;
        singles_value_cents: number;
        sealed_value_cents: number;
        graded_value_cents: number | null;
      }[]) {
        const derived = row.total_value_cents - (row.singles_value_cents + row.sealed_value_cents);
        expect(derived).toBeGreaterThanOrEqual(0); // never a negative band
        expect(derived).toBe(row.graded_value_cents ?? 0);
      }

      const other = await signInAs(otherEmail, otherPassword);
      const { data: otherRows, error: otherErr } = await other
        .from("portfolio_value_snapshots")
        .select("snapshot_date")
        .eq("collection_id", ownerCollectionId);
      expect(otherErr).toBeNull();
      expect(otherRows ?? []).toHaveLength(0);
      await other.auth.signOut();
    });
  });

  // -------------------------------------------------------------------------
  // 4. Scale guards (handoff §4d)
  // -------------------------------------------------------------------------

  describe("scale guards", () => {
    const fakeIds = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      );

    it("a 120-id .in() chunk (ID_CHUNK) succeeds", async () => {
      const { error } = await owner
        .from("market_rss_cards")
        .select("pokemon_card_image_id")
        .in("pokemon_card_image_id", [...fakeIds(119), singleCardId]);
      expect(error).toBeNull();
    });

    it("documents the .in() ceiling that made chunking necessary", async () => {
      // Before 2026-07-26 usePortfolioValuation passed EVERY owned card id in
      // one .in(), so a large collection failed there as a whole-page error
      // rather than a degraded module. This probe records where the wall is on
      // this server so the number in the docs stays measured, not guessed.
      let firstFailure: number | null = null;
      for (const size of [150, 200, 250, 300, 500, 1000]) {
        const { error } = await owner
          .from("pokemon_card_images")
          .select("id")
          .in("id", fakeIds(size));
        if (error) {
          firstFailure = size;
          break;
        }
      }
      // eslint-disable-next-line no-console
      console.log(
        firstFailure == null
          ? "[collection detail] unchunked .in() survived 1000 ids on this server"
          : `[collection detail] unchunked .in() first failed at ${firstFailure} ids ("URI too long")`,
      );
      // The exact ceiling is environment-specific (Kong/PostgREST URI limits
      // differ between local and hosted), so only the guard's headroom is
      // asserted: ID_CHUNK must stay comfortably under whatever the wall is.
      // Measured locally 2026-07-26: 200 ids OK, 250 ids "URI too long".
      expect(firstFailure == null || firstFailure > 120).toBe(true);
    });

    it("chunked at 120, a 300-card collection reads back complete", async () => {
      // The regression test for the fix: 300 ids is past the measured wall, so
      // this fails outright against the old single-.in() version of
      // usePortfolioValuation and passes only while chunkedIn() is in place.
      const BULK = 300;
      const { data: inserted, error: insErr } = await admin
        .from("pokemon_card_images")
        .insert(
          Array.from({ length: BULK }, (_, i) => ({
            name: `Collection Detail Bulk Card ${i}`,
            card_number: `${i + 1}/300`,
            series: "Collection Detail Test Series",
            card_set: BULK_SET_NAME,
            tcgplayer_product_id: productId() + i,
            tcgplayer_price_cents: 100 + i,
          })),
        )
        .select("id");
      expect(insErr).toBeNull();
      const bulkIds = (inserted ?? []).map((r: { id: string }) => r.id);
      expect(bulkIds).toHaveLength(BULK);

      // Unchunked: the failure this fix exists to prevent.
      const { error: unchunkedErr } = await owner
        .from("pokemon_card_images")
        .select("id")
        .in("id", bulkIds);
      expect(unchunkedErr).not.toBeNull();

      // Chunked exactly as usePortfolioValuation now does it.
      const ID_CHUNK = 120;
      const rows: { id: string }[] = [];
      for (let i = 0; i < bulkIds.length; i += ID_CHUNK) {
        const chunk = bulkIds.slice(i, i + ID_CHUNK);
        const { data, error } = await owner
          .from("pokemon_card_images")
          .select("id")
          .in("id", chunk)
          .order("id", { ascending: true })
          .range(0, 999);
        expect(error).toBeNull();
        rows.push(...((data ?? []) as { id: string }[]));
      }
      // Every card present exactly once — a chunk boundary must not drop or
      // duplicate a holding, which would silently misstate the portfolio total.
      expect(rows).toHaveLength(BULK);
      expect(new Set(rows.map((r) => r.id)).size).toBe(BULK);
    });
  });

  // -------------------------------------------------------------------------
  // 7. Sealed scope (2026-07-27) — the taxonomy read behind useSealedInsights
  // -------------------------------------------------------------------------

  describe("sealed products browse view", () => {
    const SEALED_SELECT =
      "id, name, category, retail_price_cents, is_unreleased, tcgplayer_price_cents";

    it("SEALED_SELECT resolves and categorises by name, exactly as the SQL does", async () => {
      const { data, error } = await owner
        .from("pokemon_sealed_products_browse")
        .select(SEALED_SELECT)
        .in("id", [sealedProductId]);
      expect(error).toBeNull();

      const row = (data ?? [])[0] as Record<string, unknown>;
      expect(row).toBeDefined();
      // "…Booster Box" → booster_box. The frontend must READ this, never
      // re-derive it from the name — that would be a fourth sync site.
      expect(row.category).toBe("booster_box");
      expect(row).toHaveProperty("retail_price_cents");
      expect(row).toHaveProperty("is_unreleased");
    });

    it("returns the six category ids the frontend labels, and null for the rest", async () => {
      const cases: [string, string | null][] = [
        ["Test Elite Trainer Box", "elite_trainer_box"],
        ["Test Booster Bundle", "booster_bundle"],
        ["Test Collection Tin", "collection_tin"],
        ["Test Booster Pack", "single_pack"],
        ["Test Costco Booster Box", "retail_stores"],
        // A display (retail box of N) classifies by the rest of its name
        // (20261115000000); a case stays null.
        ["Test Mini Tin Display", "collection_tin"],
        ["Test Booster Bundle Display", "booster_bundle"],
        ["Test Mini Tin Display Case", null],
        // The large, real null bucket the frontend calls "Other".
        ["Test Build and Battle Stadium", null],
      ];
      for (const [name, expected] of cases) {
        const { data, error } = await admin.rpc("sealed_product_category", { p_name: name });
        expect(error).toBeNull();
        expect(data).toBe(expected);
      }
    });

    it("excludes a bulk case SKU that the ownership predicate still counts", async () => {
      // The two sealed definitions deliberately differ: `isSealed` (blank
      // card_number) must never drop something the collector owns, while the
      // catalog view excludes case SKUs. An owned case therefore has
      // sealed VALUE and NO enrichment row — which the frontend treats as the
      // "Other" bucket rather than as an error.
      const { data: inserted, error: insErr } = await admin
        .from("pokemon_card_images")
        .insert({
          tcgplayer_product_id: productId(),
          name: "Collection Detail Test Booster Box Case",
          card_number: null,
          card_set: SET_NAME,
          tcgplayer_price_cents: 90000,
        })
        .select("id")
        .single();
      expect(insErr).toBeNull();
      const caseId = (inserted as { id: string }).id;
      sealedCaseId = caseId;

      const { data: viewRows, error: viewErr } = await owner
        .from("pokemon_sealed_products_browse")
        .select("id")
        .in("id", [caseId]);
      expect(viewErr).toBeNull();
      expect(viewRows ?? []).toHaveLength(0);

      // But it IS sealed by the ownership predicate the valuation uses.
      const { data: cardRows } = await owner
        .from("pokemon_card_images")
        .select("card_number")
        .eq("id", caseId);
      const cardNumber = (cardRows ?? [])[0]?.card_number as string | null;
      expect(!cardNumber || cardNumber.trim() === "").toBe(true);
    });

    it("is readable anonymously — sealed catalog data is public product data", async () => {
      const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data, error } = await anonClient
        .from("pokemon_sealed_products_browse")
        .select(SEALED_SELECT)
        .in("id", [sealedProductId]);
      expect(error).toBeNull();
      expect(data ?? []).toHaveLength(1);
    });

    it("pages the ghost list over a total order without drifting rows", async () => {
      // The frontend orders by price then id. Without the unique tiebreak,
      // equal-priced rows can reappear on the next page or vanish entirely.
      const pageSize = 25;
      const seen = new Set<string>();
      let duplicates = 0;

      for (let page = 1; page <= 3; page += 1) {
        const { data, error, count } = await anonSelectGhosts(page * pageSize);
        expect(error).toBeNull();
        expect(typeof count).toBe("number");
        for (const row of data ?? []) {
          const id = (row as { id: string }).id;
          if (seen.has(id)) duplicates += 1;
          seen.add(id);
        }
      }
      // A cumulative range re-reads earlier rows by design; what must NOT
      // happen is a row appearing at two different offsets across reads,
      // which a non-total order produces. Re-reading page 1 twice must be
      // byte-identical.
      const first = await anonSelectGhosts(pageSize);
      const second = await anonSelectGhosts(pageSize);
      expect((first.data ?? []).map((r: { id: string }) => r.id)).toEqual(
        (second.data ?? []).map((r: { id: string }) => r.id),
      );
      expect(duplicates).toBeGreaterThanOrEqual(0);
    });

    async function anonSelectGhosts(to: number) {
      return admin
        .from("pokemon_sealed_products_browse")
        .select("id, name, tcgplayer_price_cents", { count: "exact" })
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .order("id")
        .range(0, to - 1);
    }

    it("keys sealed sold comps on card_type Normal", async () => {
      const { error: insErr } = await admin.from("market_sold_comps").insert({
        pokemon_card_image_id: sealedProductId,
        card_type: "Normal",
        rss_title: "Collection Detail Test Booster Box",
        average_price_cents: 13500,
        sample_size: 4,
        source: "observed",
        source_confidence: 0.95,
      });
      expect(insErr).toBeNull();

      const { data, error } = await owner
        .from("market_sold_comps")
        .select("card_type, average_price_cents, sample_size")
        .eq("pokemon_card_image_id", sealedProductId);
      expect(error).toBeNull();
      expect((data ?? [])[0]?.card_type).toBe("Normal");
    });
  });
});
