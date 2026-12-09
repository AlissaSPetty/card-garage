// DB-backed tests for sold-listing-identity (20261110000000_sold_listing_identity.sql
// + the Browse sold-estimate identity filter in market_sold_comps_ingest_card.ts).
//
// Part 1 (psql as postgres, every scenario BEGIN … ROLLBACK — nothing persists):
//   - market_observed_qty_poll_targets(): first look skips a listing whose
//     LATEST active observation is flagged (an older flagged row does not
//     matter); Tier R skips a listing whose LATEST qty reading is flagged; the
//     60% revisit share is unchanged;
//   - market_observed_sold_summary and market_observed_sold_summary_since()
//     both exclude flagged sales and agree row-for-row;
//   - run_data_health_digest(): observed_sales_ge20_24h excludes flagged sales,
//     observed_sales_flagged_24h/_30d count them, moat counters (qty_delta_30d)
//     still count everything; guard_rejections_24h ignores identity refusals,
//     guard_rejections_24h_identity counts them;
//   - admin_sold_guard_rejection_summary / _breakdown / _daily: an identity row
//     does not move any existing (ratio) stat; the appended identity columns do.
// Part 2 (supabase-js against the local API, eBay stubbed, rows deleted after):
//   - processSoldFinish() with Browse returning 10 listings, 8 of them played:
//     browse_identity_insufficient → last-known-good comp kept, last_checked_at
//     bumped, last_verified_empty_at untouched, empty streak unchanged (no
//     dormant parking), guard rejection logged with reason + histogram, every
//     active observation written with its listing_mismatch_reason.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npx jest -c jest.integration.config.js soldListingIdentity
// Container defaults to supabase_db_tcgcard-research-price-app (override with
// SUPABASE_DB_CONTAINER); API defaults to http://127.0.0.1:54321 (SUPABASE_URL).

jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called — the test passes its own client");
  },
}));
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

import { execFileSync } from "node:child_process";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { processSoldFinish } from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping soldListingIdentity.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";

function psqlRaw(sql: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
}

/** Lines "TAG:value" → { TAG: value }. */
function psqlTags(sql: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of psqlRaw(sql).split("\n")) {
    const m = /^([A-Z0-9_]+):(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const cid = (n: number) => `00000000-0000-4000-8110-${String(n).padStart(12, "0")}`;

function cardsSql(): string {
  // Card 1: >= $20 modern; card 2: >= $20 modern (a second card for breadth).
  const row = (n: number) =>
    `('${cid(n)}', 'SLI card ${n}', '${n}/100', 'SLI Test Set', 'SLI Series', ${9_110_000 + n}, 5000,
      '{"Normal": {"market_cents": 5000}}'::jsonb, date '2021-01-01')`;
  return `insert into public.pokemon_card_images
            (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents,
             tcgplayer_prices_by_finish, set_release_date)
          values ${[1, 2, 3, 4].map(row).join(",\n")};`;
}

// ---------------------------------------------------------------------------
// Part 1a — target selection
// ---------------------------------------------------------------------------

describeIfEnabled("20261110000000 qty-poll target exclusions (integration)", () => {
  const qty = (item: string, n: number, hoursAgo: number, reason: string | null) =>
    `insert into public.market_listing_qty_observations
       (ebay_item_id, pokemon_card_image_id, card_type, price_cents, sold_quantity, available_quantity, observed_at, listing_mismatch_reason)
     values ('${item}', '${cid(n)}', 'Normal', 1000, 0, 1, now() - interval '${hoursAgo} hours', ${reason ? `'${reason}'` : "null"});`;
  const obs = (item: string, n: number, hoursAgo: number, reason: string | null) =>
    `insert into public.market_rss_active_observations
       (pokemon_card_image_id, card_type, ebay_item_id, price_cents, observed_at, listing_mismatch_reason)
     values ('${cid(n)}', 'Normal', '${item}', 1000, now() - interval '${hoursAgo} hours', ${reason ? `'${reason}'` : "null"});`;

  function targets(seed: string[], limit = 20): string[] {
    const out = psqlRaw([
      "begin;",
      "delete from public.market_listing_qty_observations;",
      "delete from public.market_rss_active_observations;",
      "delete from public.market_listing_qty_ended;",
      "delete from public.dashboard_hot_movers;",
      cardsSql(),
      ...seed,
      `select 'ROW:' || t.ebay_item_id from public.market_observed_qty_poll_targets(${limit}) t;`,
      "rollback;",
    ].join("\n"));
    return out.split("\n").filter((l) => l.startsWith("ROW:")).map((l) => l.slice(4));
  }

  it("first look: judged by the LATEST active observation (filter after distinct on)", () => {
    const rows = targets([
      obs("F-PASS", 1, 10, null),
      obs("F-FLAG", 1, 10, "lot"),
      // Older flagged row, newest passes → eligible.
      obs("F-NOWPASS", 2, 30, "played"),
      obs("F-NOWPASS", 2, 5, null),
      // Older passing row, newest flagged → excluded.
      obs("F-NOWFLAG", 3, 30, null),
      obs("F-NOWFLAG", 3, 5, "variant_missing"),
    ]);
    expect(rows).toEqual(expect.arrayContaining(["F-PASS", "F-NOWPASS"]));
    expect(rows).not.toContain("F-FLAG");
    expect(rows).not.toContain("F-NOWFLAG");
  });

  it("Tier R: skips a listing whose LATEST qty reading is flagged; an older flagged reading does not matter", () => {
    const rows = targets([
      qty("R-PASS", 1, 20, null),
      qty("R-FLAG", 1, 20, "played"),
      qty("R-NOWPASS", 2, 40, "lot"),
      qty("R-NOWPASS", 2, 20, null),
      qty("R-NOWFLAG", 3, 40, null),
      qty("R-NOWFLAG", 3, 20, "number_mismatch"),
    ]);
    expect(rows).toEqual(expect.arrayContaining(["R-PASS", "R-NOWPASS"]));
    expect(rows).not.toContain("R-FLAG");
    expect(rows).not.toContain("R-NOWFLAG");
  });

  it("revisit share stays 60% with full supply (no first-look-only)", () => {
    const seed: string[] = [];
    for (let i = 0; i < 30; i++) seed.push(qty(`R-${String(i).padStart(2, "0")}`, 1 + (i % 4), 20, null));
    for (let i = 0; i < 10; i++) seed.push(qty(`R-X${i}`, 1 + (i % 4), 20, "lot")); // flagged: never picked
    for (let i = 0; i < 30; i++) seed.push(obs(`F-${String(i).padStart(2, "0")}`, 1 + (i % 4), 10, null));
    const rows = targets(seed, 20);
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => r.startsWith("R-"))).toHaveLength(12);
    expect(rows.filter((r) => r.startsWith("R-X"))).toHaveLength(0);
    expect(rows.filter((r) => r.startsWith("F-"))).toHaveLength(8);
  });
});

// ---------------------------------------------------------------------------
// Part 1b — observed summaries + digest + guard-rejection views
// ---------------------------------------------------------------------------

describeIfEnabled("20261110000000 observed summary exclusion parity (integration)", () => {
  it("view and _since() both drop flagged sales and agree", () => {
    const sale = (n: number, item: string, cents: number, hoursAgo: number, reason: string | null) =>
      `('${cid(n)}', 'Normal', '${item}', ${cents}, 1, 'qty_delta', 1.0, now() - interval '${hoursAgo} hours', ${
        reason ? `'${reason}'` : "null"
      })`;
    const viewRows = (n: number) =>
      `(select coalesce(json_agg(row_to_json(v) order by v.card_type), '[]') from public.market_observed_sold_summary v
         where v.pokemon_card_image_id = '${cid(n)}')`;
    const fnRows = (n: number) =>
      `(select coalesce(json_agg(row_to_json(f)), '[]')
          from public.market_observed_sold_summary_since('${cid(n)}', 'Normal', null) f)`;
    const out = psqlTags([
      "begin;",
      cardsSql(),
      `insert into public.market_observed_sales
         (pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity, method, confidence, observed_at, listing_mismatch_reason)
       values ${[
        sale(1, "a", 1000, 5, null),
        sale(1, "b", 1100, 6, null),
        sale(1, "c", 1200, 7, null),
        sale(1, "d", 99, 8, "lot"),
        sale(1, "e", 9999, 9, "variant_missing"),
        // Card 2: ONLY flagged sales → no summary row at all.
        sale(2, "f", 500, 5, "played"),
      ].join(",\n")};`,
      `select 'V1:' || ${viewRows(1)};`,
      `select 'F1:' || ${fnRows(1)};`,
      `select 'V2:' || ${viewRows(2)};`,
      `select 'F2:' || ${fnRows(2)};`,
      "rollback;",
    ].join("\n"));
    const v1 = JSON.parse(out.V1);
    const f1 = JSON.parse(out.F1);
    expect(v1).toHaveLength(1);
    expect(v1[0].sample_size).toBe(3);
    expect(v1[0].min_price_cents).toBe(1000);
    expect(v1[0].max_price_cents).toBe(1200);
    expect(v1[0].average_price_cents).toBe(1100);
    expect(f1).toEqual(v1);
    expect(JSON.parse(out.V2)).toEqual([]);
    expect(JSON.parse(out.F2)).toEqual([]);
  });
});

describeIfEnabled("20261110000000 digest + guard-rejection stats (integration)", () => {
  it("flagged sales leave ground-truth metrics, identity refusals leave ratio stats; new lines count them", () => {
    const metricsSql = `(public.run_data_health_digest(false) -> 'metrics')`;
    const pick = (tag: string) => `select '${tag}:' || jsonb_build_object(
        'ge20', m->'observed_sales_ge20_24h', 'ge20_cards', m->'observed_cards_ge20_24h',
        'flag24', m->'observed_sales_flagged_24h', 'flag30', m->'observed_sales_flagged_30d',
        'qd30', m->'qty_delta_30d', 'guard', m->'guard_rejections_24h',
        'guard_lw', m->'guard_rejections_24h_launch_week',
        'guard_id', m->'guard_rejections_24h_identity')::text from (select ${metricsSql} as m) x;`;
    const adminSql = (tag: string) => `select '${tag}:' || jsonb_build_object(
        'summary', (select row_to_json(s)::jsonb - 'processed_24h' - 'rejection_rate_pct'
                      - 'oldest_rejected_at' - 'newest_rejected_at' from public.admin_sold_guard_rejection_summary s),
        'breakdown', (select coalesce(jsonb_agg(jsonb_build_array(b.dimension, b.label, b.count) order by b.dimension, b.label), '[]')
                        from public.admin_sold_guard_rejection_breakdown b),
        'daily', (select jsonb_agg(jsonb_build_array(d.day, d.count, d.launch_week_count, d.identity_insufficient_count) order by d.day)
                    from public.admin_sold_guard_rejection_daily d))::text;`;
    const out = psqlTags([
      "begin;",
      "delete from public.market_observed_sales;",
      "delete from public.sold_comp_guard_rejections;",
      cardsSql(),
      `insert into public.market_observed_sales
         (pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity, method, confidence, observed_at, listing_mismatch_reason)
       values ('${cid(1)}', 'Normal', 'g1', 5000, 1, 'qty_delta', 1.0, now() - interval '1 hour', null),
              ('${cid(2)}', 'Normal', 'g2', 5000, 1, 'qty_delta', 1.0, now() - interval '2 hours', 'lot'),
              ('${cid(3)}', 'Normal', 'g3', 5000, 1, 'qty_delta', 1.0, now() - interval '3 days', 'played');`,
      `insert into public.sold_comp_guard_rejections
         (pokemon_card_image_id, card_type, source, rejected_average_cents, sample_size, baseline_market_cents)
       values ('${cid(1)}', 'Normal', 'browse_estimate', 50000, 25, 5000);`,
      pick("BEFORE"),
      adminSql("ADMIN_BEFORE"),
      `insert into public.sold_comp_guard_rejections
         (pokemon_card_image_id, card_type, source, rejected_average_cents, sample_size, baseline_market_cents, reason, reason_counts)
       values ('${cid(2)}', 'Normal', 'browse_estimate', 100, 2, 5000, 'browse_identity_insufficient',
               '{"played": 6, "lot": 2, "n_all": 10, "n_pass": 2}'::jsonb);`,
      pick("AFTER"),
      adminSql("ADMIN_AFTER"),
      "rollback;",
    ].join("\n"));

    const before = JSON.parse(out.BEFORE);
    const after = JSON.parse(out.AFTER);
    // Ground truth: only the unflagged >= $20 sale.
    expect(before.ge20).toBe(1);
    expect(before.ge20_cards).toBe(1);
    expect(before.flag24).toBe(1);
    expect(before.flag30).toBe(2);
    // Poll-health counter still counts every sale.
    expect(before.qd30).toBe(3);
    // Guard rejections: the identity row moves only the identity line.
    expect(before.guard).toBe(1);
    expect(before.guard_id).toBe(0);
    expect(after.guard).toBe(1);
    expect(after.guard_lw).toBe(before.guard_lw);
    expect(after.guard_id).toBe(1);

    const ab = JSON.parse(out.ADMIN_BEFORE);
    const aa = JSON.parse(out.ADMIN_AFTER);
    const strip = (s: Record<string, unknown>) => {
      const { identity_insufficient_24h, identity_insufficient_7d, identity_insufficient_30d, ...rest } = s;
      return { rest, id: [identity_insufficient_24h, identity_insufficient_7d, identity_insufficient_30d] };
    };
    expect(strip(aa.summary).rest).toEqual(strip(ab.summary).rest);
    expect(strip(ab.summary).rest.total_24h).toBe(1);
    expect(strip(ab.summary).id).toEqual([0, 0, 0]);
    expect(strip(aa.summary).id).toEqual([1, 1, 1]);
    expect(aa.breakdown).toEqual(ab.breakdown);
    const today = (d: unknown[][]) => d[d.length - 1];
    expect(today(aa.daily)[1]).toBe(today(ab.daily)[1]);
    expect(today(ab.daily)[3]).toBe(0);
    expect(today(aa.daily)[3]).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Part 2 — processSoldFinish end to end (identity_insufficient)
// ---------------------------------------------------------------------------

describeIfEnabled("Browse identity_insufficient through processSoldFinish (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const realFetch = globalThis.fetch;
  const stamp = Date.now();
  const cardIds: string[] = [];
  let admin: SupabaseClient;
  const g = globalThis as { Deno?: unknown };
  let priorDeno: unknown;
  let browseItems: unknown[] = [];

  beforeAll(() => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`).");
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
      global: { fetch: realFetch },
    });
    priorDeno = g.Deno;
    g.Deno = { env: { get: (k: string) => (k === "EBAY_CERT_ID" ? "test-cert" : undefined) } };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://api.ebay.com/")) {
        const body = url.includes("/oauth2/token")
          ? { access_token: "test-token", expires_in: 7200 }
          : { total: browseItems.length, itemSummaries: browseItems };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    g.Deno = priorDeno;
    if (admin && cardIds.length > 0) {
      await admin.from("sold_comp_guard_rejections").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_rss_active_observations").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_rss_cards").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
  });

  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("keeps last-known-good, bumps last_checked_at only, no streak/dormancy, logs reason + histogram", async () => {
    const { data: card, error } = await admin
      .from("pokemon_card_images")
      .insert({
        tcgplayer_product_id: 961000000 + Math.floor(Math.random() * 1000000),
        name: "Slitest",
        card_number: "7/100",
        series: "SLI Test Series",
        card_set: `SLI Test Set ${stamp}`,
        set_release_date: "2021-01-01",
        tcgplayer_price_cents: 1000,
        tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
      })
      .select("id, name, card_set, card_number, rarity, tcgplayer_prices_by_finish, tcgplayer_price_cents, tcgplayer_product_id, retail_price_cents, set_release_date")
      .single();
    if (error) throw error;
    cardIds.push(card.id);

    const oldIso = "2026-01-01T00:00:00.000Z";
    const { error: cErr } = await admin.from("market_sold_comps").insert({
      rss_title: "SLI seed",
      pokemon_card_image_id: card.id,
      card_type: "Normal",
      average_price_cents: 1234,
      sample_size: 9,
      source: "browse_estimate",
      updated_at: oldIso,
      last_checked_at: oldIso,
      last_verified_empty_at: null,
    });
    if (cErr) throw cErr;
    const { error: rErr } = await admin.from("pokemon_card_market_refresh").upsert(
      { pokemon_card_image_id: card.id, consecutive_empty_sold_count: 2 },
      { onConflict: "pokemon_card_image_id" },
    );
    if (rErr) throw rErr;

    const item = (n: number, title: string, cents: number) => ({
      itemId: `v1|${stamp}${n}|0`,
      itemWebUrl: `https://www.ebay.com/itm/${stamp}${n}`,
      title,
      price: { value: (cents / 100).toFixed(2), currency: "USD" },
      condition: "Ungraded",
      leafCategoryIds: ["183454"],
    });
    browseItems = [
      ...Array.from({ length: 6 }, (_, i) => item(i, "Slitest 7/100 SLI DMG", 300)),
      ...Array.from({ length: 2 }, (_, i) => item(10 + i, "Slitest 7/100 lot of 3", 200)),
      item(20, "Slitest 7/100 NM", 1000),
      item(21, "Slitest 7/100 Near Mint", 1100),
    ];

    const res = await processSoldFinish(admin as never, "test-app", card as PokemonCardCompSource, "Normal", {
      recordSnapshots: true,
      refreshTier: "warm",
    });
    expect(res.errors).toEqual([]);
    expect(res.identityInsufficient).toBe(true);
    expect(res.emptyResult).toBe(false);

    const { data: comp } = await admin
      .from("market_sold_comps")
      .select("average_price_cents, sample_size, source, last_checked_at, last_verified_empty_at, updated_at")
      .eq("pokemon_card_image_id", card.id)
      .eq("card_type", "Normal")
      .single();
    expect(comp!.average_price_cents).toBe(1234);
    expect(comp!.sample_size).toBe(9);
    expect(comp!.source).toBe("browse_estimate");
    expect(comp!.last_verified_empty_at).toBeNull();
    expect(Date.parse(comp!.last_checked_at)).toBeGreaterThan(Date.parse(oldIso));
    expect(Date.parse(comp!.updated_at)).toBe(Date.parse(oldIso));

    const { data: refresh } = await admin
      .from("pokemon_card_market_refresh")
      .select("consecutive_empty_sold_count, next_sold_refresh_at")
      .eq("pokemon_card_image_id", card.id)
      .single();
    expect(refresh!.consecutive_empty_sold_count).toBe(2);
    // Not parked dormant (~365 d) — the warm cadence applies.
    expect((Date.parse(refresh!.next_sold_refresh_at) - Date.now()) / 86_400_000).toBeLessThan(60);

    const { data: rej } = await admin
      .from("sold_comp_guard_rejections")
      .select("source, reason, reason_counts, sample_size")
      .eq("pokemon_card_image_id", card.id);
    expect(rej).toHaveLength(1);
    expect(rej![0]).toMatchObject({
      source: "browse_estimate",
      reason: "browse_identity_insufficient",
      sample_size: 2,
      reason_counts: { played: 6, lot: 2, n_all: 10, n_pass: 2 },
    });

    const { data: obs } = await admin
      .from("market_rss_active_observations")
      .select("ebay_item_id, listing_mismatch_reason")
      .eq("pokemon_card_image_id", card.id);
    expect(obs).toHaveLength(10);
    const reasons = obs!.map((o) => o.listing_mismatch_reason ?? "pass").sort();
    expect(reasons).toEqual(["lot", "lot", "pass", "pass", "played", "played", "played", "played", "played", "played"]);
  });
});
