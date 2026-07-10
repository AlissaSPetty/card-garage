import { describe, expect, it } from "vitest";
import {
  averageCostBasisUnitCentsByKey,
  combineUnitValueCents,
  gradedUnitValueCents,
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
