import { describe, expect, it } from "vitest";
import {
  averageCostBasisUnitCentsByKey,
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

describe("averageCostBasisUnitCentsByKey", () => {
  it("averages multiple lots of the same card+finish weighted by quantity", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 2, price_cents: 1000 },
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 400 },
    ]);
    // (2*1000 + 1*400) / 3 = 800
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 800, estimated: false });
  });

  it("keeps different finishes of the same card separate", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 1000 },
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 200 },
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 1000, estimated: false });
    expect(out.get("card-1::Normal")).toEqual({ unitCents: 200, estimated: false });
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
    expect(out.get("card-1::Normal")).toEqual({ unitCents: 200, estimated: false });
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toEqual({ unitCents: 50000, estimated: false });
  });

  it("averages multiple graded lots of the same holding", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 40000, grading_company: "PSA", grade: "10" },
      { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 1, price_cents: 60000, grading_company: "PSA", grade: "10" },
    ]);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toEqual({ unitCents: 50000, estimated: false });
  });
});

describe("averageCostBasisUnitCentsByKey — market value captured at add (20260923000000)", () => {
  it("uses the captured value as basis when no purchase price was logged, and flags it estimated", () => {
    const out = averageCostBasisUnitCentsByKey([
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 2,
        price_cents: null,
        market_value_at_add_cents: 750,
      },
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 750, estimated: true });
  });

  it("prefers a logged purchase price over the captured value on the same lot", () => {
    const out = averageCostBasisUnitCentsByKey([
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 1,
        price_cents: 300,
        market_value_at_add_cents: 900,
      },
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 300, estimated: false });
  });

  it("blends priced and captured lots, flagging the whole key estimated", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 1000 },
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 1,
        price_cents: null,
        market_value_at_add_cents: 400,
      },
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 700, estimated: true });
  });

  it("still omits lots with neither a price nor a captured value (pre-migration rows)", () => {
    const out = averageCostBasisUnitCentsByKey([
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 1,
        price_cents: null,
        market_value_at_add_cents: null,
      },
    ]);
    expect(out.has("card-1::Holo")).toBe(false);
  });

  it("does not let an unvalued lot dilute a priced average toward zero", () => {
    const out = averageCostBasisUnitCentsByKey([
      { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 1, price_cents: 1000 },
      {
        pokemon_card_image_id: "card-1",
        card_type: "Holo",
        quantity: 3,
        price_cents: null,
        market_value_at_add_cents: null,
      },
    ]);
    expect(out.get("card-1::Holo")).toEqual({ unitCents: 1000, estimated: false });
  });

  it("applies to graded holdings on their own key", () => {
    const out = averageCostBasisUnitCentsByKey([
      {
        pokemon_card_image_id: "card-1",
        card_type: "Normal",
        quantity: 1,
        price_cents: null,
        market_value_at_add_cents: 48000,
        grading_company: "PSA",
        grade: "10",
      },
    ]);
    expect(out.get(gradedKey("card-1", "PSA", "10"))).toEqual({
      unitCents: 48000,
      estimated: true,
    });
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
