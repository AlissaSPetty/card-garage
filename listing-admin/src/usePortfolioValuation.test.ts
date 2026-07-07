import { describe, expect, it } from "vitest";
import { averageCostBasisUnitCentsByKey, combineUnitValueCents } from "./usePortfolioValuation";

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
