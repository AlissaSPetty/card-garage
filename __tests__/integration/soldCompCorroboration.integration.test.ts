// DB-backed integration test for 20261086000000_sold_comp_corroboration.sql and
// 20261087000000_drop_ppt_cheap_inflated.sql (sold-source-corroboration Part 1).
//
// What this protects
// ------------------
//   1. SQL/TS parity: public.sold_comp_corroboration() returns the expected
//      class for EVERY case in __tests__/fixtures/soldCompCorroborationCases.json
//      — the same table the TS copy (soldCompSource.ts) is pinned to by
//      __tests__/listingPipeline/soldCompCorroboration.test.ts. Dated cases
//      (`set_release_date` + `as_of`, price-discovery PR 6) run through
//      public.sold_comp_corroboration_dated(..., p_release, p_as_of)
//      (20261104000000); undated cases keep calling the 3-arg rule, and the
//      wrapper with a NULL release must agree with it.
//   2. The alert gate: an uncorroborated real-sold comp never fires a
//      sold_above / sold_below alert — EXCEPT an observed comp (operator
//      decision 2026-12-01: observed is exempt); corroborated, near and
//      cant_tell still fire.
//   3. admin_sold_comp_outliers: the appended `corroboration` column, and an
//      unchanged row set (only ratio outliers, own-finish judgement).
//   4. ppt_cheap_inflated() is gone.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npm run test:integration -- soldCompCorroboration
// SUPABASE_URL defaults to http://127.0.0.1:54321.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping soldCompCorroboration.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type FixtureCase = {
  name: string;
  comp_cents: number | null;
  card_type: string;
  prices_by_finish: Record<string, unknown> | null;
  set_release_date?: string | null;
  as_of?: string;
  expected: string;
};

const FIXTURE: FixtureCase[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/soldCompCorroborationCases.json"), "utf8"),
).cases;

type AlertCase = {
  label: string;
  byFinish: Record<string, unknown> | null;
  finish: "Normal" | "Holo";
  source: string;
  compCents: number;
  alertKind: "sold_above" | "sold_below";
  threshold: number;
  corroboration: string;
  expectFires: boolean;
};

const N = (market: number, extra: Record<string, unknown> = {}) => ({
  Normal: { market_cents: market, ...extra },
});

const ALERT_CASES: AlertCase[] = [
  {
    label: "uncorroborated PriceCharting comp (2.5x) does NOT fire sold_above",
    byFinish: N(1000), finish: "Normal", source: "pricecharting", compCents: 2500,
    alertKind: "sold_above", threshold: 2000, corroboration: "uncorroborated", expectFires: false,
  },
  {
    label: "uncorroborated PriceCharting comp (0.3x) does NOT fire sold_below",
    byFinish: N(10000), finish: "Normal", source: "pricecharting", compCents: 3000,
    alertKind: "sold_below", threshold: 5000, corroboration: "uncorroborated", expectFires: false,
  },
  {
    label: "uncorroborated observed comp (2.5x) STILL fires sold_above (observed exempt, 2026-12-01)",
    byFinish: N(1000), finish: "Normal", source: "observed", compCents: 2500,
    alertKind: "sold_above", threshold: 2000, corroboration: "uncorroborated", expectFires: true,
  },
  {
    label: "uncorroborated observed comp (0.3x) STILL fires sold_below (observed exempt)",
    byFinish: N(10000), finish: "Normal", source: "observed", compCents: 3000,
    alertKind: "sold_below", threshold: 5000, corroboration: "uncorroborated", expectFires: true,
  },
  {
    label: "uncorroborated PriceCharting comp on the SAME figures as the observed case does NOT fire",
    byFinish: N(1000), finish: "Normal", source: "pricecharting", compCents: 2501,
    alertKind: "sold_above", threshold: 2000, corroboration: "uncorroborated", expectFires: false,
  },
  {
    label: "corroborated comp fires",
    byFinish: N(1000), finish: "Normal", source: "pricecharting", compCents: 1200,
    alertKind: "sold_above", threshold: 1000, corroboration: "corroborated", expectFires: true,
  },
  {
    label: "near comp (1.8x) still fires",
    byFinish: N(1000), finish: "Normal", source: "pricecharting", compCents: 1800,
    alertKind: "sold_above", threshold: 1500, corroboration: "near", expectFires: true,
  },
  {
    label: "cant_tell (own finish unpriced, no cross-finish fallback) still fires",
    byFinish: N(1000), finish: "Holo", source: "pricecharting", compCents: 9000,
    alertKind: "sold_above", threshold: 5000, corroboration: "cant_tell", expectFires: true,
  },
  {
    label: "cant_tell (market above high) still fires",
    byFinish: N(1000, { high_cents: 900 }), finish: "Normal", source: "observed", compCents: 9000,
    alertKind: "sold_above", threshold: 5000, corroboration: "cant_tell", expectFires: true,
  },
  {
    label: "cant_tell (no by-finish JSON) still fires",
    byFinish: null, finish: "Normal", source: "pricecharting", compCents: 9000,
    alertKind: "sold_above", threshold: 5000, corroboration: "cant_tell", expectFires: true,
  },
  {
    label: "$600 card at 0.45x (condition gap) is corroborated and fires sold_below",
    byFinish: N(60000), finish: "Normal", source: "pricecharting", compCents: 27000,
    alertKind: "sold_below", threshold: 30000, corroboration: "corroborated", expectFires: true,
  },
];

describeIfEnabled("sold-comp TCG corroboration (20261086000000, integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const STAMP = Date.now();

  let admin: SupabaseClient;
  let testUserId: string | null = null;
  const cardIds: string[] = [];
  const alertIdByLabel = new Map<string, string>();

  // Outlier-view cards: the view's baseline is the card's own-finish market
  // when present, else its closest finish, else the card-level price.
  const outlierIds = {
    farHigh: randomUUID(), // Normal $10 market, comp $100 (10x) — outlier, uncorroborated
    inBand: randomUUID(), // Normal $10 market, comp $25 (2.5x) — NOT an outlier (inside 0.25..4)
    ownFinishUnpriced: randomUUID(), // Holo comp, only Normal priced — outlier vs Normal, cant_tell
    lowValue: randomUUID(), // Normal 50c market — excluded from the view by the low-value line
    observedFar: randomUUID(), // observed Normal 10x — listed; the class still reads uncorroborated
  };

  const must = <T,>(res: { data: T; error: unknown }): T => {
    if (res.error) throw res.error;
    return res.data;
  };

  const insertCard = async (
    id: string,
    i: number,
    byFinish: Record<string, unknown> | null,
    legacyCents: number | null,
  ) => {
    must(
      await admin.from("pokemon_card_images").insert({
        id,
        name: `SSC Corroboration Card ${i}`,
        card_number: `${i}/999`,
        series: "SSC Test Series",
        card_set: `SSC Test Set ${STAMP}`,
        rarity: "Rare",
        tcgplayer_product_id: 993_000_000 + (STAMP % 100_000) * 10 + i,
        tcgplayer_price_cents: legacyCents,
        tcgplayer_prices_by_finish: byFinish,
      }),
    );
    cardIds.push(id);
  };

  const insertComp = async (cardId: string, finish: string, source: string, cents: number) => {
    const sample = source === "pricecharting" ? null : 40;
    const row = must(
      await admin
        .from("market_sold_comps")
        .insert({
          pokemon_card_image_id: cardId,
          card_type: finish,
          rss_title: `SSC ${source}`,
          average_price_cents: cents,
          sample_size: sample,
          source,
        })
        .select("id")
        .single(),
    ) as { id: string };
    must(
      await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: cardId,
        card_type: finish,
        market_sold_comp_id: row.id,
        average_price_cents: cents,
        sample_size: sample,
        source,
      }),
    );
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email: `ssc-corr-${STAMP}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;
    // Alert creation is paid-only (20260807000000: free cap 0).
    must(await admin.from("billing_subscriptions").update({ tier: "seller_pro" }).eq("user_id", testUserId));

    for (const [i, c] of ALERT_CASES.entries()) {
      const id = randomUUID();
      await insertCard(id, i, c.byFinish, 1000);
      const alert = must(
        await admin
          .from("alert_subscriptions")
          .insert({
            user_id: testUserId,
            pokemon_card_image_id: id,
            card_type: c.finish,
            alert_kind: c.alertKind,
            threshold_cents: c.threshold,
          })
          .select("id")
          .single(),
      ) as { id: string };
      alertIdByLabel.set(c.label, alert.id);
      await insertComp(id, c.finish, c.source, c.compCents);
    }

    await insertCard(outlierIds.farHigh, 100, N(1000), 1000);
    await insertComp(outlierIds.farHigh, "Normal", "pricecharting", 10000);
    await insertCard(outlierIds.inBand, 101, N(1000), 1000);
    await insertComp(outlierIds.inBand, "Normal", "pricecharting", 2500);
    await insertCard(outlierIds.ownFinishUnpriced, 102, N(1000), 1000);
    await insertComp(outlierIds.ownFinishUnpriced, "Holo", "pricecharting", 9000);
    await insertCard(outlierIds.lowValue, 103, N(50), 50);
    await insertComp(outlierIds.lowValue, "Normal", "pricecharting", 5000);
    await insertCard(outlierIds.observedFar, 104, N(1000), 1000);
    await insertComp(outlierIds.observedFar, "Normal", "observed", 10000);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    if (testUserId) await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    if (cardIds.length > 0) {
      await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
    if (testUserId) await admin.auth.admin.deleteUser(testUserId);
  }, 60_000);

  describe("SQL rule matches the shared case table", () => {
    it.each(FIXTURE.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
      const { data, error } =
        c.as_of !== undefined
          ? await admin.rpc("sold_comp_corroboration_dated", {
              p_comp_cents: c.comp_cents,
              p_prices_by_finish: c.prices_by_finish,
              p_card_type: c.card_type,
              p_release: c.set_release_date ?? null,
              p_as_of: c.as_of,
            })
          : await admin.rpc("sold_comp_corroboration", {
              p_comp_cents: c.comp_cents,
              p_prices_by_finish: c.prices_by_finish,
              p_card_type: c.card_type,
            });
      expect(error).toBeNull();
      expect(data).toBe(c.expected);
    });

    it("the dated wrapper with a NULL release agrees with the 3-arg rule on every undated case", async () => {
      const undated = FIXTURE.filter((c) => c.as_of === undefined);
      expect(undated.length).toBeGreaterThan(80);
      for (const c of undated) {
        const { data, error } = await admin.rpc("sold_comp_corroboration_dated", {
          p_comp_cents: c.comp_cents,
          p_prices_by_finish: c.prices_by_finish,
          p_card_type: c.card_type,
          p_release: null,
          p_as_of: "2026-12-10",
        });
        expect(error).toBeNull();
        expect([c.name, data]).toEqual([c.name, c.expected]);
      }
    });
  });

  describe("due_sold_threshold_alerts excludes uncorroborated comps only", () => {
    it.each(ALERT_CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
      // The seeded comp really is the class the case claims.
      const cls = await admin.rpc("sold_comp_corroboration", {
        p_comp_cents: c.compCents,
        p_prices_by_finish: c.byFinish,
        p_card_type: c.finish,
      });
      expect(cls.error).toBeNull();
      expect(cls.data).toBe(c.corroboration);

      const { data, error } = await admin.rpc("due_sold_threshold_alerts");
      expect(error).toBeNull();
      const alertId = alertIdByLabel.get(c.label);
      const fired = (data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId);
      expect(fired).toBe(c.expectFires);
    });
  });

  describe("admin_sold_comp_outliers.corroboration", () => {
    it("appends the column without changing which rows are listed", async () => {
      const ids = Object.values(outlierIds);
      const rows = must(
        await admin
          .from("admin_sold_comp_outliers")
          .select("pokemon_card_image_id, card_type, price_ratio, side, pc_mapping_live, corroboration")
          .in("pokemon_card_image_id", ids),
      ) as { pokemon_card_image_id: string; card_type: string; corroboration: string; side: string }[];
      const byId = new Map(rows.map((r) => [r.pokemon_card_image_id, r]));
      // Row set: the two ratio outliers only.
      expect([...byId.keys()].sort()).toEqual(
        [outlierIds.farHigh, outlierIds.ownFinishUnpriced, outlierIds.observedFar].sort(),
      );
      // The observed exemption is about consequences, not the class.
      expect(byId.get(outlierIds.observedFar)!.corroboration).toBe("uncorroborated");
      expect(byId.get(outlierIds.farHigh)!.corroboration).toBe("uncorroborated");
      expect(byId.get(outlierIds.farHigh)!.side).toBe("high");
      // The view's closest-finish baseline flags it; the own-finish rule cannot judge it.
      expect(byId.get(outlierIds.ownFinishUnpriced)!.corroboration).toBe("cant_tell");
    });
  });

  describe("retired PPT rule", () => {
    it("ppt_cheap_inflated() no longer exists", async () => {
      const { error } = await admin.rpc("ppt_cheap_inflated", {
        p_source: "pokemonpricetracker",
        p_comp_cents: 2500,
        p_baseline_cents: 1000,
      });
      expect(error).not.toBeNull();
    });
  });
});
