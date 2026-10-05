// Parity for the cheap-inflated PPT rule (DATA_AUDIT_FIX_PLAN.md PR 2): the
// portfolio-snapshot Edge Function caps with its own copy, and the daily
// value-history chart only describes the live /collection total while that
// copy agrees with the frontend one. Nothing imports one from the other, so
// only a test can stop them drifting.
//
//   Edge     supabase/functions/_shared/listing/ppt_cheap_inflated.ts
//   Frontend listing-admin/src/soldCompSource.ts
//
// The SQL copy (public.ppt_cheap_inflated, 20261074000000) needs a database and
// is pinned against the same edges by
// __tests__/integration/pptCheapInflatedAlerts.integration.test.ts.

import * as edge from "../../supabase/functions/_shared/listing/ppt_cheap_inflated";
import * as fe from "../../listing-admin/src/soldCompSource";

const SOURCES = [
  "pokemonpricetracker",
  "pokemonpricetracker_history",
  "pricecharting",
  "observed",
  "browse_estimate",
  "finding_api",
  "legacy",
  null,
  undefined,
];
const COMPS = [null, 0, 999, 1000, 1999, 2000, 2001, 9998, 9999, 10000, 10001, 50000, Number.NaN];
const BASELINES = [null, undefined, -1, 0, 1, 999, 1000, 4999, 5000, 5001, 25000];

describe("cheap-inflated PPT rule: Edge <-> frontend parity", () => {
  it("shares the constants", () => {
    expect(edge.PPT_CHEAP_LINE_CENTS).toBe(fe.PPT_CHEAP_LINE_CENTS);
    expect(edge.PPT_CHEAP_MAX_RATIO).toBe(fe.PPT_CHEAP_MAX_RATIO);
    // Pinned literally too, so a change to both copies still has to touch a test.
    expect(edge.PPT_CHEAP_LINE_CENTS).toBe(5000);
    expect(edge.PPT_CHEAP_MAX_RATIO).toBe(2);
  });

  it("agrees on pptCheapInflated and soldCompCappedAtTcg across the matrix", () => {
    let fired = 0;
    for (const s of SOURCES) {
      for (const c of COMPS) {
        for (const b of BASELINES) {
          const a = edge.pptCheapInflated(s, c, b);
          expect([s, c, b, a]).toEqual([s, c, b, fe.pptCheapInflated(s, c, b)]);
          expect(edge.soldCompCappedAtTcg(s, c, b)).toBe(fe.soldCompCappedAtTcg(s, c, b));
          if (a) fired += 1;
        }
      }
    }
    // Guard against a matrix that vacuously agrees because nothing fires.
    expect(fired).toBeGreaterThan(10);
  });

  it("agrees on isAskingSource", () => {
    for (const s of SOURCES) expect(edge.isAskingSource(s)).toBe(fe.isAskingSource(s));
  });

  it("pins the contract at the edges (both copies wrong the same way would pass parity)", () => {
    expect(edge.pptCheapInflated("pokemonpricetracker", 2001, 1000)).toBe(true);
    expect(edge.pptCheapInflated("pokemonpricetracker", 2000, 1000)).toBe(false); // exactly 2.0x
    expect(edge.pptCheapInflated("pokemonpricetracker", 20000, 5000)).toBe(false); // exactly $50
    expect(edge.pptCheapInflated("pokemonpricetracker", 20000, 4999)).toBe(true);
    expect(edge.pptCheapInflated("pokemonpricetracker", 5000, null)).toBe(false); // no baseline
    expect(edge.pptCheapInflated("pricecharting", 5000, 1000)).toBe(false);
  });
});
