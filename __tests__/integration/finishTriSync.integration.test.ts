// DB-backed integration test for invariant #4 (the "finish tri-sync"):
// `tcgplayerActiveFinishes()` exists in THREE hand-kept copies that must agree.
//
//   1. SQL      public.tcgplayer_active_finishes(uuid)
//               supabase/migrations/20260512010000_sold_comps_queue.sql:81
//   2. Edge     supabase/functions/_shared/listing/tcg_finish_scope.ts
//   3. Frontend listing-admin/src/tcgFinishScope.ts
//
// The Edge<->frontend half is pure and covered by
// __tests__/listingPipeline/finishTriSync.test.ts. What only a real Postgres
// can answer is whether the SQL transcription still means the same thing:
//
//   1. Every accepted key spelling, every price subkey (high_cents included),
//      the legacy card-level cents, and the drop-Normal-when-it-matches-Holo
//      rule behave identically to the TypeScript on the same JSON.
//   2. `->>` really returns NULL for an absent key / a JSON null, which is what
//      makes "any non-null subkey means active" the same test in both languages.
//   3. The ONE deliberate divergence — a null prices JSON — still behaves the
//      way it is documented to, on both sides (see the block at the bottom).
//
// The fixture matrix is shared with the pure test (__tests__/fixtures/
// finishScopeCases.ts) so the two languages are judged against one list of
// inputs, and only the frontend copy is imported here: the pure test already
// proves Edge === frontend, and the frontend file is dependency-free.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

import { tcgplayerActiveFinishes } from "../../listing-admin/src/tcgFinishScope";

import {
  CROSS_COMPARABLE_CASES,
  FINISH_SCOPE_CASES,
  NULL_RAW_CASES,
  canonical,
  cardArg,
  type FinishScopeCase,
} from "../fixtures/finishScopeCases";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping finishTriSync.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("finish tri-sync: SQL <-> TypeScript (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Unique per run so a leftover row from a failed run can't be read instead.
  const STAMP = Date.now();
  const MARK = `ZzFinish${STAMP}`;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const insertedProductIds: number[] = [];
  /** fixture case index -> pokemon_card_images.id */
  const cardIdByCase = new Map<number, string>();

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
    const base = 980_000_000 + (STAMP % 1_000_000);
    const rows = FINISH_SCOPE_CASES.map((c, i) => {
      const row: Record<string, unknown> = {
        tcgplayer_product_id: base + i,
        name: `${MARK} #${i}`,
        card_number: `${i + 1}/999`,
        card_set: `ZZ Finish ${STAMP}`,
        series: `ZZFINISH${STAMP}`,
      };
      // Omit the column entirely for the null-raw cases rather than sending a
      // JSON null: the whole "null prices JSON" branch turns on the column
      // being SQL NULL, and leaving it out is the only way to be certain it is
      // (jsonb would happily store the JSON scalar `null` instead). Verified
      // by the `.is(...)` check in the null-raw block below.
      if (c.pricesByFinish !== null) row.tcgplayer_prices_by_finish = c.pricesByFinish;
      if (c.legacyCents !== null) row.tcgplayer_price_cents = c.legacyCents;
      return row;
    });

    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert(rows)
      .select("id, tcgplayer_product_id");
    if (error) throw error;
    // INSERT ... RETURNING order is not guaranteed to match the input, so map
    // back through the natural key rather than by position.
    for (const r of data ?? []) {
      const productId = r.tcgplayer_product_id as number;
      insertedProductIds.push(productId);
      cardIdByCase.set(productId - base, r.id as string);
    }
    expect(cardIdByCase.size).toBe(FINISH_SCOPE_CASES.length);
  }, 60_000);

  afterAll(async () => {
    if (!admin || insertedProductIds.length === 0) return;
    await admin
      .from("pokemon_card_images")
      .delete()
      .in("tcgplayer_product_id", insertedProductIds);
  }, 60_000);

  /**
   * A `setof <enum>` comes back from PostgREST as an array — of bare scalars on
   * some versions, of one-key objects on others. Accept either; the shape is
   * PostgREST's business, the finish names are the contract.
   */
  function toFinishList(data: unknown): string[] {
    if (data == null) return [];
    const rows = Array.isArray(data) ? data : [data];
    return rows.map((row) => {
      if (typeof row === "string") return row;
      if (row && typeof row === "object") {
        const values = Object.values(row as Record<string, unknown>);
        if (values.length === 1 && typeof values[0] === "string") return values[0];
      }
      throw new Error(`Unexpected tcgplayer_active_finishes row shape: ${JSON.stringify(row)}`);
    });
  }

  /** Raw emission order, duplicates included. */
  async function sqlFinishesRaw(caseIndex: number): Promise<string[]> {
    const cardId = cardIdByCase.get(caseIndex);
    expect(cardId).toBeDefined();
    const { data, error } = await admin.rpc("tcgplayer_active_finishes", {
      p_card_id: cardId,
    });
    expect(error).toBeNull();
    return toFinishList(data);
  }

  /** Deduped + canonically ordered, the way every SQL caller consumes it. */
  async function sqlFinishes(caseIndex: number): Promise<string[]> {
    return canonical([...new Set(await sqlFinishesRaw(caseIndex))]);
  }

  const indexed = (cases: FinishScopeCase[]) =>
    cases.map((c) => [c.name, FINISH_SCOPE_CASES.indexOf(c), c] as const);

  it("has a matrix to run", () => {
    expect(CROSS_COMPARABLE_CASES.length).toBeGreaterThanOrEqual(25);
    expect(NULL_RAW_CASES.length).toBeGreaterThanOrEqual(2);
  });

  describe("non-null prices JSON — SQL must equal the TypeScript exactly", () => {
    it.each(indexed(CROSS_COMPARABLE_CASES))(
      "%s",
      async (_name, index, c) => {
        const ts = tcgplayerActiveFinishes(cardArg(c));
        const sql = await sqlFinishes(index);
        expect(sql).toEqual(canonical(ts));
        // Also pin it against the matrix's recorded expectation, so a shared
        // bug in both languages can't quietly satisfy the comparison.
        expect(sql).toEqual(canonical(c.expectedTs));
      },
    );

    it("emits each finish at most once", async () => {
      for (const c of CROSS_COMPARABLE_CASES) {
        const raw = await sqlFinishesRaw(FINISH_SCOPE_CASES.indexOf(c));
        expect(raw.length).toBe(new Set(raw).size);
      }
    });
  });

  // -----------------------------------------------------------------------
  // The ONE deliberate divergence. Asserted per side, never cross-compared.
  //
  // With `tcgplayer_prices_by_finish IS NULL` the SQL function returns the FULL
  // three-finish set regardless of the legacy price — a "TCGplayer data has not
  // arrived yet, so do not delete any comps" fallback baked into the function
  // (see its header comment and the `if v_raw is null` branch).
  //
  // The TypeScript copies keep that fallback OUTSIDE `tcgplayerActiveFinishes()`
  // — in `marketCompFinishesFallback()`, gated by `cardHasTcgPricingScope()` in
  // _shared/listing/tcg_finish_scope.ts — so the function itself returns only
  // what the card can prove: ["Normal"] when the legacy cents are set, else [].
  //
  // Same rule, different layer. Cross-comparing here would report a design
  // decision as a drift, so each side is pinned separately instead.
  // -----------------------------------------------------------------------
  describe("null prices JSON — the intended SQL/TS divergence", () => {
    it("stored SQL NULL, not the jsonb scalar null (the branch depends on it)", async () => {
      const ids = NULL_RAW_CASES.map((c) => cardIdByCase.get(FINISH_SCOPE_CASES.indexOf(c))!);
      const { data, error } = await admin
        .from("pokemon_card_images")
        .select("id")
        .in("id", ids)
        .is("tcgplayer_prices_by_finish", null);
      expect(error).toBeNull();
      expect((data ?? []).length).toBe(ids.length);
    });

    it.each(indexed(NULL_RAW_CASES))("%s — SQL returns all three finishes", async (_name, index, c) => {
      expect(await sqlFinishes(index)).toEqual(["Normal", "Holo", "Reverse Holo"]);
      expect(c.expectedSql).toEqual(["Normal", "Holo", "Reverse Holo"]);
    });

    it("frontend TS returns Normal when the legacy cents are set", () => {
      expect(
        tcgplayerActiveFinishes({
          tcgplayer_prices_by_finish: null,
          tcgplayer_price_cents: 1500,
        }),
      ).toEqual(["Normal"]);
    });

    it("frontend TS returns nothing when there is no legacy price either", () => {
      expect(
        tcgplayerActiveFinishes({
          tcgplayer_prices_by_finish: null,
          tcgplayer_price_cents: null,
        }),
      ).toEqual([]);
    });

    it("SQL emits each finish TWICE when a legacy price is present", async () => {
      // Not cosmetic: the `if coalesce(v_legacy, 0) != 0` branch emits all three
      // and then falls through to the unconditional three below it (no `return`
      // between them), so callers must dedupe. They do — e.g. the `select
      // distinct` in market_sold_enqueue_newest_release_sets()
      // (20260905000000_low_value_card_exclusion.sql:266), whose comment records
      // that an ON CONFLICT insert errors on the duplicate keys otherwise.
      // Pinned so a future edit to that branch is a conscious one.
      const withLegacy = NULL_RAW_CASES.find((c) => c.legacyCents != null)!;
      const raw = await sqlFinishesRaw(FINISH_SCOPE_CASES.indexOf(withLegacy));
      expect(raw).toEqual([
        "Normal",
        "Holo",
        "Reverse Holo",
        "Normal",
        "Holo",
        "Reverse Holo",
      ]);

      const withoutLegacy = NULL_RAW_CASES.find((c) => c.legacyCents == null)!;
      const rawNoLegacy = await sqlFinishesRaw(FINISH_SCOPE_CASES.indexOf(withoutLegacy));
      expect(rawNoLegacy).toEqual(["Normal", "Holo", "Reverse Holo"]);
    });
  });

  // Invariant #9: this is a cron/worker-only SECURITY DEFINER function, and
  // 20260822000000_revoke_definer_function_execute.sql revoked EXECUTE from
  // public/anon/authenticated. It reads a card's price columns, so it is not a
  // data leak — but it is on the revoke list, and the list is the invariant.
  describe("function posture", () => {
    it("is not callable by anon", async () => {
      const anyCardId = cardIdByCase.get(0);
      const { error } = await anon.rpc("tcgplayer_active_finishes", { p_card_id: anyCardId });
      expect(error).not.toBeNull();
    });
  });
});
