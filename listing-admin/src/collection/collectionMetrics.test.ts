import { describe, expect, it } from "vitest";
import type { PortfolioLine } from "../usePortfolioValuation";
import { PRICE_DISCOVERY_SINGLES_DAYS, PRICE_DISCOVERY_SEALED_DAYS } from "../priceDiscovery";
import {
  CONFIDENCE_STALE_DAYS,
  confidenceBandFor,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  groupHoldings,
  holdingGrowthPct,
  historyForScope,
  isBaseSetNumber,
  netTodayCents,
  setCompletion,
  setChecklistKey,
  sliceToRange,
  tcgMarketBackedBasis,
  topMovers,
  type ValuePoint,
} from "./collectionMetrics";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-07-26T12:00:00Z");

function iso(daysAgo: number): string {
  return new Date(NOW - daysAgo * DAY_MS).toISOString();
}

function line(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return {
    cardId: "card-1",
    cardType: "Holo",
    quantity: 1,
    name: "Charizard",
    imageUrl: null,
    cardNumber: "004/102",
    cardSet: "Base Set",
    series: "Base",
    rarity: "Holo Rare",
    // Default: a settled set — launch-window cases set this explicitly.
    setReleaseDate: null,
    isSealed: false,
    tcgUnitCents: 10000,
    // The overwhelmingly common real case: TCGplayer publishes a market
    // (sold-derived) price for the finish. Cases that need an asking fallback
    // or no TCG price at all override it.
    tcgBasis: "market" as const,
    soldUnitCents: 12000,
    unitValueCents: 12000,
    lineTotalCents: 12000,
    soldMissing: false,
    deltaCents: null,
    soldTrust: null,
    costBasisUnitCents: null,
    costBasisTotalCents: null,
    unrealizedPnlCents: null,
    valueAtAddUnitCents: null,
    valueAtAddQuantity: 0,
    acquiredAt: null,
    ...over,
  };
}

/** A high-trust, freshly-checked sold comp — the "real" confidence band. */
function realTrust(over: Partial<NonNullable<PortfolioLine["soldTrust"]>> = {}) {
  return {
    source: "observed",
    confidence: 0.95,
    sampleSize: 12,
    updatedAt: iso(1),
    checkedAt: iso(1),
    ...over,
  };
}

describe("formatting", () => {
  it("renders whole dollars with thousands separators and a minus glyph", () => {
    expect(fmtDollars(741_200)).toBe("$7,412");
    expect(fmtDollars(-4_100)).toBe("−$41");
    expect(fmtDollars(null)).toBe("—");
  });

  it("distinguishes a zero delta from a missing one", () => {
    expect(fmtDeltaDollars(0)).toBe("$0");
    expect(fmtDeltaDollars(null)).toBe("—");
    expect(fmtDeltaDollars(61_200)).toBe("+$612");
    expect(fmtDeltaDollars(-1_100)).toBe("−$11");
  });

  it("formats percentages with an explicit sign", () => {
    expect(fmtPct(9)).toBe("+9.0%");
    expect(fmtPct(-13.24)).toBe("−13.2%");
    expect(fmtPct(0)).toBe("0.0%");
    expect(fmtPct(null)).toBe("—");
  });
});

describe("value confidence", () => {
  it("counts a fresh high-trust comp as real", () => {
    expect(confidenceBandFor(line({ soldTrust: realTrust() }), NOW)).toBe("real");
  });

  it("counts a holding with no sold comp but a TCG market price as market", () => {
    // The bulk of the catalog. It is a real TCGplayer sales average, so filing
    // it as guesswork told a normal collector their portfolio was made up.
    expect(confidenceBandFor(line({ soldTrust: null }), NOW)).toBe("market");
  });

  it("counts a TCG asking fallback with no comp as estimated, not market", () => {
    expect(confidenceBandFor(line({ soldTrust: null, tcgBasis: "low" }), NOW)).toBe("estimated");
    expect(confidenceBandFor(line({ soldTrust: null, tcgBasis: "direct" }), NOW)).toBe(
      "estimated",
    );
  });

  it("counts a holding with no TCG price at all as estimated", () => {
    expect(
      confidenceBandFor(line({ soldTrust: null, tcgUnitCents: null, tcgBasis: null }), NOW),
    ).toBe("estimated");
  });

  it("bands a launch-window single as price-discovery, NOT market", () => {
    // The inversion this band exists to fix: a presale row has a real
    // market_cents, so it used to land on "market" — the most trustworthy
    // label on the most-wrong number in the portfolio.
    const launch = line({
      soldTrust: null,
      setReleaseDate: iso(3).slice(0, 10),
    });
    expect(confidenceBandFor(launch, NOW)).toBe("price-discovery");
  });

  it("returns the same card to its previous band once the window has passed", () => {
    expect(
      confidenceBandFor(
        line({ soldTrust: null, setReleaseDate: iso(PRICE_DISCOVERY_SINGLES_DAYS + 1).slice(0, 10) }),
        NOW,
      ),
    ).toBe("market");
  });

  it("flags an unreleased (preorder) set too", () => {
    expect(
      confidenceBandFor(line({ soldTrust: null, setReleaseDate: iso(-10).slice(0, 10) }), NOW),
    ).toBe("price-discovery");
  });

  it("supersedes the estimated band for a launch-window asking price", () => {
    expect(
      confidenceBandFor(
        line({ soldTrust: null, tcgBasis: "low", setReleaseDate: iso(3).slice(0, 10) }),
        NOW,
      ),
    ).toBe("price-discovery");
  });

  it("bands SEALED product too, on the 45-day window (no longer exempt)", () => {
    // Re-measured 2026-12-01 at 1.5–1.8x at day 0 — the 1.01x figure that used
    // to exempt sealed was n=1, measured inside the launch-window price freeze.
    expect(
      confidenceBandFor(
        line({ soldTrust: null, isSealed: true, setReleaseDate: iso(3).slice(0, 10) }),
        NOW,
      ),
    ).toBe("price-discovery");
    // Past the 45-day sealed window — settles sooner than a single would.
    expect(
      confidenceBandFor(
        line({ soldTrust: null, isSealed: true, setReleaseDate: iso(PRICE_DISCOVERY_SEALED_DAYS + 1).slice(0, 10) }),
        NOW,
      ),
    ).toBe("market");
  });

  it("does not downgrade a real sold comp that is the number on screen", () => {
    // A launch-window card with a genuine eBay sale above the TCG price is
    // showing that sale, not the presale price.
    expect(
      confidenceBandFor(
        line({
          soldUnitCents: 20000,
          tcgUnitCents: 10000,
          soldTrust: realTrust(),
          setReleaseDate: iso(3).slice(0, 10),
        }),
        NOW,
      ),
    ).toBe("real");
  });

  it("leaves a graded slab on its own band", () => {
    // Graded is priced off graded_card_sold_summaries, not the TCG price.
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "graded",
      gradedTrust: { saleCount: 9, updatedAt: iso(1) },
      setReleaseDate: iso(3).slice(0, 10),
    });
    expect(confidenceBandFor(graded, NOW)).toBe("real");
  });

  it("treats the card-level legacy scalar as market-backed, since its basis is unknown rather than asking", () => {
    expect(confidenceBandFor(line({ soldTrust: null, tcgBasis: "legacy" }), NOW)).toBe("market");
    expect(tcgMarketBackedBasis("legacy")).toBe(true);
    expect(tcgMarketBackedBasis("low")).toBe(false);
    expect(tcgMarketBackedBasis(null)).toBe(false);
  });

  it("counts a fresh asking comp as market, because it is capped at the TCG price", () => {
    // blendUnitValueCents caps an asking source at TCG, so the number on screen
    // IS the TCG market price — not the asking value.
    const trust = realTrust({ source: "browse_estimate", confidence: null });
    expect(
      confidenceBandFor(
        line({ soldTrust: trust, soldUnitCents: 40_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("market");
  });

  it("counts an asking comp with no TCG price to cap it as estimated", () => {
    const trust = realTrust({ source: "browse_estimate", confidence: null });
    expect(
      confidenceBandFor(
        line({ soldTrust: trust, soldUnitCents: 40_000, tcgUnitCents: null, tcgBasis: null }),
        NOW,
      ),
    ).toBe("estimated");
  });

  it("no longer caps a PPT comp over 2x a cheap TCG price (rule retired 2026-12-01)", () => {
    // TCG $10, PPT $25: the cheap-inflated cap is gone, so the medium-tier
    // comp drives the value → estimated.
    const trust = realTrust({ source: "pokemonpricetracker", confidence: null, sampleSize: 204 });
    expect(
      confidenceBandFor(
        line({ soldTrust: trust, soldUnitCents: 2_500, tcgUnitCents: 1_000 }),
        NOW,
      ),
    ).toBe("estimated");
  });

  it("never bands an uncorroborated non-observed real-sold comp as real", () => {
    // finding_api (legacy real eBay sold, High by source): "real" on its own…
    const ok = realTrust({ source: "finding_api", confidence: null, corroboration: "corroborated" });
    expect(
      confidenceBandFor(line({ soldTrust: ok, soldUnitCents: 12_000, tcgUnitCents: 10_000 }), NOW),
    ).toBe("real");
    // …but disagreeing with the finish's TCG market makes it Low: it drives
    // the value, so the line reads estimated.
    const bad = realTrust({
      source: "finding_api",
      confidence: null,
      corroboration: "uncorroborated",
      corroborationMarketCents: 4_000,
    });
    expect(
      confidenceBandFor(line({ soldTrust: bad, soldUnitCents: 12_000, tcgUnitCents: 4_000 }), NOW),
    ).toBe("estimated");
    // Below the TCG price it is not the number on screen → market.
    expect(
      confidenceBandFor(line({ soldTrust: bad, soldUnitCents: 1_000, tcgUnitCents: 4_000 }), NOW),
    ).toBe("market");
    // near / can't-tell leave the tier alone.
    for (const corroboration of ["near", "cant_tell"] as const) {
      const t = realTrust({ source: "finding_api", confidence: null, corroboration });
      expect(
        confidenceBandFor(line({ soldTrust: t, soldUnitCents: 12_000, tcgUnitCents: 10_000 }), NOW),
      ).toBe("real");
    }
  });

  it("counts a medium-trust comp sitting UNDER the TCG price as market", () => {
    // PPT is medium tier by source; below TCG it is not the number on screen.
    const trust = realTrust({ source: "pokemonpricetracker", confidence: null });
    expect(
      confidenceBandFor(
        line({ soldTrust: trust, soldUnitCents: 8_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("market");
  });

  it("counts a medium-trust comp that DRIVES the value as estimated", () => {
    const trust = realTrust({ source: "pokemonpricetracker", confidence: null });
    expect(
      confidenceBandFor(
        line({ soldTrust: trust, soldUnitCents: 14_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("estimated");
  });

  it("keeps a high-trust real sold comp in the real band even when TCG is higher", () => {
    expect(
      confidenceBandFor(
        line({ soldTrust: realTrust(), soldUnitCents: 8_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("real");
  });

  it("counts a graded holding valued at its raw floor as estimated", () => {
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "raw_estimate",
      soldTrust: realTrust(),
    });
    expect(confidenceBandFor(graded, NOW)).toBe("estimated");
  });

  it("counts a graded slab with a fresh, well-sampled summary as real", () => {
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "graded",
      soldTrust: null,
      gradedTrust: { saleCount: 8, updatedAt: iso(2) },
    });
    expect(confidenceBandFor(graded, NOW)).toBe("real");
  });

  it("counts a graded summary with too few sales as estimated, not real", () => {
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "graded",
      gradedTrust: { saleCount: 2, updatedAt: iso(1) },
    });
    expect(confidenceBandFor(graded, NOW)).toBe("estimated");
  });

  it("counts an old graded summary as stale", () => {
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "graded",
      gradedTrust: { saleCount: 8, updatedAt: iso(CONFIDENCE_STALE_DAYS + 3) },
    });
    expect(confidenceBandFor(graded, NOW)).toBe("stale");
  });

  it("counts a graded line marked 'graded' but carrying no trust as estimated", () => {
    const graded = line({
      gradingCompany: "PSA",
      grade: "10",
      valueBasis: "graded",
      gradedTrust: null,
    });
    expect(confidenceBandFor(graded, NOW)).toBe("estimated");
  });

  it("calls an old high-trust comp stale, not real, when it is the number on screen", () => {
    const old = realTrust({
      updatedAt: iso(CONFIDENCE_STALE_DAYS + 5),
      checkedAt: iso(CONFIDENCE_STALE_DAYS + 5),
    });
    expect(
      confidenceBandFor(
        line({ soldTrust: old, soldUnitCents: 14_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("stale");
  });

  it("does NOT call a holding stale when a fresh TCG market price is what backs the value", () => {
    // The old comp sits under a nightly-synced TCG market price, so the
    // displayed number is not the stale one.
    const old = realTrust({
      updatedAt: iso(CONFIDENCE_STALE_DAYS + 5),
      checkedAt: iso(CONFIDENCE_STALE_DAYS + 5),
    });
    expect(
      confidenceBandFor(
        line({ soldTrust: old, soldUnitCents: 8_000, tcgUnitCents: 10_000 }),
        NOW,
      ),
    ).toBe("market");
  });

  it("measures freshness off checkedAt, so a verified-empty recheck is not stale", () => {
    // The value is old but we looked yesterday — the repo-wide freshness rule.
    const rechecked = realTrust({ updatedAt: iso(60), checkedAt: iso(1) });
    expect(confidenceBandFor(line({ soldTrust: rechecked }), NOW)).not.toBe("stale");
  });
});

describe("hero series", () => {
  const points: ValuePoint[] = Array.from({ length: 120 }, (_, i) => ({
    date: new Date(NOW - (119 - i) * DAY_MS).toISOString().slice(0, 10),
    totalCents: 600_000 + i * 1_000,
    rawCents: 500_000 + i * 800,
    gradedCents: 100_000 + i * 200,
  }));

  it("slices to the selected window, day one included", () => {
    expect(sliceToRange(points, "30D", NOW)).toHaveLength(31);
    expect(sliceToRange(points, "60D", NOW)).toHaveLength(61);
    expect(sliceToRange(points, "90D", NOW)).toHaveLength(91);
    expect(sliceToRange(points, "1Y", NOW)).toHaveLength(120);
  });
});

describe("holdingGrowthPct", () => {
  it("measures the unit value against the unit value at add", () => {
    expect(
      holdingGrowthPct(
        line({ quantity: 1, unitValueCents: 1_250, valueAtAddUnitCents: 1_000, valueAtAddQuantity: 1 }),
      ),
    ).toBeCloseTo(25);
  });

  it("is null without a value at add, whatever the cost basis says", () => {
    expect(
      holdingGrowthPct(line({ unitValueCents: 1_250, costBasisUnitCents: 400 })),
    ).toBeNull();
  });
});

describe("isBaseSetNumber", () => {
  it("reads the printed fraction to separate secrets from the base set", () => {
    expect(isBaseSetNumber("132/191")).toBe(true);
    expect(isBaseSetNumber("238/191")).toBe(false);
    expect(isBaseSetNumber("191/191")).toBe(true);
  });

  it("treats an un-denominated number as base rather than shrinking the set", () => {
    expect(isBaseSetNumber("161")).toBe(true);
    expect(isBaseSetNumber("SWSH284")).toBe(true);
    expect(isBaseSetNumber(null)).toBe(true);
  });
});

describe("setCompletion", () => {
  const catalog = [
    { cardNumber: "001/191" },
    { cardNumber: "100/191" },
    { cardNumber: "191/191" },
    { cardNumber: "238/191" },
    { cardNumber: "245/191" },
  ];

  it("moves numerator and denominator together when the mode flips", () => {
    const owned = new Set(["001/191", "238/191"]);
    const base = setCompletion("Surging Sparks", catalog, owned, "base");
    const art = setCompletion("Surging Sparks", catalog, owned, "art");
    expect(base.owned).toBe(1);
    expect(base.total).toBe(3);
    expect(art.owned).toBe(2);
    expect(art.total).toBe(5);
    expect(art.remaining).toBe(3);
  });

  it("does not divide by zero on an empty catalog", () => {
    expect(setCompletion("X", [], new Set(), "base").pct).toBe(0);
  });

  it("matches unnumbered checklist cards (all-unnumbered sets) by id", () => {
    const mfb = [
      { id: "m1", cardNumber: null },
      { id: "m2", cardNumber: "" },
      { id: "m3", cardNumber: null },
    ];
    const owned = new Set(["id:m1", "id:m2"]);
    const base = setCompletion("My First Battle", mfb, owned, "base");
    expect(base.owned).toBe(2);
    expect(base.total).toBe(3);
  });
});

describe("setChecklistKey", () => {
  it("uses the trimmed printed number, else the id, else nothing", () => {
    expect(setChecklistKey({ id: "x", cardNumber: " 4/102 " })).toBe("4/102");
    expect(setChecklistKey({ id: "x", cardNumber: null })).toBe("id:x");
    expect(setChecklistKey({ id: "x", cardNumber: "  " })).toBe("id:x");
    expect(setChecklistKey({ cardNumber: null })).toBeNull();
  });
});

describe("holdings list", () => {
  const lines = [
    line({ cardId: "a", name: "Umbreon ex", cardSet: "Prismatic Evolutions", lineTotalCents: 400_00, unitValueCents: 200_00, quantity: 2 }),
    line({ cardId: "b", name: "Pikachu ex", cardSet: "Surging Sparks", lineTotalCents: 74_00, unitValueCents: 74_00 }),
    line({ cardId: "c", name: "Bulk Pawmot", cardSet: "Surging Sparks", lineTotalCents: 50, unitValueCents: 50 }),
  ];

  it("groups by set, richest group first", () => {
    const groups = groupHoldings(lines, "set");
    expect(groups.map((g) => g.name)).toEqual(["Prismatic Evolutions", "Surging Sparks"]);
    expect(groups[0]!.totalCents).toBe(400_00);
  });

  it("returns one anonymous group when grouping is off", () => {
    const groups = groupHoldings(lines, "none");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.lines).toHaveLength(3);
  });

  it("returns no groups for an empty collection", () => {
    expect(groupHoldings([], "none")).toEqual([]);
  });
});

describe("movers", () => {
  it("counts a card's 24h move once even when held in several finishes", () => {
    // TCG-driven on both finishes (sold below TCG) so this asserts the
    // dedup rule and not the sold-driven exclusion below.
    const tcgDriven = { soldUnitCents: 5_000, unitValueCents: 10_000 };
    const lines = [
      line({ cardId: "a", cardType: "Holo", deltaCents: 1_000, quantity: 1, lineTotalCents: 200_00, ...tcgDriven }),
      line({ cardId: "a", cardType: "Reverse Holo", deltaCents: 1_000, quantity: 1, lineTotalCents: 50_00, ...tcgDriven }),
    ];
    expect(netTodayCents(lines)).toBe(1_000);
    expect(topMovers(lines, 10)).toHaveLength(1);
  });

  it("excludes a sold-driven holding from net today — its value is pinned to the comp", () => {
    // The real Lugia 149/147 case: a -$3,100 TCGplayer move on a holding
    // valued from a $2,166 sold comp. Counting it reported a daily loss
    // larger than the entire holding.
    const soldDriven = line({
      deltaCents: -3_100_00,
      tcgUnitCents: 1_400_00,
      soldUnitCents: 2_166_00,
      unitValueCents: 2_166_00,
    });
    expect(netTodayCents([soldDriven])).toBeNull();
  });

  it("still counts a card whose other finish is TCG-driven", () => {
    const lines = [
      line({ cardId: "a", cardType: "Holo", deltaCents: 700, soldUnitCents: 20_000, unitValueCents: 20_000 }),
      line({ cardId: "a", cardType: "Normal", deltaCents: 700, soldUnitCents: 5_000, unitValueCents: 10_000 }),
    ];
    expect(netTodayCents(lines)).toBe(700);
  });

  it("interleaves gains and drops by absolute size", () => {
    const lines = [
      line({ cardId: "a", deltaCents: 500, unitValueCents: 10_000 }),
      line({ cardId: "b", deltaCents: -1_800, unitValueCents: 10_000 }),
      line({ cardId: "c", deltaCents: 900, unitValueCents: 10_000 }),
    ];
    expect(topMovers(lines, 10).map((m) => m.line.cardId)).toEqual(["b", "c", "a"]);
  });

  it("skips cards with no recorded move rather than showing them as flat", () => {
    expect(topMovers([line({ deltaCents: null }), line({ cardId: "z", deltaCents: 0 })], 10)).toEqual(
      [],
    );
    expect(netTodayCents([line({ deltaCents: null })])).toBeNull();
  });

  it("expresses the move as a share of the prior TCGplayer price", () => {
    // delta is the TCG move, so the denominator is yesterday's TCG price
    // (10_000 - 1_000 = 9_000), never the blended unit value.
    const [mover] = topMovers([line({ deltaCents: 1_000, tcgUnitCents: 10_000 })], 1);
    expect(mover!.deltaPct).toBeCloseTo(11.111, 2);
  });

  it("never reports a drop past -100% by dividing a TCG move by a sold value", () => {
    const [mover] = topMovers(
      [line({ deltaCents: -3_100_00, tcgUnitCents: 1_400_00, soldUnitCents: 2_166_00, unitValueCents: 2_166_00 })],
      1,
    );
    // -3100 against a prior TCG of 4500 = -68.9%, not the old -143%.
    expect(mover!.deltaPct).toBeCloseTo(-68.9, 1);
    expect(mover!.deltaPct!).toBeGreaterThan(-100);
  });
});

describe("historyForScope", () => {
  // total = singles + sealed + graded
  const snap = (over: Record<string, unknown> = {}) => ({
    snapshotDate: "2026-07-01",
    totalValueCents: 1_000_00,
    singlesValueCents: 400_00,
    sealedValueCents: 250_00,
    gradedValueCents: 350_00,
    ...over,
  });

  it("plots the whole portfolio under All, split raw/graded", () => {
    const [p] = historyForScope([snap()], "all");
    expect(p).toEqual({
      date: "2026-07-01",
      totalCents: 1_000_00,
      rawCents: 650_00,
      gradedCents: 350_00,
    });
  });

  it("drops the sealed band under Singles, so the chart matches the total above it", () => {
    const [p] = historyForScope([snap()], "singles");
    expect(p!.totalCents).toBe(750_00);
    expect(p!.gradedCents).toBe(350_00);
    expect(p!.rawCents).toBe(400_00);
  });

  it("plots one band under Sealed — snapshots carry no per-product-line split", () => {
    const [p] = historyForScope([snap()], "sealed");
    expect(p).toEqual({
      date: "2026-07-01",
      totalCents: 250_00,
      rawCents: 250_00,
      gradedCents: 0,
    });
  });

  it("falls back to the subtraction only for pre-Phase-4 rows", () => {
    const [p] = historyForScope([snap({ gradedValueCents: null })], "all");
    expect(p!.gradedCents).toBe(350_00);
  });

  it("never plots a negative or over-total band on a rounded pre-Phase-4 row", () => {
    const rounded = snap({
      gradedValueCents: null,
      singlesValueCents: 900_00,
      sealedValueCents: 200_00, // singles + sealed exceeds total
    });
    for (const scope of ["all", "singles", "sealed"] as const) {
      const [p] = historyForScope([rounded], scope);
      expect(p!.rawCents).toBeGreaterThanOrEqual(0);
      expect(p!.gradedCents).toBeGreaterThanOrEqual(0);
      expect(p!.rawCents + p!.gradedCents).toBe(p!.totalCents);
    }
  });

  it("keeps the two bands summing to the plotted total in every scope", () => {
    for (const scope of ["all", "singles", "sealed"] as const) {
      const [p] = historyForScope([snap()], scope);
      expect(p!.rawCents + p!.gradedCents).toBe(p!.totalCents);
    }
  });
});

// ---------------------------------------------------------------------------
// Price-discovery PR 2 (A.5): launch markers, range footnote, caption, growth note
// ---------------------------------------------------------------------------

import {
  LAUNCH_MARKER_MIN_SHARE,
  launchMarkers,
  rangeStartLaunchSet,
  launchWeekUncountedCards,
  launchWeekCaption,
} from "./collectionMetrics";

describe("launchMarkers", () => {
  const me06 = (over: Partial<PortfolioLine> = {}) =>
    line({ cardSet: "ME06: Delta Reign", setReleaseDate: "2026-11-06", lineTotalCents: 10_000, ...over });

  it("marks a held set's launch week and discovery window, clamped to the range", () => {
    const out = launchMarkers([me06()], 100_000, "2026-10-01", "2026-11-30");
    expect(out).toEqual([
      expect.objectContaining({ setName: "ME06: Delta Reign", kind: "launch", x1: "2026-11-06", x2: "2026-11-13" }),
      expect.objectContaining({ kind: "discovery", x1: "2026-11-14", x2: "2026-11-30" }),
    ]);
    expect(out[0]!.title).toBe("ME06: Delta Reign launch week, when prices were still settling.");
  });

  it(`requires the set to be at least ${LAUNCH_MARKER_MIN_SHARE * 100}% of the current total`, () => {
    expect(launchMarkers([me06({ lineTotalCents: 4_999 })], 100_000, "2026-10-01", "2026-11-30")).toEqual([]);
    expect(launchMarkers([me06({ lineTotalCents: 5_000 })], 100_000, "2026-10-01", "2026-11-30")).toHaveLength(2);
    // Two lines of the same set sum toward the share.
    expect(
      launchMarkers(
        [me06({ cardId: "a", lineTotalCents: 3_000 }), me06({ cardId: "b", lineTotalCents: 3_000 })],
        100_000,
        "2026-10-01",
        "2026-11-30",
      ),
    ).toHaveLength(2);
  });

  it("uses the 45-day band when only sealed product from the set is held", () => {
    const out = launchMarkers([me06({ isSealed: true })], 100_000, "2026-10-01", "2027-03-01");
    expect(out.find((m) => m.kind === "discovery")).toMatchObject({ x2: "2026-12-20" });
    const mixed = launchMarkers([me06({ isSealed: true }), me06({ cardId: "s" })], 100_000, "2026-10-01", "2027-03-01");
    expect(mixed.find((m) => m.kind === "discovery")).toMatchObject({ x2: "2027-01-04" });
  });

  it("draws nothing outside the visible range, or for undated / settled sets", () => {
    expect(launchMarkers([me06()], 100_000, "2027-02-01", "2027-03-01")).toEqual([]);
    expect(launchMarkers([line({ lineTotalCents: 100_000 })], 100_000, "2026-10-01", "2026-11-30")).toEqual([]);
    expect(launchMarkers([me06()], 0, "2026-10-01", "2026-11-30")).toEqual([]);
  });
});

describe("rangeStartLaunchSet", () => {
  const me06 = line({ cardSet: "ME06: Delta Reign", setReleaseDate: "2026-11-06", lineTotalCents: 50_000 });
  it("names the set whose launch week contains the range start", () => {
    expect(rangeStartLaunchSet([me06], 100_000, "2026-11-06")).toBe("ME06: Delta Reign");
    expect(rangeStartLaunchSet([me06], 100_000, "2026-11-13")).toBe("ME06: Delta Reign");
  });
  it("is null before release, after day 7, or below the share threshold", () => {
    expect(rangeStartLaunchSet([me06], 100_000, "2026-11-05")).toBeNull();
    expect(rangeStartLaunchSet([me06], 100_000, "2026-11-14")).toBeNull();
    expect(rangeStartLaunchSet([me06], 10_000_000, "2026-11-08")).toBeNull();
  });
});

describe("launchWeekUncountedCards / launchWeekCaption", () => {
  const NOW_PR2 = Date.parse("2026-11-10T12:00:00Z"); // ME06 day 4
  it("counts distinct launch-week cards whose delta is NULL (so not in Net today)", () => {
    const lines = [
      line({ cardId: "a", setReleaseDate: "2026-11-06", deltaCents: null }),
      line({ cardId: "a", cardType: "Normal", setReleaseDate: "2026-11-06", deltaCents: null }),
      line({ cardId: "b", setReleaseDate: "2026-11-20", isSealed: true, deltaCents: null }), // presale
      // Has a delta → it IS counted in today's change; the caption must not claim otherwise.
      line({ cardId: "c", setReleaseDate: "2026-11-06", deltaCents: 120 }),
      // Settled set, null delta → unrelated to launch week.
      line({ cardId: "d", setReleaseDate: "2025-01-01", deltaCents: null }),
      // Graded slab — not TCG-valued.
      line({ cardId: "e", setReleaseDate: "2026-11-06", deltaCents: null, gradingCompany: "PSA" } as Partial<PortfolioLine>),
    ];
    expect(launchWeekUncountedCards(lines, NOW_PR2)).toBe(2);
  });
  it("words the caption, and is silent at zero", () => {
    expect(launchWeekCaption(0)).toBeNull();
    expect(launchWeekCaption(1)).toBe("1 holding in launch week isn't counted in today's change.");
    expect(launchWeekCaption(3)).toBe("3 holdings in launch week aren't counted in today's change.");
  });
});
