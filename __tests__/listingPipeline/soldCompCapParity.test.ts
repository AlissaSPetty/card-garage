// Parity for the portfolio-blend cap predicate: the portfolio-snapshot Edge
// Function caps with its own copy, and the daily value-history chart only
// describes the live /collection total while that copy agrees with the
// frontend one. Nothing imports one from the other, so only a test can stop
// them drifting.
//
//   Edge     supabase/functions/_shared/listing/sold_comp_cap.ts
//   Frontend listing-admin/src/soldCompSource.ts
//
// (Successor of pptCheapInflatedParity.test.ts — the cheap-inflated PPT rule
// was retired 2026-12-01, leaving the asking cap.)

import * as edge from "../../supabase/functions/_shared/listing/sold_comp_cap";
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
const COMPS = [null, 0, 999, 1000, 2001, 50000, Number.NaN];
const BASELINES = [null, undefined, -1, 0, 1000, 4999, 5000, 25000];

describe("portfolio-blend cap: Edge <-> frontend parity", () => {
  it("agrees on soldCompCappedAtTcg across the matrix", () => {
    for (const s of SOURCES) {
      for (const c of COMPS) {
        for (const b of BASELINES) {
          expect([s, c, b, edge.soldCompCappedAtTcg(s, c, b)]).toEqual([
            s,
            c,
            b,
            fe.soldCompCappedAtTcg(s, c, b),
          ]);
        }
      }
    }
  });

  it("agrees on isAskingSource", () => {
    for (const s of SOURCES) expect(edge.isAskingSource(s)).toBe(fe.isAskingSource(s));
  });

  it("pins the contract (both copies wrong the same way would pass parity)", () => {
    expect(edge.soldCompCappedAtTcg("browse_estimate", 1000, 5000)).toBe(true);
    expect(edge.soldCompCappedAtTcg("browse_estimate", 50000, 1000)).toBe(true);
    // The retired cheap-inflated PPT case does not cap.
    expect(edge.soldCompCappedAtTcg("pokemonpricetracker", 2500, 1000)).toBe(false);
    expect(edge.soldCompCappedAtTcg("pricecharting", 5000, 1000)).toBe(false);
    expect(edge.soldCompCappedAtTcg(null, 5000, 1000)).toBe(false);
  });
});
