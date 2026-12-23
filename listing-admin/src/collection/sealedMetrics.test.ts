import { describe, expect, it } from "vitest";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  SEALED_OTHER_KEY,
  SEALED_OTHER_LABEL,
  averageHoldMonths,
  groupSealedHoldings,
  heldLongest,
  holdMonths,
  medianHoldMonths,
  sealedCategoryLabel,
  sealedDonutSlices,
  sealedFooterCount,
  sealedMsrpPremium,
  sealedMsrpPremiumNote,
  sealedValueByLine,
  type SealedGhostRow,
  type SealedMetaLike,
} from "./sealedMetrics";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30.436875 * DAY_MS;
const NOW = Date.parse("2026-07-27T12:00:00Z");

function monthsAgo(n: number): string {
  return new Date(NOW - n * MONTH_MS).toISOString();
}

function product(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return {
    cardId: "prod-1",
    cardType: "Normal",
    quantity: 1,
    name: "Prismatic Evolutions Booster Bundle",
    imageUrl: null,
    cardNumber: null,
    cardSet: null,
    series: null,
    rarity: null,
    // Default: a settled set — launch-window cases set this explicitly.
    setReleaseDate: null,
    isSealed: true,
    tcgUnitCents: 5_000,
    tcgBasis: "market" as const,
    soldUnitCents: 5_000,
    unitValueCents: 5_000,
    lineTotalCents: 5_000,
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

function meta(entries: Record<string, SealedMetaLike>): ReadonlyMap<string, SealedMetaLike> {
  return new Map(Object.entries(entries));
}

describe("product-line labels", () => {
  it("maps every category id the SQL function can return", () => {
    expect(sealedCategoryLabel("booster_box")).toBe("Booster boxes");
    expect(sealedCategoryLabel("elite_trainer_box")).toBe("Elite Trainer Boxes");
    expect(sealedCategoryLabel("booster_bundle")).toBe("Booster bundles");
    expect(sealedCategoryLabel("collection_tin")).toBe("Tins");
    expect(sealedCategoryLabel("single_pack")).toBe("Single packs");
    expect(sealedCategoryLabel("retail_stores")).toBe("Retail exclusives");
  });

  it("labels the null bucket and any unknown id as Other", () => {
    expect(sealedCategoryLabel(null)).toBe(SEALED_OTHER_LABEL);
    expect(sealedCategoryLabel(undefined)).toBe(SEALED_OTHER_LABEL);
    expect(sealedCategoryLabel("something_new")).toBe(SEALED_OTHER_LABEL);
  });
});

describe("sealedValueByLine", () => {
  const metaByCardId = meta({
    a: { category: "booster_box", retailPriceCents: null },
    b: { category: "elite_trainer_box", retailPriceCents: null },
    c: { category: null, retailPriceCents: null },
  });

  const lines = [
    product({ cardId: "a", lineTotalCents: 600_00 }),
    product({ cardId: "b", lineTotalCents: 300_00 }),
    product({ cardId: "c", lineTotalCents: 100_00 }),
  ];

  it("groups by product line, richest first, with shares summing to 100", () => {
    const slices = sealedValueByLine(lines, metaByCardId);
    expect(slices.map((s) => s.name)).toEqual([
      "Booster boxes",
      "Elite Trainer Boxes",
      SEALED_OTHER_LABEL,
    ]);
    expect(slices[0]!.pct).toBeCloseTo(60);
    expect(slices.reduce((sum, s) => sum + s.pct, 0)).toBeCloseTo(100);
  });

  it("puts an owned product with NO enrichment row in Other, not on the floor", () => {
    // The owned-"case" case: `isSealed` (blank card_number) counts it as sealed
    // value, but the catalog view excludes case/display SKUs so it has no row.
    const slices = sealedValueByLine(
      [...lines, product({ cardId: "case-1", lineTotalCents: 400_00 })],
      metaByCardId,
    );
    const other = slices.find((s) => s.key === SEALED_OTHER_KEY)!;
    expect(other.valueCents).toBe(500_00);
    expect(other.cardCount).toBe(2);
    expect(slices.reduce((sum, s) => sum + s.valueCents, 0)).toBe(1_400_00);
  });

  it("counts distinct products, not units", () => {
    const slices = sealedValueByLine(
      [product({ cardId: "a", quantity: 9, lineTotalCents: 600_00 })],
      metaByCardId,
    );
    expect(slices[0]!.cardCount).toBe(1);
  });

  it("reports zero shares rather than dividing by zero on a valueless collection", () => {
    const slices = sealedValueByLine([product({ cardId: "a", lineTotalCents: 0 })], metaByCardId);
    expect(slices[0]!.pct).toBe(0);
  });
});

describe("sealedDonutSlices", () => {
  it("folds seven product lines into the donut's tone slots without losing value", () => {
    const lines = Array.from({ length: 7 }, (_, i) =>
      product({ cardId: `p${i}`, lineTotalCents: (7 - i) * 100_00 }),
    );
    const metaByCardId = meta(
      Object.fromEntries(
        [
          "booster_box",
          "elite_trainer_box",
          "booster_bundle",
          "collection_tin",
          "single_pack",
          "retail_stores",
          null,
        ].map((category, i) => [`p${i}`, { category, retailPriceCents: null }]),
      ) as Record<string, SealedMetaLike>,
    );
    const all = sealedValueByLine(lines, metaByCardId);
    expect(all).toHaveLength(7);

    const donut = sealedDonutSlices(all, 5);
    expect(donut).toHaveLength(5);
    expect(donut[4]!.name).toMatch(/\+ 2 more$/);
    expect(donut.reduce((sum, s) => sum + s.valueCents, 0)).toBe(
      all.reduce((sum, s) => sum + s.valueCents, 0),
    );
  });
});

describe("hold time", () => {
  it("floors to whole months and treats an unknown date as unknown, not zero", () => {
    expect(holdMonths(monthsAgo(7.9), NOW)).toBe(7);
    expect(holdMonths(null, NOW)).toBeNull();
    expect(holdMonths("not-a-date", NOW)).toBeNull();
  });

  it("clamps a future acquisition date to zero instead of going negative", () => {
    expect(holdMonths(new Date(NOW + 60 * DAY_MS).toISOString(), NOW)).toBe(0);
  });

  it("weights the average by quantity but the median by holding", () => {
    const lines = [
      product({ cardId: "a", quantity: 9, acquiredAt: monthsAgo(2) }),
      product({ cardId: "b", quantity: 1, acquiredAt: monthsAgo(22) }),
    ];
    // Average leans to the 9-copy holding; median is the midpoint of {2, 22}.
    expect(averageHoldMonths(lines, NOW)).toBeCloseTo((2 * 9 + 22) / 10);
    expect(medianHoldMonths(lines, NOW)).toBe(12);
  });

  it("takes the middle value on an odd count", () => {
    const lines = [1, 5, 9].map((m, i) =>
      product({ cardId: `p${i}`, acquiredAt: monthsAgo(m) }),
    );
    expect(medianHoldMonths(lines, NOW)).toBe(5);
  });

  it("returns null for both when nothing is dated", () => {
    expect(averageHoldMonths([product()], NOW)).toBeNull();
    expect(medianHoldMonths([product()], NOW)).toBeNull();
    expect(medianHoldMonths([], NOW)).toBeNull();
  });

  it("ignores undated holdings rather than counting them as fresh", () => {
    const lines = [
      product({ cardId: "a", acquiredAt: monthsAgo(10) }),
      product({ cardId: "b", acquiredAt: null }),
    ];
    expect(averageHoldMonths(lines, NOW)).toBe(10);
    expect(medianHoldMonths(lines, NOW)).toBe(10);
  });
});

describe("heldLongest", () => {
  it("ranks by months held and omits undated holdings entirely", () => {
    const lines = [
      product({ cardId: "a", acquiredAt: monthsAgo(3) }),
      product({ cardId: "b", acquiredAt: monthsAgo(19) }),
      product({ cardId: "c", acquiredAt: null }),
    ];
    const ranked = heldLongest(lines, 10, NOW);
    expect(ranked.map((e) => e.line.cardId)).toEqual(["b", "a"]);
    expect(ranked[0]!.months).toBe(19);
  });

  it("carries since-added growth, null without a value at add", () => {
    const lines = [
      product({
        cardId: "a",
        acquiredAt: monthsAgo(4),
        valueAtAddUnitCents: 4_000,
        valueAtAddQuantity: 1,
        unitValueCents: 5_000,
      }),
      product({ cardId: "b", acquiredAt: monthsAgo(2) }),
    ];
    const ranked = heldLongest(lines, 10, NOW);
    expect(ranked[0]!.growthPct).toBeCloseTo(25);
    expect(ranked[1]!.growthPct).toBeNull();
  });

  it("respects the limit", () => {
    const lines = Array.from({ length: 20 }, (_, i) =>
      product({ cardId: `p${i}`, acquiredAt: monthsAgo(i + 1) }),
    );
    expect(heldLongest(lines, 10, NOW)).toHaveLength(10);
  });
});

describe("sealedMsrpPremium", () => {
  it("returns null at zero MSRP coverage, so the footer row does not render", () => {
    const lines = [product({ cardId: "a" }), product({ cardId: "b" })];
    expect(
      sealedMsrpPremium(
        lines,
        meta({
          a: { category: null, retailPriceCents: null },
          b: { category: null, retailPriceCents: null },
        }),
      ),
    ).toBeNull();
    // No enrichment row at all is also zero coverage.
    expect(sealedMsrpPremium(lines, meta({}))).toBeNull();
    expect(sealedMsrpPremium([], meta({}))).toBeNull();
  });

  it("counts only holdings that have an MSRP, and those worth more than it", () => {
    const lines = [
      product({ cardId: "a", unitValueCents: 20_000 }),
      product({ cardId: "b", unitValueCents: 3_000 }),
      product({ cardId: "c", unitValueCents: 9_999 }),
    ];
    const out = sealedMsrpPremium(
      lines,
      meta({
        a: { category: null, retailPriceCents: 16_000 },
        b: { category: null, retailPriceCents: 4_000 },
        c: { category: null, retailPriceCents: null },
      }),
    )!;
    expect(out).toEqual({ count: 3, withMsrpCount: 2, aboveMsrpCount: 1, estimatedMsrpCount: 0 });
  });

  it("counts type-default MSRPs as estimates, and only those", () => {
    const out = sealedMsrpPremium(
      [product({ cardId: "a" }), product({ cardId: "b" }), product({ cardId: "c" })],
      meta({
        a: { category: null, retailPriceCents: 4_999, retailPriceSource: "type_default" },
        b: { category: null, retailPriceCents: 4_999, retailPriceSource: "manual" },
        c: { category: null, retailPriceCents: null, retailPriceSource: null },
      }),
    )!;
    expect(out.withMsrpCount).toBe(2);
    expect(out.estimatedMsrpCount).toBe(1);
  });

  it("discloses estimates in the footer note only when there are some", () => {
    const base = { count: 5, withMsrpCount: 3, aboveMsrpCount: 2 };
    const lead = "2 of 3 priced products are above MSRP.";
    expect(sealedMsrpPremiumNote({ ...base, estimatedMsrpCount: 0 })).toBe(lead);
    expect(sealedMsrpPremiumNote({ ...base, estimatedMsrpCount: 1 })).toBe(
      `${lead} 1 uses a typical MSRP for the product type.`,
    );
    expect(sealedMsrpPremiumNote({ ...base, estimatedMsrpCount: 2 })).toBe(
      `${lead} 2 use a typical MSRP for the product type.`,
    );
    expect(sealedMsrpPremiumNote({ ...base, estimatedMsrpCount: 3 })).toBe(
      `${lead} All use a typical MSRP for the product type.`,
    );
  });

  it("ignores a non-positive MSRP rather than treating everything as a premium", () => {
    expect(
      sealedMsrpPremium(
        [product({ cardId: "a", unitValueCents: 100 })],
        meta({ a: { category: null, retailPriceCents: 0 } }),
      ),
    ).toBeNull();
  });
});

describe("groupSealedHoldings", () => {
  const metaByCardId = meta({
    a: { category: "booster_box", retailPriceCents: null },
    b: { category: "booster_box", retailPriceCents: null },
    c: { category: "collection_tin", retailPriceCents: null },
  });
  const lines = [
    product({ cardId: "a", lineTotalCents: 500_00, deltaCents: 100, quantity: 2 }),
    product({ cardId: "b", lineTotalCents: 200_00, deltaCents: -50, quantity: 1 }),
    product({ cardId: "c", lineTotalCents: 50_00 }),
  ];
  const ghosts: SealedGhostRow[] = [
    { id: "g1", name: "Unowned Box", category: "booster_box", priceCents: 12_000, retailPriceCents: null },
    { id: "g2", name: "Unowned Tin", category: null, priceCents: 3_000, retailPriceCents: null },
    { id: "a", name: "Already owned", category: "booster_box", priceCents: 9_000, retailPriceCents: null },
  ];

  it("drops ghost rows under OWNED, and every count follows the mode", () => {
    const owned = groupSealedHoldings(lines, metaByCardId, ghosts, "owned");
    expect(owned.map((g) => g.name)).toEqual(["Booster boxes", "Tins"]);
    expect(owned[0]!.ghosts).toEqual([]);
    expect(owned[0]!.meta).toBe("2 products");
    expect(owned[1]!.meta).toBe("1 product");
  });

  it("appends ghost rows under ALL and re-counts the group metas", () => {
    const all = groupSealedHoldings(lines, metaByCardId, ghosts, "all");
    const boxes = all.find((g) => g.name === "Booster boxes")!;
    expect(boxes.ghosts.map((g) => g.id)).toEqual(["g1"]);
    expect(boxes.meta).toBe("2 products · 1 not owned");
    // A line that exists only as ghost rows still gets a group.
    const other = all.find((g) => g.key === SEALED_OTHER_KEY)!;
    expect(other.meta).toBe("0 products · 1 not owned");
    expect(other.totalCents).toBe(0);
  });

  it("never lists a ghost row for a product already owned", () => {
    const all = groupSealedHoldings(lines, metaByCardId, ghosts, "all");
    expect(all.flatMap((g) => g.ghosts).map((g) => g.id)).not.toContain("a");
  });

  it("totals only owned value, and sums the move across units", () => {
    const [boxes] = groupSealedHoldings(lines, metaByCardId, ghosts, "all");
    expect(boxes!.totalCents).toBe(700_00);
    expect(boxes!.deltaCents).toBe(100 * 2 + -50 * 1);
  });

  it("leaves the group delta null when nothing in it has a recorded move", () => {
    const tins = groupSealedHoldings(lines, metaByCardId, [], "owned").find(
      (g) => g.name === "Tins",
    )!;
    expect(tins.deltaCents).toBeNull();
  });

  it("orders groups by owned value, ghost-only lines last", () => {
    const all = groupSealedHoldings(lines, metaByCardId, ghosts, "all");
    expect(all.map((g) => g.name)).toEqual(["Booster boxes", "Tins", SEALED_OTHER_LABEL]);
  });
});

describe("sealedFooterCount", () => {
  it("names the catalog only when the toggle reaches it", () => {
    expect(sealedFooterCount(11, 4412, "all")).toBe("Showing 11 of 4,412 tracked products");
    expect(sealedFooterCount(11, 24, "owned")).toBe("Showing 11 of 24 products");
  });
});
