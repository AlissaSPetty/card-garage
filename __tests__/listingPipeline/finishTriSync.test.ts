// Invariant #4 parity, TypeScript half: the Edge copy of
// `tcgplayerActiveFinishes()` and the frontend copy must return the same thing
// for every input. Nothing imports one from the other — they are two hand-kept
// transcriptions of the same rule — so only a test can stop them drifting.
//
//   Edge     supabase/functions/_shared/listing/tcg_finish_scope.ts
//   Frontend listing-admin/src/tcgFinishScope.ts
//
// The third copy (SQL public.tcgplayer_active_finishes) needs a database and is
// covered by __tests__/integration/finishTriSync.integration.test.ts, which
// reuses the same fixture matrix.
//
// Two copies agreeing proves nothing if both are wrong the same way, so the
// second block pins the actual contract with literal expectations.

import { tcgplayerActiveFinishes as edgeActiveFinishes } from "../../supabase/functions/_shared/listing/tcg_finish_scope";
import { tcgplayerActiveFinishes as feActiveFinishes } from "../../listing-admin/src/tcgFinishScope";

import {
  FINISH_SCOPE_CASES,
  canonical,
  cardArg,
} from "../fixtures/finishScopeCases";

describe("finish tri-sync: Edge <-> frontend parity", () => {
  it("covers the whole matrix", () => {
    // Guards against a fixture file that silently stops exporting cases —
    // an empty matrix would make every it.each below vacuously pass.
    expect(FINISH_SCOPE_CASES.length).toBeGreaterThanOrEqual(30);
  });

  it.each(FINISH_SCOPE_CASES.map((c) => [c.name, c] as const))(
    "%s — both copies agree",
    (_name, c) => {
      const card = cardArg(c);
      const edge = edgeActiveFinishes(card);
      const fe = feActiveFinishes(card);
      // Both emit canonical order already; canonical() only removes ordering
      // from the comparison so a failure reads as a real disagreement.
      expect(canonical(edge)).toEqual(canonical(fe));
      // Order itself is part of the contract (callers take `[0]` as primary).
      expect(edge).toEqual(canonical(edge));
      expect(fe).toEqual(canonical(fe));
    },
  );

  it.each(FINISH_SCOPE_CASES.map((c) => [c.name, c] as const))(
    "%s — matches the expectation recorded in the matrix",
    (_name, c) => {
      // The matrix's `expectedTs` is what the SQL side is compared against in
      // the integration test, so an unreviewed change here is a change to the
      // cross-language contract.
      expect(feActiveFinishes(cardArg(c))).toEqual(c.expectedTs);
      expect(edgeActiveFinishes(cardArg(c))).toEqual(c.expectedTs);
    },
  );
});

describe("finish tri-sync: the contract itself (frontend copy)", () => {
  const run = (
    pricesByFinish: Record<string, unknown> | null,
    legacyCents: number | null = null,
  ) =>
    feActiveFinishes({
      tcgplayer_prices_by_finish: pricesByFinish,
      tcgplayer_price_cents: legacyCents,
    });

  const p = (v: Partial<Record<"market_cents" | "low_cents" | "high_cents" | "direct_cents", number>>) => ({
    market_cents: null,
    low_cents: null,
    high_cents: null,
    direct_cents: null,
    ...v,
  });

  it("counts high_cents alone as an active finish", () => {
    expect(run({ Holofoil: p({ high_cents: 4200 }) })).toEqual(["Holo"]);
  });

  it("treats legacy card-level cents as a Normal signal", () => {
    expect(run({}, 1500)).toEqual(["Normal"]);
  });

  it("drops Normal when its primary equals Holo's", () => {
    expect(
      run({ Normal: p({ market_cents: 1000 }), Holofoil: p({ market_cents: 1000 }) }),
    ).toEqual(["Holo"]);
  });

  it("keeps both when the primaries differ", () => {
    expect(
      run({ Normal: p({ market_cents: 999 }), Holofoil: p({ market_cents: 1000 }) }),
    ).toEqual(["Normal", "Holo"]);
  });

  it("returns all three in canonical order", () => {
    expect(
      run({
        Normal: p({ market_cents: 500 }),
        Holofoil: p({ market_cents: 2500 }),
        "Reverse Holofoil": p({ market_cents: 700 }),
      }),
    ).toEqual(["Normal", "Holo", "Reverse Holo"]);
  });

  it("returns nothing for an empty prices object with no legacy cents", () => {
    expect(run({})).toEqual([]);
  });

  it("returns Normal for a null prices JSON with legacy cents", () => {
    // NOT the full three-finish set: the "TCG data hasn't arrived, don't delete
    // any comps" fallback lives in marketCompFinishesFallback(), not here. The
    // SQL copy folds it in and returns all three — see the integration test.
    expect(run(null, 1500)).toEqual(["Normal"]);
  });

  it("returns nothing for a null prices JSON with no legacy cents", () => {
    expect(run(null, null)).toEqual([]);
  });

  it("does not treat a legacy 0 as a Normal signal", () => {
    // 0 is not a real price signal: this mirrors SQL's
    // `coalesce(v_legacy, 0) != 0` (invariant #4) and the ingest side's
    // parseUsdToCents >0 convention. The TS copies read 0 as a signal until
    // 2026-08-25, when this matrix caught the disagreement.
    expect(run({}, 0)).toEqual([]);
  });
});
