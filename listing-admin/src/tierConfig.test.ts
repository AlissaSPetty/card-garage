import { describe, expect, it } from "vitest";
import {
  isPaidTier,
  normalizeTier,
  tierAllowsAlerts,
  tierAllowsGradedPrices,
  tierAllowsPriceHistory,
} from "./tierConfig";

describe("normalizeTier", () => {
  it("passes recognized paid tiers through", () => {
    expect(normalizeTier("seller_pro")).toBe("seller_pro");
    expect(normalizeTier("collector_pro")).toBe("collector_pro");
    expect(normalizeTier("collector_seller")).toBe("collector_seller");
    expect(normalizeTier("shop")).toBe("shop");
  });

  it("fails closed to free on anything unrecognized (MVP-03 rule 3)", () => {
    expect(normalizeTier("free")).toBe("free");
    expect(normalizeTier(undefined)).toBe("free");
    expect(normalizeTier(null)).toBe("free");
    expect(normalizeTier("")).toBe("free");
    expect(normalizeTier("SELLER_PRO")).toBe("free");
    expect(normalizeTier("premium")).toBe("free");
    expect(normalizeTier(42)).toBe("free");
  });
});

describe("capability gates", () => {
  it("free is locked out of graded prices, alerts, and price history", () => {
    expect(isPaidTier("free")).toBe(false);
    expect(tierAllowsGradedPrices("free")).toBe(false);
    expect(tierAllowsAlerts("free")).toBe(false);
    expect(tierAllowsPriceHistory("free")).toBe(false);
  });

  it("every paid tier unlocks all three", () => {
    for (const tier of ["collector_pro", "seller_pro", "collector_seller", "shop"] as const) {
      expect(isPaidTier(tier)).toBe(true);
      expect(tierAllowsGradedPrices(tier)).toBe(true);
      expect(tierAllowsAlerts(tier)).toBe(true);
      expect(tierAllowsPriceHistory(tier)).toBe(true);
    }
  });
});
