import { describe, expect, it } from "vitest";
import {
  averageCostBasisUnitCentsByKey,
  averageValueAtAddUnitCentsByKey,
  blendUnitValueCents,
  combineUnitValueCents,
  gradedUnitValueCents,
  weightedAcquiredAtByKey,
} from "./usePortfolioValuation";
import { collectionKey } from "./useCollection";
import { gradedKey, parseGradedKey } from "./useGradedCollection";

describe("combineUnitValueCents", () => {
  it("takes the higher of TCG and sold when both present", () => {
    expect(combineUnitValueCents(500, 800)).toBe(800);
    expect(combineUnitValueCents(800, 500)).toBe(800);
  });

  it("falls back to whichever value is present", () => {
    expect(combineUnitValueCents(500, null)).toBe(500);
    expect(combineUnitValueCents(null, 500)).toBe(500);
  });

  it("returns null when both are missing", () => {
    expect(combineUnitValueCents(null, null)).toBeNull();
  });
});

describe("blendUnitValueCents — no value-dependent cap (cheap-inflated PPT rule retired 2026-12-01)", () => {
  it("lets any real sold comp exceed TCG, PPT included", () => {
    expect(blendUnitValueCents(1000, 2500, "pokemonpricetracker")).toBe(2500);
    expect(blendUnitValueCents(1000, 2500, "observed")).toBe(2500);
    expect(blendUnitValueCents(1000, 2500, "pricecharting")).toBe(2500);
  });

  it("leaves the comp standing with no TCG baseline", () => {
    expect(blendUnitValueCents(null, 2500, "pokemonpricetracker")).toBe(2500);
  });
});

describe("blendUnitValueCents — asking cap", () => {
  it("caps an asking-sourced comp at TCG so a 4x asking outlier can't inflate the total", () => {
    // TCG $10, asking $40 (browse_estimate) → capped at $10, not lifted to $40.
    expect(blendUnitValueCents(1000, 4000, "browse_estimate")).toBe(1000);
  });

  it("leaves a real sold comp free to exceed TCG (genuine demand)", () => {
    expect(blendUnitValueCents(1000, 4000, "observed")).toBe(4000);
    expect(blendUnitValueCents(1000, 4000, "pricecharting")).toBe(4000);
    // PPT is free on a $50+ card, and up to 2x on a cheaper one.
    expect(blendUnitValueCents(6000, 24000, "pokemonpricetracker")).toBe(24000);
    expect(blendUnitValueCents(1000, 2000, "pokemonpricetracker")).toBe(2000);
  });

  it("does not cap a null/legacy source — neither confirmed asking nor sold", () => {
    expect(blendUnitValueCents(1000, 4000, null)).toBe(4000);
    expect(blendUnitValueCents(1000, 4000, "legacy")).toBe(4000);
  });

  it("keeps an asking comp that is already below TCG (max already picks TCG)", () => {
    expect(blendUnitValueCents(4000, 1000, "browse_estimate")).toBe(4000);
  });

  it("keeps the asking value when there is no TCG baseline to cap against", () => {
    expect(blendUnitValueCents(null, 4000, "browse_estimate")).toBe(4000);
  });

  it("matches combineUnitValueCents when there is no sold value at all", () => {
    expect(blendUnitValueCents(1000, null, "browse_estimate")).toBe(1000);
    expect(blendUnitValueCents(null, null, "browse_estimate")).toBeNull();
  });
});

describe("averageCostBasisUnitCentsByKey", () => {
  it("averages multiple lots of the same card+finish weighted by quantity", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 2, price_cents: 1000 },
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 400 },
    ]);
    // (2*1000 + 1*400) / 3 = 800
    expect(out.get("card-1::Holo")).toBe(800);
  });

  it("keeps different finishes of the same card separate", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 1000 },
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 200 },
    ]);
    expect(out.get("card-1::Holo")).toBe(1000);
    expect(out.get("card-1::Normal")).toBe(200);
  });

  it("omits card+finishes with no logged lots", () => {
    const out = averageCostBasisUnitCentsByKey([]);
    expect(out.has("card-1::Holo")).toBe(false);
  });
});

describe("gradedUnitValueCents", () => {
  it("uses the summary display price when present", () => {
    expect(gradedUnitValueCents(64000, 2000, 1500)).toEqual({ cents: 64000, basis: "graded" });
  });

  it("falls back to the raw blend as a floor estimate when no summary exists", () => {
    expect(gradedUnitValueCents(null, 2000, 2500)).toEqual({ cents: 2500, basis: "raw_estimate" });
    expect(gradedUnitValueCents(null, 2000, null)).toEqual({ cents: 2000, basis: "raw_estimate" });
    expect(gradedUnitValueCents(null, null, 1500)).toEqual({ cents: 1500, basis: "raw_estimate" });
  });

  it("returns null cents when nothing is available", () => {
    expect(gradedUnitValueCents(null, null, null)).toEqual({ cents: null, basis: "raw_estimate" });
  });
});

describe("averageCostBasisUnitCentsByKey — graded lots (Phase 4)", () => {
  it("keys graded lots by gradedKey, never the raw card_type line", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 200 },
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 50000, grading_company: "PSA", grade: "10" },
    ]);
    expect(out.get("card-1::Normal")).toBe(200);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toBe(50000);
  });

  it("averages multiple graded lots of the same holding", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 40000, grading_company: "PSA", grade: "10" },
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 60000, grading_company: "PSA", grade: "10" },
    ]);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toBe(50000);
  });
});

describe("averageCostBasisUnitCentsByKey — cost is what was paid (20261003010000)", () => {
  it("omits an unpriced lot rather than substituting the market value captured at add", () => {
    const out = averageCostBasisUnitCentsByKey([
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 2,
        price_cents: null,
      },
    ]);
    expect(out.has("card-1::Holo")).toBe(false);
  });

  it("does not let an unpriced lot dilute a priced average toward zero", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 1000 },
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 3, price_cents: null },
    ]);
    expect(out.get("card-1::Holo")).toBe(1000);
  });

  it("keeps a legitimate $0.00 purchase price rather than treating it as unpriced", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 0 },
    ]);
    expect(out.get("card-1::Holo")).toBe(0);
  });
});

describe("averageValueAtAddUnitCentsByKey", () => {
  const lot = (over: Record<string, unknown> = {}) => ({
    pokemon_card_image_id: "card-1",
    card_type: "Holo",
    quantity: 1,
    acquired_at: "2026-07-25",
    market_value_at_add_cents: 900,
    market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
    ...over,
  });

  it("averages the captured value across a holding's units", () => {
    const out = averageValueAtAddUnitCentsByKey([
      lot({ quantity: 1, market_value_at_add_cents: 1000 }),
      lot({ quantity: 3, market_value_at_add_cents: 600 }),
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 700, quantity: 4, earliestCapturedAt: "2026-07-25T18:04:11.000Z" });
  });

  it("counts priced lots too — value at add is independent of what was paid", () => {
    const out = averageValueAtAddUnitCentsByKey([lot({ price_cents: 400 })]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 900, quantity: 1, earliestCapturedAt: "2026-07-25T18:04:11.000Z" });
  });

  it("excludes a value recorded after the copy was added (backfill, backdated add)", () => {
    const out = averageValueAtAddUnitCentsByKey([lot({ acquired_at: "2024-01-04" })]);
    expect(out.has("card-1::Holo")).toBe(false);
  });

  it("reports partial coverage rather than averaging over units it cannot value", () => {
    const out = averageValueAtAddUnitCentsByKey([
      lot({ quantity: 1, market_value_at_add_cents: 1000 }),
      lot({ quantity: 5, market_value_at_add_cents: null }),
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 1000, quantity: 1, earliestCapturedAt: "2026-07-25T18:04:11.000Z" });
  });

  it("carries the EARLIEST capture time among the counted lots (A.5 launch-week tooltip)", () => {
    const out = averageValueAtAddUnitCentsByKey([
      lot({ acquired_at: "2026-11-20", market_value_at_add_captured_at: "2026-11-20T10:00:00.000Z" }),
      lot({ acquired_at: "2026-11-08", market_value_at_add_captured_at: "2026-11-08T09:00:00.000Z" }),
      // Not counted (no value), so its earlier timestamp must not win.
      lot({ acquired_at: "2026-11-01", market_value_at_add_cents: null, market_value_at_add_captured_at: "2026-11-01T00:00:00.000Z" }),
    ]);
    expect(out.get("card-1::Holo")?.earliestCapturedAt).toBe("2026-11-08T09:00:00.000Z");
  });

  it("keys graded lots to the grade, never the raw line", () => {
    const out = averageValueAtAddUnitCentsByKey([
      lot({ market_value_at_add_cents: 48000, grading_company: "PSA", grade: "10" }),
    ]);
    expect(out.has("card-1::Holo")).toBe(false);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toEqual({ unitCents: 48000, quantity: 1, earliestCapturedAt: "2026-07-25T18:04:11.000Z" });
  });
});

describe("gradedKey", () => {
  it("cannot collide with collectionKey (GRADED sentinel is not a finish)", () => {
    expect(gradedKey("card-1", "PSA", "10")).not.toBe(collectionKey("card-1", "PSA"));
    expect(gradedKey("card-1", "PSA", "10").startsWith(collectionKey("card-1", "GRADED"))).toBe(true);
    // Round-trips through parseGradedKey; raw keys do not parse.
    expect(parseGradedKey(gradedKey("card-1", "CGC", "8.5"))).toEqual({
      cardId: "card-1",
      company: "CGC",
      grade: "8.5",
    });
    expect(parseGradedKey(collectionKey("card-1", "Holo"))).toBeNull();
  });
});

describe("weightedAcquiredAtByKey", () => {
  const raw = (over: Record<string, unknown> = {}) => ({
    pokemon_card_image_id: "card-1",
    card_type: "Normal",
    quantity: 1,
    acquired_at: "2026-01-01",
    ...over,
  });

  it("weights the mean by quantity, not by lot count", () => {
    // 1 copy in 2026-01-01 and 9 in 2026-07-01: the aggregate hold is recent.
    const out = weightedAcquiredAtByKey([
      raw({ quantity: 1, acquired_at: "2026-01-01" }),
      raw({ quantity: 9, acquired_at: "2026-07-01" }),
    ]);
    const mean = Date.parse(out.get(collectionKey("card-1", "Normal"))!);
    const jan = Date.parse("2026-01-01");
    const jul = Date.parse("2026-07-01");
    expect(mean).toBeCloseTo(jan + (jul - jan) * 0.9, -7);
  });

  it("keys graded lots to the graded holding, never the raw line", () => {
    const out = weightedAcquiredAtByKey([
      raw({ grading_company: "PSA", grade: "10", acquired_at: "2026-03-04" }),
    ]);
    expect(out.has(collectionKey("card-1", "Normal"))).toBe(false);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toBe(
      new Date(Date.parse("2026-03-04")).toISOString(),
    );
  });

  it("omits a holding with no usable date rather than dating it today", () => {
    expect(weightedAcquiredAtByKey([raw({ acquired_at: null })]).size).toBe(0);
    expect(weightedAcquiredAtByKey([raw({ acquired_at: "not-a-date" })]).size).toBe(0);
    expect(weightedAcquiredAtByKey([]).size).toBe(0);
  });

  it("ignores a zero-quantity lot without discarding the holding's other lots", () => {
    const out = weightedAcquiredAtByKey([
      raw({ quantity: 0, acquired_at: "2020-01-01" }),
      raw({ quantity: 2, acquired_at: "2026-05-05" }),
    ]);
    expect(out.get(collectionKey("card-1", "Normal"))).toBe(
      new Date(Date.parse("2026-05-05")).toISOString(),
    );
  });
});
