// DB-backed integration test for 20261104000000_corroboration_launch_week.sql
// (price-discovery PR 6, plan B.3).
//
// What this protects
// ------------------
//   1. sold_comp_corroboration_dated(): IMMUTABLE, SECURITY INVOKER, the same
//      grants as sold_comp_corroboration(); a distinct name (no overload of the
//      3-arg rule). Its class values are pinned by the shared fixture in
//      soldCompCorroboration.integration.test.ts.
//   2. mark_pricecharting_wrong_match_bulk() SKIPS a launch-week (and a
//      presale) pair, reports it as skipped.launch_week + a skipped_items
//      entry, and touches nothing for it (mapping, snapshots, comp, review);
//      a day-8 pair in the same call is processed. review_sold_comps_bulk()
//      does NOT skip launch week (operator decision 6.2).
//   3. admin_sold_comp_outliers: the two new columns (price_discovery_phase,
//      launch_week_included) plus price_discovery_day carry the right values;
//      corroboration reads cant_tell in launch week and uncorroborated on day
//      8; the row set is unchanged (no launch-week row dropped).
//   4. due_sold_threshold_alerts(): still honours PR 4's launch-week pause, and
//      its corroboration gate now calls the wrapper (definition check — the
//      wrapper's effect is unobservable behind the pause, by design).
//
// Day N comes from the JS clock's UTC date; SQL uses current_date (UTC on
// Supabase). A run straddling UTC midnight could shift one day.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npx jest -c jest.integration.config.js corroborationLaunchWeek
// Container defaults to supabase_db_tcgcard-research-price-app (override with
// SUPABASE_DB_CONTAINER); API defaults to http://127.0.0.1:54321.

import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping corroborationLaunchWeek.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const DAY_MS = 24 * 60 * 60 * 1000;
/** UTC calendar date `n` days from today, YYYY-MM-DD (negative = past). */
const utcDate = (n: number) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function psql(sql: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
}

type Pair = { card_id: string; card_type: string };

describeIfEnabled("corroboration launch week (20261104000000, integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const STAMP = Date.now();
  const PASSWORD = "test-password-1234";
  // Unique per run: no set_release_date_override row can match, so the
  // override trigger leaves set_release_date alone.
  const SET = `PR6 Corroboration LW Set ${STAMP}`;

  let admin: SupabaseClient;
  let operator: SupabaseClient;
  let operatorId: string | null = null;
  let alertUserId: string | null = null;

  // Every card: Normal $10 market. PriceCharting comps at $100 (10x) are
  // ratio outliers (and uncorroborated outside launch week).
  const ids = {
    pcLaunch: randomUUID(), //  day 3, PC 10x — wrong match must SKIP
    pcPresale: randomUUID(), // day -2, PC 10x — wrong match must SKIP
    pcDay8: randomUUID(), //    day 8, PC 10x — wrong match processes it
    pcUndated: randomUUID(), // no release, PC 10x — view: NULL phase
    verdictLaunch: randomUUID(), // day 3, PPT 10x — review_sold_comps_bulk does NOT skip
    obsLaunchIncl: randomUUID(), // day 20 (discovery), observed 10x with launch_week_included = true
    sealedLaunch: randomUUID(), //  sealed (blank number), day 3, PC 10x — view phase via blank card_number
    // Alert cards (2.5x — uncorroborated but inside the outlier band):
    alertLaunchPc: randomUUID(), // day 3, uncorroborated PC — paused (PR 4), no row
    alertDay8Pc: randomUUID(), //   day 8, uncorroborated PC — gate excludes, no row
    alertDay8Corr: randomUUID(), // day 8, corroborated PC — row
  };
  const allIds = Object.values(ids);

  const must = <T,>(res: { data: T; error: unknown }): T => {
    if (res.error) throw res.error;
    return res.data;
  };

  const insertCard = async (id: string, i: number, releaseOffset: number | null, sealed = false) => {
    must(
      await admin.from("pokemon_card_images").insert({
        id,
        name: `PR6 LW Card ${i}`,
        card_number: sealed ? null : `${700 + i}/999`,
        card_set: SET,
        series: "PR6 LW Series",
        rarity: sealed ? null : "Rare",
        tcgplayer_product_id: 992_000_000 + (STAMP % 100_000) * 10 + i,
        tcgplayer_price_cents: 1000,
        tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
        set_release_date: releaseOffset == null ? null : utcDate(releaseOffset),
      }),
    );
  };
  const comp = async (cardId: string, source: string, cents: number, extra: Record<string, unknown> = {}) => {
    const row = must(
      await admin
        .from("market_sold_comps")
        .insert({
          pokemon_card_image_id: cardId,
          card_type: "Normal",
          rss_title: `PR6 ${source}`,
          average_price_cents: cents,
          sample_size: source === "pricecharting" ? null : 40,
          source,
          ...extra,
        })
        .select("id")
        .single(),
    ) as { id: string };
    must(
      await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: cardId,
        card_type: "Normal",
        market_sold_comp_id: row.id,
        average_price_cents: cents,
        sample_size: source === "pricecharting" ? null : 40,
        source,
      }),
    );
  };
  const mapping = async (cardId: string) =>
    must(
      await admin
        .from("pokemon_card_pricecharting_id")
        .select("pricecharting_id")
        .eq("pokemon_card_image_id", cardId)
        .maybeSingle(),
    ) as { pricecharting_id: string | null } | null;
  const compRow = async (cardId: string) =>
    must(
      await admin
        .from("market_sold_comps")
        .select("source, average_price_cents")
        .eq("pokemon_card_image_id", cardId)
        .eq("card_type", "Normal")
        .maybeSingle(),
    );
  const snapCount = async (cardId: string) => {
    const { count, error } = await admin
      .from("market_sold_comp_snapshots")
      .select("id", { count: "exact", head: true })
      .eq("pokemon_card_image_id", cardId);
    expect(error).toBeNull();
    return count ?? 0;
  };
  const reviewRow = async (cardId: string) =>
    must(
      await admin
        .from("sold_comp_reviews")
        .select("verdict")
        .eq("pokemon_card_image_id", cardId)
        .eq("card_type", "Normal")
        .maybeSingle(),
    ) as { verdict: string } | null;

  const cleanup = async () => {
    if (!admin) return;
    if (alertUserId) await admin.from("alert_subscriptions").delete().eq("user_id", alertUserId);
    await admin.from("sold_comp_reviews").delete().in("pokemon_card_image_id", allIds);
    await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", allIds);
    await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", allIds);
    await admin.from("pokemon_card_pricecharting_id").delete().in("pokemon_card_image_id", allIds);
    await admin.from("pokemon_card_images").delete().in("id", allIds);
  };

  const alertIds: Record<string, string> = {};

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    const email = `pr6op${STAMP}@example.com`;
    const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (created.error) throw created.error;
    operatorId = created.data.user!.id;
    must(await admin.from("profiles").update({ is_operator: true }).eq("id", operatorId));
    operator = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const signIn = await operator.auth.signInWithPassword({ email, password: PASSWORD });
    if (signIn.error) throw signIn.error;

    await insertCard(ids.pcLaunch, 0, -3);
    await insertCard(ids.pcPresale, 1, 2);
    await insertCard(ids.pcDay8, 2, -8);
    await insertCard(ids.pcUndated, 3, null);
    await insertCard(ids.verdictLaunch, 4, -3);
    await insertCard(ids.obsLaunchIncl, 5, -20);
    await insertCard(ids.sealedLaunch, 6, -3, true);
    await insertCard(ids.alertLaunchPc, 7, -3);
    await insertCard(ids.alertDay8Pc, 8, -8);
    await insertCard(ids.alertDay8Corr, 9, -8);

    for (const id of [ids.pcLaunch, ids.pcPresale, ids.pcDay8, ids.pcUndated, ids.sealedLaunch]) {
      must(
        await admin.from("pokemon_card_pricecharting_id").insert({
          pokemon_card_image_id: id,
          pricecharting_id: `pc-pr6-${id.slice(0, 8)}`,
        }),
      );
      await comp(id, "pricecharting", 10_000);
    }
    await comp(ids.verdictLaunch, "pokemonpricetracker", 10_000);
    await comp(ids.obsLaunchIncl, "observed", 10_000, { launch_week_included: true });

    // Alerts (paid user — alert creation is paid-only). Comp snapshot is newer
    // than the alert so the re-fire gate passes.
    const u = await admin.auth.admin.createUser({
      email: `pr6alert${STAMP}@example.com`,
      password: PASSWORD,
      email_confirm: true,
    });
    if (u.error) throw u.error;
    alertUserId = u.data.user!.id;
    must(await admin.from("billing_subscriptions").update({ tier: "seller_pro" }).eq("user_id", alertUserId));
    const alertCases: Array<[string, number]> = [
      [ids.alertLaunchPc, 2500],
      [ids.alertDay8Pc, 2500],
      [ids.alertDay8Corr, 1200],
    ];
    for (const [id, cents] of alertCases) {
      const a = must(
        await admin
          .from("alert_subscriptions")
          .insert({
            user_id: alertUserId,
            pokemon_card_image_id: id,
            card_type: "Normal",
            alert_kind: "sold_above",
            threshold_cents: 1000,
          })
          .select("id")
          .single(),
      ) as { id: string };
      alertIds[id] = a.id;
      must(await admin.from("alert_subscriptions").update({ created_at: hoursAgo(2) }).eq("id", a.id));
      await comp(id, "pricecharting", cents);
    }
  }, 60_000);

  afterAll(async () => {
    await cleanup();
    if (operatorId) await admin.auth.admin.deleteUser(operatorId);
    if (alertUserId) await admin.auth.admin.deleteUser(alertUserId);
  }, 60_000);

  const pair = (id: string): Pair => ({ card_id: id, card_type: "Normal" });

  it("the wrapper is a distinct IMMUTABLE invoker function with sold_comp_corroboration's grants", () => {
    const out = psql(`
select 'P:' || json_build_object(
  'overloads', (select count(*) from pg_proc where proname = 'sold_comp_corroboration' and pronamespace = 'public'::regnamespace),
  'dated', (select json_build_object('vol', provolatile, 'secdef', prosecdef)
              from pg_proc where oid = 'public.sold_comp_corroboration_dated(integer, jsonb, text, date, date)'::regprocedure),
  'acl_same', (select (select proacl from pg_proc where oid = 'public.sold_comp_corroboration_dated(integer, jsonb, text, date, date)'::regprocedure)::text
                    = (select proacl from pg_proc where oid = 'public.sold_comp_corroboration(integer, jsonb, text)'::regprocedure)::text));
`);
    const line = out.split("\n").find((l) => l.startsWith("P:"))!;
    expect(JSON.parse(line.slice(2))).toEqual({ overloads: 1, dated: { vol: "i", secdef: false }, acl_same: true });
  });

  describe("admin_sold_comp_outliers: new columns", () => {
    it("carries phase, day and launch_week_included; launch-week corroboration reads cant_tell; no row dropped", async () => {
      const rows = must(
        await operator
          .from("admin_sold_comp_outliers")
          .select("pokemon_card_image_id, source, corroboration, price_discovery_phase, price_discovery_day, launch_week_included")
          .eq("card_set", SET),
      ) as Array<Record<string, unknown>>;
      const by = new Map(rows.map((r) => [r.pokemon_card_image_id as string, r]));
      // Row set: every 10x comp is listed regardless of phase (the view never
      // filters on phase — the panel does).
      expect([...by.keys()].sort()).toEqual(
        [ids.pcLaunch, ids.pcPresale, ids.pcDay8, ids.pcUndated, ids.verdictLaunch, ids.obsLaunchIncl, ids.sealedLaunch].sort(),
      );
      expect(by.get(ids.pcLaunch)).toMatchObject({
        price_discovery_phase: "launch_week",
        price_discovery_day: 3,
        corroboration: "cant_tell",
        launch_week_included: null,
      });
      expect(by.get(ids.pcPresale)).toMatchObject({
        price_discovery_phase: "presale",
        price_discovery_day: -2,
        corroboration: "cant_tell",
      });
      expect(by.get(ids.pcDay8)).toMatchObject({
        price_discovery_phase: "discovery",
        price_discovery_day: 8,
        corroboration: "uncorroborated",
      });
      expect(by.get(ids.pcUndated)).toMatchObject({
        price_discovery_phase: null,
        price_discovery_day: null,
        corroboration: "uncorroborated",
      });
      expect(by.get(ids.obsLaunchIncl)).toMatchObject({
        price_discovery_phase: "discovery",
        launch_week_included: true,
        corroboration: "uncorroborated",
      });
      expect(by.get(ids.sealedLaunch)).toMatchObject({ price_discovery_phase: "launch_week", corroboration: "cant_tell" });
    });

    it("the panel's or-filter hides launch week but keeps undated rows", async () => {
      const rows = must(
        await operator
          .from("admin_sold_comp_outliers")
          .select("pokemon_card_image_id")
          .eq("card_set", SET)
          .or("price_discovery_phase.is.null,price_discovery_phase.not.in.(presale,launch_week)"),
      ) as Array<{ pokemon_card_image_id: string }>;
      expect(rows.map((r) => r.pokemon_card_image_id).sort()).toEqual(
        [ids.pcDay8, ids.pcUndated, ids.obsLaunchIncl].sort(),
      );
    });
  });

  describe("mark_pricecharting_wrong_match_bulk: launch-week skip", () => {
    let result: Record<string, any>;
    beforeAll(async () => {
      result = must(
        await operator.rpc("mark_pricecharting_wrong_match_bulk", {
          p_items: [pair(ids.pcLaunch), pair(ids.pcPresale), pair(ids.pcDay8), pair(ids.verdictLaunch)],
        }),
      ) as Record<string, any>;
    });

    it("skips presale + launch-week pairs as skipped.launch_week; processes the day-8 pair", () => {
      expect(result).toMatchObject({
        requested: 4,
        processed: 1,
        comps_deleted: 1,
        skipped: { no_comp: 0, not_pricecharting: 1, launch_week: 2 },
      });
      const reasons = (result.skipped_items as Array<Record<string, string>>)
        .map((s) => `${s.card_id}:${s.reason}:${s.phase ?? ""}`)
        .sort();
      expect(reasons).toEqual(
        [
          `${ids.pcLaunch}:launch_week:launch_week`,
          `${ids.pcPresale}:launch_week:presale`,
          // Non-PriceCharting is reported as such even in launch week (checked first).
          `${ids.verdictLaunch}:not_pricecharting:`,
        ].sort(),
      );
    });

    it("touches nothing for a skipped launch-week pair", async () => {
      for (const id of [ids.pcLaunch, ids.pcPresale]) {
        expect((await mapping(id))?.pricecharting_id).toBe(`pc-pr6-${id.slice(0, 8)}`);
        expect(await compRow(id)).toEqual({ source: "pricecharting", average_price_cents: 10_000 });
        expect(await snapCount(id)).toBe(1);
        expect(await reviewRow(id)).toBeNull();
      }
    });

    it("the day-8 pair is negative-cached and deleted as before", async () => {
      expect((await mapping(ids.pcDay8))?.pricecharting_id).toBeNull();
      expect(await compRow(ids.pcDay8)).toBeNull();
      expect(await reviewRow(ids.pcDay8)).toEqual({ verdict: "bad_data" });
    });
  });

  it("review_sold_comps_bulk does NOT skip launch week", async () => {
    const res = must(
      await operator.rpc("review_sold_comps_bulk", {
        p_items: [pair(ids.verdictLaunch)],
        p_verdict: "confirmed_correct",
      }),
    ) as Record<string, any>;
    expect(res).toMatchObject({ requested: 1, processed: 1, skipped: { no_comp: 0 } });
    expect(res.skipped).not.toHaveProperty("launch_week");
    expect(await reviewRow(ids.verdictLaunch)).toEqual({ verdict: "confirmed_correct" });
  });

  describe("due_sold_threshold_alerts", () => {
    it("still honours PR 4's pause, and the corroboration gate still bites on day 8", async () => {
      const { data, error } = await admin.rpc("due_sold_threshold_alerts");
      expect(error).toBeNull();
      const fired = new Set((data ?? []).map((r: { alert_id: string }) => r.alert_id));
      expect(fired.has(alertIds[ids.alertLaunchPc]!)).toBe(false); // paused (day 3)
      expect(fired.has(alertIds[ids.alertDay8Pc]!)).toBe(false); // uncorroborated on day 8
      expect(fired.has(alertIds[ids.alertDay8Corr]!)).toBe(true); // corroborated on day 8
    });

    it("calls the dated wrapper, with the card's release date and current_date", () => {
      const def = psql(`select pg_get_functiondef('public.due_sold_threshold_alerts()'::regprocedure);`);
      expect(def).toMatch(/sold_comp_corroboration_dated\(\s*msc\.average_price_cents, c\.tcgplayer_prices_by_finish, a\.card_type::text,\s*c\.set_release_date, current_date\s*\)/);
      // (The source comments still mention sold_comp_corroboration(); no CALL remains.)
      expect(def).not.toMatch(/public\.sold_comp_corroboration\(/);
      // PR 4's pause is still there.
      expect(def).toMatch(/not in \('presale', 'launch_week'\)/);
    });
  });
});
