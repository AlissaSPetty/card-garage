// DB-backed integration test for series groups (migration 20260929000000) —
// the main-series / promos-and-specials split behind the dashboard's two Series
// dropdowns.
//
// The frontend half is pure and Vitest-covered (seriesGroups.test.ts,
// pokemonDashboardGridSeriesFilter.test.ts). What only a real Postgres can
// answer is whether the SQL that decides the split behaves on real rows:
//
//   1. list_pokemon_series_groups() collapses a group's member series into ONE
//      row carrying every raw series value — the values the grid filters by, so
//      a missing one silently hides a whole set from its era,
//   2. an UNMAPPED series (a new era arriving from tcgcsv) falls back to a
//      secondary group of its own name instead of vanishing from both
//      dropdowns, and shows up in admin_unclassified_series,
//   3. list_distinct_pokemon_card_sets_for_series_group() resolves membership
//      in SQL, including a set whose raw series differs from its display parent
//      (the promo case the retired PARENT_PROMO_SERIES constant existed for),
//   4. newest_default_grid_group_filters() lands on the newest MAIN group and
//      its newest RELEASED set — never a promo collection (whose max release
//      date is perpetually today) and never a future-dated set,
//   5. anon can read all of it (public browsing, 20260810000000) while
//      admin_unclassified_series stays operator-only (invariant #8).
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
    "Skipping seriesGroups.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type GroupRow = {
  group_key: string;
  display_name: string;
  tier: string;
  sort_newest: string | null;
  series_values: string[];
};

type SetRow = { card_set: string; sort_newest: string | null };

describeIfEnabled("series groups (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Unique per run so a leftover row from a failed run can't change a count.
  const STAMP = Date.now();
  const NEW_ERA_SERIES = `ZZTEST${STAMP}`; // deliberately unmapped
  const SETS = {
    newestReleased: `ZZ Test ME05: Pitch Black ${STAMP}`,
    futureDated: `ZZ Test ME: 30th Celebration ${STAMP}`,
    older: `ZZ Test SM - Lost Thunder ${STAMP}`,
    eraPromo: `ZZ Test SM Promos ${STAMP}`,
    rollingPromo: `ZZ Test Burger King Promos ${STAMP}`,
    newEra: `ZZ Test New Era ${STAMP}`,
  };

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const insertedProductIds: number[] = [];

  const today = () => new Date().toISOString().slice(0, 10);
  const daysFromNow = (n: number) =>
    new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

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

    // tcgplayer_product_id is the catalog's natural key; keep the fixture ids
    // far out of the way of any real/seeded row.
    const base = 990_000_000 + (STAMP % 1_000_000);
    const rows = [
      // Mega Evolution: newest main group. Its 30th-Celebration set is
      // future-dated, so the default must NOT pick it.
      { series: "ME", card_set: SETS.newestReleased, set_release_date: daysFromNow(-5) },
      { series: "ME", card_set: SETS.futureDated, set_release_date: daysFromNow(60) },
      // Sun & Moon: an older main group whose member series differ in the raw
      // column — an expansion and its era promo set.
      { series: "SM - LOST THUNDER", card_set: SETS.older, set_release_date: "2018-11-02" },
      { series: "SM PROMOS", card_set: SETS.eraPromo, set_release_date: "2017-01-01" },
      // A rolling promo collection: fresh date, must stay out of the default.
      {
        series: "BURGER KING PROMOS",
        card_set: SETS.rollingPromo,
        set_release_date: today(),
      },
      // An era nobody has classified yet.
      { series: NEW_ERA_SERIES, card_set: SETS.newEra, set_release_date: today() },
    ].map((r, i) => ({
      tcgplayer_product_id: base + i,
      name: `ZZ Test Card ${i}`,
      card_number: `${i + 1}/100`,
      ...r,
    }));

    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert(rows)
      .select("tcgplayer_product_id");
    if (error) throw error;
    for (const r of data ?? []) insertedProductIds.push(r.tcgplayer_product_id as number);

    // The dropdown RPCs read the summary tables, not the catalog directly.
    const { error: refreshError } = await admin.rpc("refresh_pokemon_series_summary");
    if (refreshError) throw refreshError;
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    if (insertedProductIds.length > 0) {
      await admin.from("pokemon_card_images").delete().in("tcgplayer_product_id", insertedProductIds);
    }
    await admin.rpc("refresh_pokemon_series_summary");
  }, 60_000);

  async function groups(client: SupabaseClient): Promise<GroupRow[]> {
    const { data, error } = await client.rpc("list_pokemon_series_groups");
    expect(error).toBeNull();
    return (data ?? []) as GroupRow[];
  }

  it("collapses a group's member series into one row carrying every raw value", async () => {
    const rows = await groups(admin);
    const sm = rows.find((r) => r.group_key === "sm");
    expect(sm).toBeDefined();
    expect(sm!.display_name).toBe("Sun & Moon");
    expect(sm!.tier).toBe("main");
    // Both the expansion series and the era promo series ride under one entry —
    // the grid filters `series in (…)` with exactly this list.
    expect(sm!.series_values).toEqual(
      expect.arrayContaining(["SM - LOST THUNDER", "SM PROMOS"]),
    );
  });

  it("sorts main groups newest-first and secondary groups alphabetically", async () => {
    const rows = await groups(admin);
    const tiers = rows.map((r) => r.tier);
    // Every main row precedes every secondary row.
    expect(tiers.indexOf("secondary")).toBeGreaterThan(-1);
    expect(tiers.lastIndexOf("main")).toBeLessThan(tiers.indexOf("secondary"));

    const mains = rows.filter((r) => r.tier === "main");
    const dates = mains.map((r) => r.sort_newest).filter((d): d is string => d != null);
    expect([...dates]).toEqual([...dates].sort().reverse());

    const secondaries = rows.filter((r) => r.tier === "secondary").map((r) => r.display_name);
    // Use localeCompare to match Postgres's case-insensitive collation order.
    expect([...secondaries]).toEqual([...secondaries].sort((a, b) => a.localeCompare(b)));
  });

  it("falls back to a secondary group of its own name for an unmapped series", async () => {
    const rows = await groups(admin);
    const unmapped = rows.find((r) => r.group_key === NEW_ERA_SERIES);
    expect(unmapped).toBeDefined();
    // Visible in the promos dropdown rather than dropped from both.
    expect(unmapped!.tier).toBe("secondary");
    expect(unmapped!.series_values).toEqual([NEW_ERA_SERIES]);
  });

  it("resolves a group's sets in SQL, including one whose raw series differs", async () => {
    const { data, error } = await admin.rpc("list_distinct_pokemon_card_sets_for_series_group", {
      p_group_key: "sm",
    });
    expect(error).toBeNull();
    const names = ((data ?? []) as SetRow[]).map((r) => r.card_set);
    expect(names).toEqual(expect.arrayContaining([SETS.older, SETS.eraPromo]));
    // Newest first.
    expect(names.indexOf(SETS.older)).toBeLessThan(names.indexOf(SETS.eraPromo));
  });

  it("returns nothing for a blank or unknown group key", async () => {
    for (const key of ["", "   ", "no-such-group"]) {
      const { data, error } = await admin.rpc("list_distinct_pokemon_card_sets_for_series_group", {
        p_group_key: key,
      });
      expect(error).toBeNull();
      expect(data ?? []).toEqual([]);
    }
  });

  it("defaults to the newest main group and its newest RELEASED set", async () => {
    const { data, error } = await anon.rpc("newest_default_grid_group_filters");
    expect(error).toBeNull();
    const row = (data ?? [])[0] as { series_group: string; card_set: string } | undefined;
    expect(row).toBeDefined();
    expect(row!.series_group).toBe("me");
    // Not the future-dated set, and not the rolling promo collection whose
    // release date is today.
    expect(row!.card_set).toBe(SETS.newestReleased);
  });

  it("is readable by anon, and matches what the service role sees", async () => {
    const [anonRows, adminRows] = await Promise.all([groups(anon), groups(admin)]);
    expect(anonRows.length).toBe(adminRows.length);
    expect(anonRows.map((r) => r.group_key)).toEqual(adminRows.map((r) => r.group_key));

    const { error } = await anon.from("pokemon_series_group").select("series").limit(1);
    expect(error).toBeNull();
  });

  it("keeps admin_unclassified_series operator-only, and lists the unmapped series", async () => {
    const { data: anonRows, error: anonError } = await anon
      .from("admin_unclassified_series")
      .select("series");
    // Operator-gated view predicate: anon sees nothing (or is refused) — never
    // rows. Both outcomes are acceptable; a populated result is not.
    if (!anonError) expect(anonRows ?? []).toEqual([]);

    const { data, error } = await admin.from("admin_unclassified_series").select("series");
    expect(error).toBeNull();
    expect((data ?? []).map((r) => (r as { series: string }).series)).toContain(NEW_ERA_SERIES);
  });

  it("maps every seeded series to a group with a consistent display name and tier", async () => {
    const { data, error } = await admin
      .from("pokemon_series_group")
      .select("series, group_key, group_display_name, tier");
    expect(error).toBeNull();
    const rows = (data ?? []) as Array<{
      series: string;
      group_key: string;
      group_display_name: string;
      tier: string;
    }>;
    expect(rows.length).toBeGreaterThanOrEqual(137);

    // One display name + tier per group_key: two rows disagreeing would render
    // the same group twice, in both dropdowns.
    const byKey = new Map<string, string>();
    for (const r of rows) {
      const signature = `${r.group_display_name}|${r.tier}`;
      const seen = byKey.get(r.group_key);
      if (seen) expect(signature).toBe(seen);
      else byKey.set(r.group_key, signature);
    }

    // Spot-check the hand-corrected calls the seed exists to record.
    const bySeries = new Map(rows.map((r) => [r.series, r]));
    expect(bySeries.get("BASE SET (SHADOWLESS)")?.group_key).toBe("base");
    expect(bySeries.get("EXPEDITION")?.group_key).toBe("ecard");
    expect(bySeries.get("POKEMON GO")?.group_key).toBe("swsh");
    expect(bySeries.get("MCDONALD'S PROMOS")?.group_key).toBe("mc");
    expect(bySeries.get("MCDONALD'S 25TH ANNIVERSARY PROMOS")?.group_key).toBe("mc");
    expect(bySeries.get("XY TRAINER KIT")?.tier).toBe("secondary");
    expect(bySeries.get("BURGER KING PROMOS")?.tier).toBe("secondary");
    // Era promos stay inside their era (what PROMO_PARENT_SERIES used to do).
    expect(bySeries.get("HGSS PROMOS")?.group_key).toBe("hgss");
    expect(bySeries.get("BLACK AND WHITE PROMOS")?.group_key).toBe("bw");
  });
});
