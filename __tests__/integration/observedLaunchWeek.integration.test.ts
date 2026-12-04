// DB-backed tests for price-discovery PR 5 (plan B.2):
//   20261102000000_observed_sold_summary_since.sql + the sold worker's observed
//   leg / dormancy changes in _shared/listing/market_sold_comps_ingest_card.ts.
//
// Part 1 (psql, one transaction, ROLLED BACK — nothing persists):
//   - market_observed_sold_summary_since() returns the view's exact columns
//     (names + types), and identical rows to the view when p_since is old/NULL;
//   - 3 launch-week sales at 4x + 3 later sales at 1x: the post-launch summary
//     (p_since = release + 8 days, the same instant observedSummaryCut() yields)
//     is exactly the later sales; delete one later sale and it no longer meets
//     the leg's bar;
//   - EXECUTE: anon/authenticated/public denied, service_role allowed.
// Part 2 (supabase-js against the local API, seeded rows deleted afterwards):
//   - the API surface: anon cannot call the RPC, service_role can;
//   - the real processSoldFinish() end to end: the stored market_sold_comps row
//     is the post-launch median, then (one later sale deleted) the full median
//     with raw.launch_week_included on the leg's result — persisted as
//     market_sold_comps.launch_week_included (20261104000000, price-discovery
//     PR 6): false, then true, then (a later sale restored) false again, so a
//     stale true is overwritten; empty placeholders write false;
//   - dormancy: a launch-week empty leaves consecutive_empty_sold_count at its
//     prior value and does not park the card; a day-8 empty increments it and
//     parks it dormant (~365 d). The empty comes from the Browse leg with eBay's
//     HTTP calls stubbed (no network); PPT/PriceCharting are inert (no keys).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npx jest -c jest.integration.config.js observedLaunchWeek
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
import { observedSummaryCut } from "../../supabase/functions/_shared/listing/price_discovery";
import {
  observedSummaryMeetsBar,
  processSoldFinish,
  tryObservedSoldFallback,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping observedLaunchWeek.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const DAY = 24 * 60 * 60 * 1000;
const FN = "public.market_observed_sold_summary_since";

function psql(sql: string): string {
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

function grab(stdout: string, tag: string): unknown {
  const line = stdout.split("\n").find((l) => l.startsWith(tag));
  if (!line) throw new Error(`no ${tag} line in psql output:\n${stdout}`);
  return JSON.parse(line.slice(tag.length));
}

/** YYYY-MM-DD for `days` UTC days before today. */
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Part 1 — the SQL function vs the view (psql, rolled back)
// ---------------------------------------------------------------------------

describeIfEnabled("market_observed_sold_summary_since (SQL)", () => {
  const CARD = "5d000000-0000-4000-8000-000000000001";
  const OTHER = "5d000000-0000-4000-8000-000000000002";
  const RELEASE_DAYS_AGO = 30;
  // Launch-week sales (day 1, 3, 6) at 4x; later sales (day 15, 20, 25) at 1x.
  // Plus noise the function must filter: another finish, another card, an event
  // older than 90 days, and a user_confirmed later sale on the Holo finish.
  const at = (day: number) => `(r + ${day})::timestamptz + interval '12 hours'`;

  let out = "";
  beforeAll(() => {
    const sinceExpr = `(select (set_release_date + 8)::timestamptz from public.pokemon_card_images where id = '${CARD}')`;
    const row = (fnArgs: string) =>
      `(select coalesce(json_agg(row_to_json(f)), '[]') from ${FN}(${fnArgs}) f)`;
    const viewRow = (card: string, finish: string) =>
      `(select coalesce(json_agg(row_to_json(v)), '[]') from public.market_observed_sold_summary v
          where v.pokemon_card_image_id = '${card}' and v.card_type = '${finish}')`;
    const sql = [
      "begin;",
      `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, set_release_date)
         values ('${CARD}', 'OBSLW card', '1/100', 'OBSLW set ${Date.now()}', 'OBSLW', 987650001, current_date - ${RELEASE_DAYS_AGO}),
                ('${OTHER}', 'OBSLW other', '2/100', 'OBSLW set ${Date.now()}', 'OBSLW', 987650002, current_date - ${RELEASE_DAYS_AGO});`,
      `do $$
       declare r date := current_date - ${RELEASE_DAYS_AGO};
       begin
         insert into public.market_observed_sales
           (pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity, method, confidence, observed_at)
         values
           ('${CARD}', 'Normal', 'obslw-lw1', 4000, 1, 'qty_delta', 0.90, ${at(1)}),
           ('${CARD}', 'Normal', 'obslw-lw2', 4000, 2, 'qty_delta', 0.80, ${at(3)}),
           ('${CARD}', 'Normal', 'obslw-lw3', 4000, 1, 'qty_delta', 1.00, ${at(6)}),
           ('${CARD}', 'Normal', 'obslw-p1',   900, 1, 'qty_delta', 0.90, ${at(15)}),
           ('${CARD}', 'Normal', 'obslw-p2',  1000, 1, 'qty_delta', 0.90, ${at(20)}),
           ('${CARD}', 'Normal', 'obslw-p3',  1100, 3, 'qty_delta', 0.70, ${at(25)}),
           ('${CARD}', 'Normal', 'obslw-old', 5000, 1, 'qty_delta', 0.90, now() - interval '120 days'),
           ('${CARD}', 'Holo',   'obslw-h1',  7000, 1, 'qty_delta', 0.90, ${at(2)}),
           ('${CARD}', 'Holo',   'obslw-h2',  2000, 1, 'user_confirmed', 0.97, ${at(22)}),
           ('${OTHER}', 'Normal', 'obslw-o1', 3333, 1, 'qty_delta', 0.90, ${at(18)});
       end $$;`,
      // Column names + types: the function's OUT/TABLE columns vs the view's attributes.
      `select 'VIEWCOLS:' || json_agg(json_build_object('name', attname, 'type', format_type(atttypid, null)) order by attnum)
         from pg_attribute where attrelid = 'public.market_observed_sold_summary'::regclass and attnum > 0 and not attisdropped;`,
      `select 'FNCOLS:' || json_agg(json_build_object('name', n, 'type', format_type(t, null)) order by i)
         from pg_proc p,
              unnest(p.proargnames, p.proallargtypes::oid[], p.proargmodes) with ordinality as a(n, t, m, i)
        where p.oid = '${FN}(uuid, public.market_rss_card_type, timestamptz)'::regprocedure and m = 't';`,
      `select 'PROPS:' || json_build_object('secdef', prosecdef, 'volatile', provolatile)
         from pg_proc where oid = '${FN}(uuid, public.market_rss_card_type, timestamptz)'::regprocedure;`,
      // Old / NULL p_since == the view, row for row, on every (card, finish) seeded.
      `select 'SAME:' || json_build_object(
         'view_normal', ${viewRow(CARD, "Normal")},
         'fn_normal_old', ${row(`'${CARD}', 'Normal', '1970-01-01'`)},
         'fn_normal_null', ${row(`'${CARD}', 'Normal', null`)},
         'view_holo', ${viewRow(CARD, "Holo")},
         'fn_holo_old', ${row(`'${CARD}', 'Holo', '1970-01-01'`)},
         'view_other', ${viewRow(OTHER, "Normal")},
         'fn_other_old', ${row(`'${OTHER}', 'Normal', '1970-01-01'`)},
         'view_none', ${viewRow(OTHER, "Holo")},
         'fn_none', ${row(`'${OTHER}', 'Holo', '1970-01-01'`)});`,
      `select 'CUT:' || to_json(${sinceExpr});`,
      `select 'RELEASE:' || to_json((select set_release_date from public.pokemon_card_images where id = '${CARD}'));`,
      `select 'POST:' || ${row(`'${CARD}', 'Normal', ${sinceExpr}`)};`,
      `select 'POSTHOLO:' || ${row(`'${CARD}', 'Holo', ${sinceExpr}`)};`,
      `delete from public.market_observed_sales where ebay_item_id = 'obslw-p3';`,
      `select 'POSTDEL:' || ${row(`'${CARD}', 'Normal', ${sinceExpr}`)};`,
      `select 'FULLDEL:' || ${viewRow(CARD, "Normal")};`,
      `select 'GRANTS:' || json_build_object(
         'anon', has_function_privilege('anon', '${FN}(uuid, public.market_rss_card_type, timestamptz)', 'execute'),
         'authenticated', has_function_privilege('authenticated', '${FN}(uuid, public.market_rss_card_type, timestamptz)', 'execute'),
         'service_role', has_function_privilege('service_role', '${FN}(uuid, public.market_rss_card_type, timestamptz)', 'execute'),
         'public_acl', (select coalesce(bool_or(a.grantee = 0), false)
                          from pg_proc p, aclexplode(p.proacl) a
                         where p.oid = '${FN}(uuid, public.market_rss_card_type, timestamptz)'::regprocedure
                           and a.privilege_type = 'EXECUTE'));`,
      "rollback;",
    ].join("\n");
    out = psql(sql);
  });

  it("returns the view's columns, same names and types, same order", () => {
    const viewCols = grab(out, "VIEWCOLS:") as { name: string; type: string }[];
    const fnCols = grab(out, "FNCOLS:") as { name: string; type: string }[];
    expect(viewCols.map((c) => c.name)).toEqual([
      "pokemon_card_image_id", "card_type", "sample_size", "average_price_cents", "min_price_cents",
      "max_price_cents", "most_recent_price_cents", "most_recent_observed_at", "confidence_avg",
      "price_spread_cents", "user_confirmed_count",
    ]);
    expect(fnCols).toEqual(viewCols);
  });

  it("is SECURITY INVOKER and stable", () => {
    expect(grab(out, "PROPS:")).toEqual({ secdef: false, volatile: "s" });
  });

  it("matches the view row for row when p_since is old or NULL", () => {
    const s = grab(out, "SAME:") as Record<string, unknown[]>;
    expect(s.view_normal).toHaveLength(1);
    expect(s.fn_normal_old).toEqual(s.view_normal);
    expect(s.fn_normal_null).toEqual(s.view_normal);
    expect(s.fn_holo_old).toEqual(s.view_holo);
    expect(s.fn_other_old).toEqual(s.view_other);
    expect(s.view_none).toEqual([]);
    expect(s.fn_none).toEqual([]);
    // The >90-day event is outside both (the 90-day floor still applies).
    expect((s.view_normal[0] as { sample_size: number }).sample_size).toBe(6);
    expect((s.view_normal[0] as { max_price_cents: number }).max_price_cents).toBe(4000);
    // A user_confirmed event is counted the same way by both.
    expect((s.view_holo[0] as { user_confirmed_count: number }).user_confirmed_count).toBe(1);
  });

  it("p_since = release + 8 days is the same instant observedSummaryCut() yields", () => {
    const release = grab(out, "RELEASE:") as string;
    const cut = grab(out, "CUT:") as string;
    const tsCut = observedSummaryCut(release);
    expect(tsCut).not.toBeNull();
    expect(new Date(cut).getTime()).toBe(new Date(tsCut!).getTime());
  });

  it("3 launch-week sales at 4x + 3 later at 1x: the post-launch summary is the later sales", () => {
    const view = (grab(out, "SAME:") as Record<string, { average_price_cents: number }[]>).view_normal[0];
    expect(view.average_price_cents).toBe(2550); // median of 900,1000,1100,4000,4000,4000
    const [post] = grab(out, "POST:") as Array<Record<string, unknown>>;
    expect(post).toMatchObject({
      sample_size: 3,
      average_price_cents: 1000, // median of the later sales
      min_price_cents: 900,
      max_price_cents: 1100,
      most_recent_price_cents: 1100,
      price_spread_cents: 100, // p75 1050 - p25 950
      user_confirmed_count: 0,
    });
    // Quantity-weighted confidence over the later sales only: (0.9+0.9+0.7*3)/5.
    expect(Number(post.confidence_avg)).toBeCloseTo(0.78, 3);
    expect(observedSummaryMeetsBar(post as never)).toBe(true);
    // Holo: only the user_confirmed later sale survives the cut — still enough.
    const [holo] = grab(out, "POSTHOLO:") as Array<Record<string, unknown>>;
    expect(holo).toMatchObject({ sample_size: 1, average_price_cents: 2000, user_confirmed_count: 1 });
    expect(observedSummaryMeetsBar(holo as never)).toBe(true);
  });

  it("delete one later sale: the post-launch summary no longer meets the bar", () => {
    const [post] = grab(out, "POSTDEL:") as Array<Record<string, unknown>>;
    expect(post).toMatchObject({ sample_size: 2, average_price_cents: 950 });
    expect(observedSummaryMeetsBar(post as never)).toBe(false);
    // …while the full (launch-inclusive) view still does, at the launch-week median.
    const [full] = grab(out, "FULLDEL:") as Array<Record<string, unknown>>;
    expect(full).toMatchObject({ sample_size: 5, average_price_cents: 4000 });
    expect(observedSummaryMeetsBar(full as never)).toBe(true);
  });

  it("EXECUTE: anon/authenticated/PUBLIC denied, service_role allowed", () => {
    expect(grab(out, "GRANTS:")).toEqual({
      anon: false,
      authenticated: false,
      service_role: true,
      public_acl: false,
    });
  });
});

// ---------------------------------------------------------------------------
// Part 2 — the API surface + the real worker leg end to end
// ---------------------------------------------------------------------------

describeIfEnabled("observed leg + dormancy through processSoldFinish (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY = process.env.SUPABASE_ANON_KEY ??
    // Standard local-dev anon key (supabase-demo issuer; same value every local stack).
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const realFetch = globalThis.fetch;
  const stamp = Date.now();
  const cardIds: string[] = [];
  let admin: SupabaseClient;
  const ebayCalls: string[] = [];
  const g = globalThis as { Deno?: unknown };
  let priorDeno: unknown;

  async function seedCard(key: string, releaseDaysAgo: number, emptyStreak?: number): Promise<PokemonCardCompSource> {
    const release = isoDaysAgo(releaseDaysAgo);
    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert({
        tcgplayer_product_id: 960000000 + Math.floor(Math.random() * 1000000),
        name: `OBSLW ${key}`,
        card_number: "7/100",
        series: "OBSLW Test Series",
        card_set: `OBSLW Test Set ${stamp} ${key}`,
        set_release_date: release,
      })
      .select("id, name, card_set, card_number, rarity, tcgplayer_prices_by_finish, tcgplayer_price_cents, tcgplayer_product_id, retail_price_cents, set_release_date")
      .single();
    if (error) throw error;
    cardIds.push(data.id);
    expect(data.set_release_date).toBe(release);
    if (emptyStreak != null) {
      // Upsert: a catalog trigger may already have created the refresh row.
      const { error: rErr } = await admin.from("pokemon_card_market_refresh").upsert(
        { pokemon_card_image_id: data.id, consecutive_empty_sold_count: emptyStreak },
        { onConflict: "pokemon_card_image_id" },
      );
      if (rErr) throw rErr;
    }
    return data as PokemonCardCompSource;
  }

  async function seedSales(cardId: string, rows: { item: string; cents: number; at: number }[]) {
    const { error } = await admin.from("market_observed_sales").insert(
      rows.map((r) => ({
        pokemon_card_image_id: cardId,
        card_type: "Normal",
        ebay_item_id: `${r.item}-${stamp}`,
        price_cents: r.cents,
        quantity: 1,
        method: "qty_delta",
        confidence: 0.9,
        observed_at: new Date(r.at).toISOString(),
      })),
    );
    if (error) throw error;
  }

  const comp = async (cardId: string) => {
    const { data, error } = await admin
      .from("market_sold_comps")
      .select("average_price_cents, sample_size, source")
      .eq("pokemon_card_image_id", cardId)
      .eq("card_type", "Normal")
      .maybeSingle();
    if (error) throw error;
    return data;
  };

  const flag = async (cardId: string) => {
    const { data, error } = await admin
      .from("market_sold_comps")
      .select("launch_week_included")
      .eq("pokemon_card_image_id", cardId)
      .eq("card_type", "Normal")
      .single();
    if (error) throw error;
    return (data as { launch_week_included: boolean | null }).launch_week_included;
  };

  const refresh = async (cardId: string) => {
    const { data, error } = await admin
      .from("pokemon_card_market_refresh")
      .select("consecutive_empty_sold_count, next_sold_refresh_at")
      .eq("pokemon_card_image_id", cardId)
      .single();
    if (error) throw error;
    return data as { consecutive_empty_sold_count: number; next_sold_refresh_at: string };
  };

  const OPTS = { recordSnapshots: false, refreshTier: "warm" };

  beforeAll(() => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
      global: { fetch: realFetch },
    });
    // The Browse leg reads EBAY_CERT_ID through a `Deno` env shim and calls eBay
    // over fetch: answer the token + search calls locally with an empty result.
    priorDeno = g.Deno;
    g.Deno = {
      env: { get: (k: string) => (k === "EBAY_CERT_ID" ? "test-cert" : undefined) },
    };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://api.ebay.com/")) {
        ebayCalls.push(url);
        const body = url.includes("/oauth2/token")
          ? { access_token: "test-token", expires_in: 7200 }
          : { total: 0, itemSummaries: [] };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    g.Deno = priorDeno;
    // Card delete cascades market_sold_comps, market_observed_sales, refresh rows.
    if (admin && cardIds.length > 0) {
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
  });

  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("API: anon cannot call the RPC; service_role can", async () => {
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false }, global: { fetch: realFetch } });
    const args = { p_card_id: "5d000000-0000-4000-8000-0000000000ff", p_card_type: "Normal", p_since: null };
    const a = await anon.rpc("market_observed_sold_summary_since", args);
    expect(a.error).not.toBeNull();
    expect(a.error?.code).toBe("42501"); // insufficient_privilege
    const s = await admin.rpc("market_observed_sold_summary_since", args);
    expect(s.error).toBeNull();
    expect(s.data).toEqual([]);
  });

  it("stores the post-launch median; with one later sale deleted, the full median flagged launch_week_included", async () => {
    const releaseDaysAgo = 30;
    const card = await seedCard("leg", releaseDaysAgo);
    const releaseMs = Date.parse(card.set_release_date as string);
    await seedSales(card.id, [
      { item: "lw1", cents: 4000, at: releaseMs + 1 * DAY + 12 * 3600e3 },
      { item: "lw2", cents: 4000, at: releaseMs + 3 * DAY + 12 * 3600e3 },
      { item: "lw3", cents: 4000, at: releaseMs + 6 * DAY + 12 * 3600e3 },
      { item: "p1", cents: 900, at: releaseMs + 15 * DAY },
      { item: "p2", cents: 1000, at: releaseMs + 20 * DAY },
      { item: "p3", cents: 1100, at: releaseMs + 25 * DAY },
    ]);

    const r1 = await processSoldFinish(admin as never, "test-app", card, "Normal", OPTS);
    expect(r1.errors).toEqual([]);
    expect(r1.upserted).toBe(true);
    expect(await comp(card.id)).toEqual({ average_price_cents: 1000, sample_size: 3, source: "observed" });
    const leg1 = await tryObservedSoldFallback(admin as never, card, "Normal", false);
    expect(leg1?.raw).toEqual({ source: "observed" });
    expect(await flag(card.id)).toBe(false);

    const { error: delErr } = await admin
      .from("market_observed_sales")
      .delete()
      .eq("ebay_item_id", `p3-${stamp}`);
    expect(delErr).toBeNull();

    const r2 = await processSoldFinish(admin as never, "test-app", card, "Normal", OPTS);
    expect(r2.errors).toEqual([]);
    expect(await comp(card.id)).toEqual({ average_price_cents: 4000, sample_size: 5, source: "observed" });
    const leg2 = await tryObservedSoldFallback(admin as never, card, "Normal", false);
    expect(leg2).toMatchObject({ averageCents: 4000, sampleSize: 5 });
    expect(leg2?.raw).toEqual({ source: "observed", launch_week_included: true });
    // PR 6: the worker persists the flag.
    expect(await flag(card.id)).toBe(true);

    // A later post-launch sale lands: the post-launch summary clears the bar
    // again and the next write overwrites the stale `true` with `false`.
    await seedSales(card.id, [{ item: "p4", cents: 1050, at: releaseMs + 27 * DAY }]);
    const r3 = await processSoldFinish(admin as never, "test-app", card, "Normal", OPTS);
    expect(r3.errors).toEqual([]);
    expect(await comp(card.id)).toEqual({ average_price_cents: 1000, sample_size: 3, source: "observed" });
    expect(await flag(card.id)).toBe(false);
    // The observed leg served every pass: eBay was never called.
    expect(ebayCalls).toEqual([]);
  });

  it("a launch-week empty leaves the streak unchanged and does not park; a day-8 empty increments and parks", async () => {
    const launch = await seedCard("lw-empty", 3, 2); // day 3, prior streak 2
    const day8 = await seedCard("d8-empty", 8, 2); // day 8, prior streak 2

    const rl = await processSoldFinish(admin as never, "test-app", launch, "Normal", OPTS);
    const rd = await processSoldFinish(admin as never, "test-app", day8, "Normal", OPTS);
    expect(rl).toMatchObject({ upserted: true, emptyResult: true, errors: [] });
    expect(rd).toMatchObject({ upserted: true, emptyResult: true, errors: [] });
    // The empty came from the stubbed Browse leg (token + one search per card).
    expect(ebayCalls.filter((u) => u.includes("/item_summary/search"))).toHaveLength(2);

    const now = Date.now();
    const l = await refresh(launch.id);
    expect(l.consecutive_empty_sold_count).toBe(2);
    // Still recorded: next refresh on the 'warm' cadence (~7 d), not dormant.
    const lDays = (Date.parse(l.next_sold_refresh_at) - now) / DAY;
    expect(lDays).toBeGreaterThan(6);
    expect(lDays).toBeLessThan(8);

    const d = await refresh(day8.id);
    expect(d.consecutive_empty_sold_count).toBe(3);
    expect((Date.parse(d.next_sold_refresh_at) - now) / DAY).toBeGreaterThan(360); // dormant, 365 d

    // Both recorded the verified empty on the comp row.
    expect(await comp(launch.id)).toMatchObject({ sample_size: 0, average_price_cents: null });
    expect(await comp(day8.id)).toMatchObject({ sample_size: 0, average_price_cents: null });
    // PR 6: a new empty placeholder is a worker write that is not the fallback.
    expect(await flag(launch.id)).toBe(false);
    expect(await flag(day8.id)).toBe(false);
  });
});
