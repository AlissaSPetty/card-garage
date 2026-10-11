// DB-backed integration test for 20261080000000_bulk_outlier_review.sql
// (data-audit PR 9): the bulk outlier-review RPCs and the outlier view's
// appended filter columns.
//
// What this protects
// ------------------
//   1. The operator gate. Both RPCs are SECURITY DEFINER with a DIRECT
//      profiles.is_operator check (no is_operator() role fallback, which would
//      evaluate against the function owner). anon must not hold EXECUTE; a
//      signed-in non-operator holds it and is refused by the body.
//   2. The cap and the empty-list refusal (no partial work on refusal).
//   3. "Wrong match" for PriceCharting: negative-cache the mapping keeping the
//      audit columns, insert a NULL row for an orphan comp, delete the card's
//      PriceCharting snapshots (every finish) then the comp, and record
//      bad_data — and SKIP (not refuse) non-PriceCharting / comp-less pairs.
//   4. Bulk verdicts produce exactly what review_sold_comp() produces for the
//      same input (it is called per pair — this pins that it stays so).
//   5. A bulk confirmed_correct takes rows out of the digest's outlier_count
//      (the number outlier_growth trends). run_data_health_digest is
//      EXECUTE-revoked from every API role (invariant #9), so that half runs
//      through psql as postgres inside a transaction that is ROLLED BACK.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start  (+ apply 20261080000000)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npm run test:integration -- bulkOutlierReview
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping bulkOutlierReview.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const CAP = 200;

type Pair = { card_id: string; card_type: string };

describeIfEnabled("bulk outlier review (20261080000000, integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const STAMP = Date.now();
  const PASSWORD = "test-password-1234";
  const SET = `PR9 Bulk Review Set ${STAMP}`;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let plain: SupabaseClient;
  let operator: SupabaseClient;
  let plainId: string | null = null;
  let operatorId: string | null = null;

  // Seeded cards (all outliers against a $20 Holofoil / $10 Normal baseline).
  const ids = {
    pcLow: randomUUID(),      // PC Holo $1 (0.05x), mapping with audit columns
    pcOrphan: randomUUID(),   // PC Holo $1, NO mapping row
    pptHigh: randomUUID(),    // PPT Normal $100 (10x) — bulk confirmed_correct
    pptHigh2: randomUUID(),   // PPT Normal $100 — single review_sold_comp (control)
    browseLow: randomUUID(),  // Browse Normal $1 (0.1x) — bulk bad_data
    browseLow2: randomUUID(), // Browse Normal $1 — single bad_data (control)
    noComp: randomUUID(),     // catalog row, no comp
    dig1: randomUUID(),       // digest check (PPT high)
    dig2: randomUUID(),       // digest check (PPT high)
  };
  const allIds = Object.values(ids);

  const signUp = async (email: string): Promise<{ id: string; client: SupabaseClient }> => {
    const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error) throw error;
    const id = data.user!.id;
    const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: signInErr } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (signInErr) throw signInErr;
    return { id, client };
  };

  const must = <T,>(res: { data: T; error: unknown }): T => {
    if (res.error) throw res.error;
    return res.data;
  };

  const comp = async (cardId: string, cardType: string, source: string, cents: number) => {
    must(
      await admin.from("market_sold_comps").insert({
        pokemon_card_image_id: cardId,
        card_type: cardType,
        rss_title: `PR9 ${source}`,
        average_price_cents: cents,
        sample_size: source === "pricecharting" ? null : 40,
        source,
      }),
    );
  };
  const snap = async (cardId: string, cardType: string, source: string, cents: number) => {
    must(
      await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: cardId,
        card_type: cardType,
        average_price_cents: cents,
        sample_size: source === "pricecharting" ? null : 40,
        source,
      }),
    );
  };
  const snapCount = async (cardId: string, source: string, cardType?: string) => {
    let q = admin
      .from("market_sold_comp_snapshots")
      .select("id", { count: "exact", head: true })
      .eq("pokemon_card_image_id", cardId)
      .eq("source", source);
    if (cardType) q = q.eq("card_type", cardType);
    const { count, error } = await q;
    expect(error).toBeNull();
    return count ?? 0;
  };
  const compRow = async (cardId: string, cardType: string) =>
    must(
      await admin
        .from("market_sold_comps")
        .select("source, average_price_cents")
        .eq("pokemon_card_image_id", cardId)
        .eq("card_type", cardType)
        .maybeSingle(),
    );
  const reviewRow = async (cardId: string, cardType: string) =>
    must(
      await admin
        .from("sold_comp_reviews")
        .select("verdict, note, reviewed_average_price_cents, reviewed_source, reviewed_by")
        .eq("pokemon_card_image_id", cardId)
        .eq("card_type", cardType)
        .maybeSingle(),
    ) as Record<string, unknown> | null;
  const mapping = async (cardId: string) =>
    must(
      await admin
        .from("pokemon_card_pricecharting_id")
        .select("pricecharting_id, matched_name, console_name, card_number_mismatch, console_name_mismatch, low_confidence, search_query")
        .eq("pokemon_card_image_id", cardId)
        .maybeSingle(),
    ) as Record<string, unknown> | null;

  const cleanup = async () => {
    if (!admin) return;
    await admin.from("sold_comp_reviews").delete().in("pokemon_card_image_id", allIds);
    await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", allIds);
    await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", allIds);
    await admin.from("pokemon_card_pricecharting_id").delete().in("pokemon_card_image_id", allIds);
    await admin.from("pokemon_card_images").delete().in("id", allIds);
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    const p = await signUp(`pr9plain${STAMP}@example.com`);
    plainId = p.id;
    plain = p.client;
    const o = await signUp(`pr9op${STAMP}@example.com`);
    operatorId = o.id;
    operator = o.client;
    must(await admin.from("profiles").update({ is_operator: true }).eq("id", operatorId));

    const byFinish = {
      Holofoil: { market_cents: 2000 },
      Normal: { market_cents: 1000 },
    };
    must(
      await admin.from("pokemon_card_images").insert(
        allIds.map((id, i) => ({
          id,
          name: `PR9 Card ${i}`,
          card_number: `${900 + i}/999`,
          card_set: SET,
          series: "PR9 Series",
          rarity: "Rare",
          tcgplayer_product_id: 991_000_000 + (STAMP % 100_000) * 10 + i,
          tcgplayer_price_cents: 2000,
          tcgplayer_prices_by_finish: byFinish,
        })),
      ),
    );

    // PriceCharting, mapped (audit columns must survive the negative-cache).
    must(
      await admin.from("pokemon_card_pricecharting_id").insert({
        pokemon_card_image_id: ids.pcLow,
        pricecharting_id: "pc-pr9-1",
        search_query: "PR9 Card 0 PR9 Bulk Review Set",
        matched_name: "Wrong Printing #12",
        console_name: "Pokemon Other Set",
        card_number_mismatch: true,
        console_name_mismatch: true,
        low_confidence: false,
      }),
    );
    await comp(ids.pcLow, "Holo", "pricecharting", 100);
    await snap(ids.pcLow, "Holo", "pricecharting", 100);
    await snap(ids.pcLow, "Holo", "pricecharting", 110);
    await snap(ids.pcLow, "Normal", "pricecharting", 90); // stray other-finish PC snapshot
    await snap(ids.pcLow, "Holo", "pokemonpricetracker", 1900); // other source: survives

    await comp(ids.pcOrphan, "Holo", "pricecharting", 100);
    await snap(ids.pcOrphan, "Holo", "pricecharting", 100);

    for (const id of [ids.pptHigh, ids.pptHigh2, ids.dig1, ids.dig2]) {
      await comp(id, "Normal", "pokemonpricetracker", 10_000);
      await snap(id, "Normal", "pokemonpricetracker", 10_000);
    }
    for (const id of [ids.browseLow, ids.browseLow2]) {
      await comp(id, "Normal", "browse_estimate", 100);
      await snap(id, "Normal", "browse_estimate", 100);
      await snap(id, "Normal", "pokemonpricetracker", 950); // other source: survives
    }
  }, 60_000);

  afterAll(async () => {
    await cleanup();
    if (plainId) await admin.auth.admin.deleteUser(plainId);
    if (operatorId) await admin.auth.admin.deleteUser(operatorId);
  }, 60_000);

  const pair = (id: string, cardType: string): Pair => ({ card_id: id, card_type: cardType });

  describe("gate", () => {
    it("anon holds no EXECUTE on either RPC", async () => {
      const a = await anon.rpc("mark_pricecharting_wrong_match_bulk", { p_items: [pair(ids.pcLow, "Holo")] });
      expect(a.error?.message ?? "").toMatch(/permission denied/i);
      const b = await anon.rpc("review_sold_comps_bulk", {
        p_items: [pair(ids.pptHigh, "Normal")],
        p_verdict: "confirmed_correct",
      });
      expect(b.error?.message ?? "").toMatch(/permission denied/i);
    });

    it("a signed-in non-operator is refused by the body, and sees no outlier rows or facets", async () => {
      const a = await plain.rpc("mark_pricecharting_wrong_match_bulk", { p_items: [pair(ids.pcLow, "Holo")] });
      expect(a.error?.message ?? "").toMatch(/operator only/);
      const b = await plain.rpc("review_sold_comps_bulk", {
        p_items: [pair(ids.pptHigh, "Normal")],
        p_verdict: "bad_data",
      });
      expect(b.error?.message ?? "").toMatch(/operator only/);
      const rows = must(await plain.from("admin_sold_comp_outliers").select("pokemon_card_image_id").eq("card_set", SET));
      expect(rows).toHaveLength(0);
      const facets = must(await plain.from("admin_sold_comp_outlier_facets").select("*"));
      expect(facets).toHaveLength(0);
      // Nothing changed.
      expect(await compRow(ids.pcLow, "Holo")).not.toBeNull();
      expect(await compRow(ids.pptHigh, "Normal")).not.toBeNull();
    });

    it("anon cannot read the facets view", async () => {
      const { data, error } = await anon.from("admin_sold_comp_outlier_facets").select("*");
      expect(error != null || (data ?? []).length === 0).toBe(true);
    });
  });

  describe("cap and empty list", () => {
    it("refuses more than the cap, changing nothing", async () => {
      const items = Array.from({ length: CAP + 1 }, () => pair(ids.pptHigh, "Normal"));
      const a = await operator.rpc("review_sold_comps_bulk", { p_items: items, p_verdict: "confirmed_correct" });
      expect(a.error?.message ?? "").toMatch(/201 rows requested, the per-call cap is 200/);
      const b = await operator.rpc("mark_pricecharting_wrong_match_bulk", {
        p_items: Array.from({ length: CAP + 1 }, () => pair(ids.pcLow, "Holo")),
      });
      expect(b.error?.message ?? "").toMatch(/per-call cap is 200/);
      expect(await reviewRow(ids.pptHigh, "Normal")).toBeNull();
      expect((await mapping(ids.pcLow))?.pricecharting_id).toBe("pc-pr9-1");
    });

    it("accepts exactly the cap (duplicates collapse to distinct pairs)", async () => {
      const items = Array.from({ length: CAP }, () => pair(ids.noComp, "Normal"));
      const res = must(
        await operator.rpc("review_sold_comps_bulk", { p_items: items, p_verdict: "confirmed_correct" }),
      ) as Record<string, any>;
      expect(res.requested).toBe(1);
      expect(res.processed).toBe(0);
      expect(res.skipped.no_comp).toBe(1);
    });

    it("confirmed_correct refuses an empty list (and so does wrong match)", async () => {
      const a = await operator.rpc("review_sold_comps_bulk", { p_items: [], p_verdict: "confirmed_correct" });
      expect(a.error?.message ?? "").toMatch(/empty list/);
      const b = await operator.rpc("mark_pricecharting_wrong_match_bulk", { p_items: [] });
      expect(b.error?.message ?? "").toMatch(/empty list/);
    });

    it("refuses an invalid verdict", async () => {
      const a = await operator.rpc("review_sold_comps_bulk", {
        p_items: [pair(ids.pptHigh, "Normal")],
        p_verdict: "delete_everything",
      });
      expect(a.error?.message ?? "").toMatch(/invalid verdict/);
    });
  });

  describe("outlier view appended columns", () => {
    it("exposes card_set, side and PriceCharting flags (NULL for non-PriceCharting rows)", async () => {
      const rows = must(
        await operator
          .from("admin_sold_comp_outliers")
          .select("pokemon_card_image_id, card_type, source, side, card_set, pc_card_number_mismatch, pc_console_name_mismatch, pc_low_confidence, pc_mapping_live")
          .eq("card_set", SET),
      ) as Array<Record<string, unknown>>;
      const by = new Map(rows.map((r) => [r.pokemon_card_image_id as string, r]));
      expect(by.get(ids.pcLow)).toMatchObject({
        side: "low",
        source: "pricecharting",
        pc_card_number_mismatch: true,
        pc_console_name_mismatch: true,
        pc_low_confidence: false,
        pc_mapping_live: true,
      });
      expect(by.get(ids.pcOrphan)).toMatchObject({ side: "low", pc_mapping_live: null, pc_card_number_mismatch: null });
      expect(by.get(ids.pptHigh)).toMatchObject({ side: "high", pc_card_number_mismatch: null, pc_mapping_live: null });
      expect(by.get(ids.browseLow)).toMatchObject({ side: "low" });
      expect(by.has(ids.noComp)).toBe(false);
    });

    it("facets count the seeded set server-side", async () => {
      const facets = must(
        await operator.from("admin_sold_comp_outlier_facets").select("dimension, label, n").eq("dimension", "card_set").eq("label", SET),
      ) as Array<{ n: number }>;
      expect(facets[0]?.n).toBe(8); // every seeded card except noComp
    });
  });

  describe("wrong match (PriceCharting)", () => {
    let result: Record<string, any>;

    beforeAll(async () => {
      result = must(
        await operator.rpc("mark_pricecharting_wrong_match_bulk", {
          p_items: [
            pair(ids.pcLow, "Holo"),
            pair(ids.pcOrphan, "Holo"),
            pair(ids.pptHigh2, "Normal"), // not PriceCharting → skipped
            pair(ids.noComp, "Normal"), // no comp → skipped
          ],
        }),
      ) as Record<string, any>;
    });

    it("returns per-call counts, skipping non-PriceCharting and comp-less pairs", () => {
      expect(result).toMatchObject({
        requested: 4,
        processed: 2,
        mappings_negative_cached: 2,
        mappings_inserted: 1,
        snapshots_deleted: 4,
        comps_deleted: 2,
        skipped: { no_comp: 1, not_pricecharting: 1 },
      });
      const reasons = (result.skipped_items as Array<Record<string, string>>).map((s) => `${s.card_id}:${s.reason}`).sort();
      expect(reasons).toEqual([`${ids.noComp}:no_comp`, `${ids.pptHigh2}:not_pricecharting`].sort());
    });

    it("negative-caches the mapping and keeps the audit columns", async () => {
      expect(await mapping(ids.pcLow)).toEqual({
        pricecharting_id: null,
        matched_name: "Wrong Printing #12",
        console_name: "Pokemon Other Set",
        card_number_mismatch: true,
        console_name_mismatch: true,
        low_confidence: false,
        search_query: "PR9 Card 0 PR9 Bulk Review Set",
      });
    });

    it("inserts a NULL mapping row for an orphan comp", async () => {
      const m = await mapping(ids.pcOrphan);
      expect(m).not.toBeNull();
      expect(m?.pricecharting_id).toBeNull();
    });

    it("deletes every PriceCharting snapshot of the card, then the comp; other sources survive", async () => {
      expect(await snapCount(ids.pcLow, "pricecharting")).toBe(0);
      expect(await snapCount(ids.pcOrphan, "pricecharting")).toBe(0);
      expect(await snapCount(ids.pcLow, "pokemonpricetracker")).toBe(1);
      expect(await compRow(ids.pcLow, "Holo")).toBeNull();
      expect(await compRow(ids.pcOrphan, "Holo")).toBeNull();
    });

    it("records bad_data with review_sold_comp's pin, source and reviewer", async () => {
      expect(await reviewRow(ids.pcLow, "Holo")).toEqual({
        verdict: "bad_data",
        note: "wrong match: PriceCharting mapping negative-cached",
        reviewed_average_price_cents: 100,
        reviewed_source: "pricecharting",
        reviewed_by: operatorId,
      });
    });

    it("leaves the skipped non-PriceCharting comp untouched", async () => {
      expect(await compRow(ids.pptHigh2, "Normal")).toEqual({ source: "pokemonpricetracker", average_price_cents: 10_000 });
      expect(await reviewRow(ids.pptHigh2, "Normal")).toBeNull();
      expect(await mapping(ids.pptHigh2)).toBeNull();
    });
  });

  describe("bulk verdicts match review_sold_comp", () => {
    it("confirmed_correct: same review row as a single review_sold_comp, comp kept, row acknowledged", async () => {
      must(
        await operator.rpc("review_sold_comp", {
          p_card_id: ids.pptHigh2,
          p_card_type: "Normal",
          p_verdict: "confirmed_correct",
          p_note: "pr9",
        }),
      );
      const res = must(
        await operator.rpc("review_sold_comps_bulk", {
          p_items: [pair(ids.pptHigh, "Normal")],
          p_verdict: "confirmed_correct",
          p_note: "pr9",
        }),
      ) as Record<string, any>;
      expect(res).toMatchObject({ verdict: "confirmed_correct", requested: 1, processed: 1 });

      const bulk = await reviewRow(ids.pptHigh, "Normal");
      const single = await reviewRow(ids.pptHigh2, "Normal");
      expect(bulk).toEqual(single);
      expect(bulk).toEqual({
        verdict: "confirmed_correct",
        note: "pr9",
        reviewed_average_price_cents: 10_000,
        reviewed_source: "pokemonpricetracker",
        reviewed_by: operatorId,
      });
      expect(await compRow(ids.pptHigh, "Normal")).not.toBeNull();
      const row = must(
        await operator
          .from("admin_sold_comp_outliers")
          .select("review_verdict")
          .eq("pokemon_card_image_id", ids.pptHigh)
          .maybeSingle(),
      ) as { review_verdict: string } | null;
      expect(row?.review_verdict).toBe("confirmed_correct");
    });

    it("bad_data: deletes the comp + same-source same-finish snapshots exactly as review_sold_comp does", async () => {
      must(
        await operator.rpc("review_sold_comp", { p_card_id: ids.browseLow2, p_card_type: "Normal", p_verdict: "bad_data" }),
      );
      must(
        await operator.rpc("review_sold_comps_bulk", { p_items: [pair(ids.browseLow, "Normal")], p_verdict: "bad_data" }),
      );
      for (const id of [ids.browseLow, ids.browseLow2]) {
        expect(await compRow(id, "Normal")).toBeNull();
        expect(await snapCount(id, "browse_estimate")).toBe(0);
        expect(await snapCount(id, "pokemonpricetracker")).toBe(1);
      }
      expect(await reviewRow(ids.browseLow, "Normal")).toEqual(await reviewRow(ids.browseLow2, "Normal"));
    });
  });

  it("a bulk confirmed_correct takes rows out of the digest's outlier_count (rolled back)", () => {
    const claims = JSON.stringify({ sub: operatorId, role: "authenticated" });
    const items = JSON.stringify([pair(ids.dig1, "Normal"), pair(ids.dig2, "Normal")]);
    const sql = `
begin;
select 'BEFORE:' || (public.run_data_health_digest(false) -> 'metrics')::text;
select set_config('request.jwt.claims', '${claims}', true);
select 'BULK:' || public.review_sold_comps_bulk('${items}'::jsonb, 'confirmed_correct')::text;
select set_config('request.jwt.claims', '', true);
select 'AFTER:' || (public.run_data_health_digest(false) -> 'metrics')::text;
rollback;
`;
    const res = spawnSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8" },
    );
    if (res.status !== 0) throw new Error(`psql failed:\n${res.stderr}\n${res.stdout}`);
    const grab = (tag: string) => {
      const line = res.stdout.split("\n").find((l) => l.startsWith(`${tag}:`));
      if (!line) throw new Error(`no ${tag} line:\n${res.stdout}`);
      return JSON.parse(line.slice(tag.length + 1));
    };
    const before = grab("BEFORE");
    const after = grab("AFTER");
    expect(grab("BULK")).toMatchObject({ processed: 2 });
    expect(before.outlier_count - after.outlier_count).toBe(2);
    expect(after.outliers_acknowledged - before.outliers_acknowledged).toBe(2);
  }, 120_000);
});
