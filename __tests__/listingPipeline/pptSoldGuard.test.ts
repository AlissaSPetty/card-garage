import {
  pptSoldAcceptable,
  tcgBaselineSelfConsistent,
} from "../../supabase/functions/_shared/listing/ppt_sold_guard";
import { tcgFinishBaselineForFinish } from "../../supabase/functions/_shared/listing/tcg_finish_scope";

// pptSoldAcceptable() was written for PPT's ungraded sold values. PPT left the
// sold chain on 2026-11-30 (graded-only upstream since 2026-10-14); the guard
// stays because the observed leg (tryObservedSoldFallback) still calls it.
// The PPT-era fixtures below are kept — they are why the guard is shaped this
// way, and the logic is source-agnostic.

// Real rows from the 2026-07-08 admin_sold_comp_outliers audit.
const LUGIA = { marketCents: 50000, lowCents: 230000, highCents: 1000188 }; // market < own low
const PIKACHU_VMAX = { marketCents: 67500, lowCents: 49999, highCents: 50000 }; // market > own high
const GENGAR_HOLO = { marketCents: 16000, lowCents: 18600, highCents: 185278 }; // market < own low
const BIDOOF = { marketCents: 50303, lowCents: 79999, highCents: 110000 }; // market < own low

describe("tcgBaselineSelfConsistent", () => {
  it("accepts a market price inside its own listing range", () => {
    expect(tcgBaselineSelfConsistent({ marketCents: 100, lowCents: 80, highCents: 200 }))
      .toBe(true);
  });

  it("rejects market outside its own low..high (the broken-baseline pattern)", () => {
    expect(tcgBaselineSelfConsistent(LUGIA)).toBe(false);
    expect(tcgBaselineSelfConsistent(PIKACHU_VMAX)).toBe(false);
  });

  it("treats missing low/high as unconstrained", () => {
    expect(tcgBaselineSelfConsistent({ marketCents: 100, lowCents: null, highCents: null }))
      .toBe(true);
    expect(tcgBaselineSelfConsistent({ marketCents: 100, lowCents: null, highCents: 50 }))
      .toBe(false);
  });

  it("rejects a missing or non-positive market price", () => {
    expect(tcgBaselineSelfConsistent(null)).toBe(false);
    expect(tcgBaselineSelfConsistent({ marketCents: null, lowCents: 80, highCents: 200 }))
      .toBe(false);
    expect(tcgBaselineSelfConsistent({ marketCents: 0, lowCents: null, highCents: null }))
      .toBe(false);
  });
});

describe("pptSoldAcceptable", () => {
  it("rejects out-of-band values against a self-consistent baseline", () => {
    // The Bidoof pattern with a trustworthy baseline: graded sales
    // contaminating PPT's ungraded aggregate.
    const baseline = { marketCents: 20000, lowCents: 15000, highCents: 30000 };
    expect(pptSoldAcceptable(310000, 4, baseline)).toBe(false); // 15.5x
    expect(pptSoldAcceptable(200, 4, baseline)).toBe(false); // 0.01x
  });

  it("accepts in-band values (bounds inclusive, same as sold_comp_ratio_ok)", () => {
    const baseline = { marketCents: 10000, lowCents: 8000, highCents: 20000 };
    expect(pptSoldAcceptable(10000, 6, baseline)).toBe(true);
    expect(pptSoldAcceptable(40000, 6, baseline)).toBe(true); // 4.0x inclusive
    expect(pptSoldAcceptable(2500, 6, baseline)).toBe(true); // 0.25x inclusive
  });

  it("does NOT reject against a self-contradictory baseline — PPT may be the correct number", () => {
    // Lugia 149/147: PPT $4,392 vs TCG market $500 whose own low is $2,300.
    expect(pptSoldAcceptable(439235, 10, LUGIA)).toBe(true);
    // Pikachu VMAX 044/185: PPT $48 vs TCG market $675 above its own high $500.
    expect(pptSoldAcceptable(4822, 9, PIKACHU_VMAX)).toBe(true);
    // Gengar 011/110 Holo: PPT $798 vs TCG market $160 below its own low $186.
    expect(pptSoldAcceptable(79766, 6, GENGAR_HOLO)).toBe(true);
    // Bidoof's baseline is unfortunately also inconsistent, so its bad value
    // passes the write guard — it stays visible in the outliers panel instead.
    expect(pptSoldAcceptable(310000, 4, BIDOOF)).toBe(true);
  });

  it("accepts when there is no baseline at all (nothing to judge)", () => {
    expect(pptSoldAcceptable(1_000_000, 1, null)).toBe(true);
  });

  it("rejects invalid averages and empty samples regardless of baseline", () => {
    expect(pptSoldAcceptable(null, 5, null)).toBe(false);
    expect(pptSoldAcceptable(0, 5, null)).toBe(false);
    expect(pptSoldAcceptable(Number.NaN, 5, null)).toBe(false);
    expect(pptSoldAcceptable(1000, 0, null)).toBe(false);
  });
});

describe("pptSoldAcceptable — card-level fallback (numberless promo/energy)", () => {
  // The finish has no per-finish TCG detail (baseline null), but the card is
  // priced. Judge against the card-level price so a contaminated PPT aggregate
  // can't accumulate unjudged — the hole the sub-$25 energy/promo outliers used.
  it("rejects a contaminated aggregate against the card-level price", () => {
    // Fire Energy (2017 Unnumbered): PPT $1,125 vs card-level $3.50 (321x).
    expect(pptSoldAcceptable(112500, 1, null, 350)).toBe(false);
    // Moderate contamination the loose ceiling misses but the band catches.
    expect(pptSoldAcceptable(2000, 1, null, 350)).toBe(false); // 5.7x
    // Fire Energy (2006-2007 League): PPT $2,000 vs card-level $19.19 (104x).
    expect(pptSoldAcceptable(200000, 3, null, 1919)).toBe(false);
  });

  it("accepts an in-band value against the card-level price", () => {
    expect(pptSoldAcceptable(400, 1, null, 350)).toBe(true); // 1.14x
    expect(pptSoldAcceptable(1400, 4, null, 350)).toBe(true); // 4.0x inclusive
  });

  it("still accepts when neither a baseline nor a card-level price exists", () => {
    expect(pptSoldAcceptable(1_000_000, 1, null, null)).toBe(true);
  });
});

describe("pptSoldAcceptable — absolute contamination ceiling", () => {
  it("rejects gross contamination even against a self-contradictory baseline", () => {
    // A self-inconsistent baseline normally exempts (TCG's own number is
    // suspect), but a value >12x the most generous baseline signal is
    // contamination regardless. LUGIA's highest signal is its high ($10,001).
    expect(pptSoldAcceptable(20_000_000, 10, LUGIA)).toBe(false);
  });

  it("does NOT fire on the legit broken-baseline cases the exemption protects", () => {
    // Lugia: PPT $4,392 — well under the 12x ceiling; still accepted.
    expect(pptSoldAcceptable(439235, 10, LUGIA)).toBe(true);
    // Bidoof: PPT $3,100 at ~2.8x its own high — the outliers-panel judgment
    // call the exemption keeps visible.
    expect(pptSoldAcceptable(310000, 4, BIDOOF)).toBe(true);
  });
});

describe("tcgFinishBaselineForFinish", () => {
  const card = {
    tcgplayer_prices_by_finish: {
      Holofoil: { market_cents: 16000, low_cents: 18600, high_cents: 185278 },
      "Reverse Holofoil": { market_cents: 159999, low_cents: 249998, high_cents: 249999 },
    },
    tcgplayer_price_cents: 16000,
  };

  it("returns the finish's market/low/high from the subtype JSON", () => {
    expect(tcgFinishBaselineForFinish(card, "Holo")).toEqual({
      marketCents: 16000,
      lowCents: 18600,
      highCents: 185278,
    });
    expect(tcgFinishBaselineForFinish(card, "Reverse Holo")).toEqual({
      marketCents: 159999,
      lowCents: 249998,
      highCents: 249999,
    });
  });

  it("falls back to legacy card-level cents for Normal (no low/high)", () => {
    expect(tcgFinishBaselineForFinish(card, "Normal")).toEqual({
      marketCents: 16000,
      lowCents: null,
      highCents: null,
    });
  });

  it("returns null when the finish has no price signal", () => {
    expect(
      tcgFinishBaselineForFinish({ tcgplayer_prices_by_finish: {} }, "Holo"),
    ).toBeNull();
  });
});
