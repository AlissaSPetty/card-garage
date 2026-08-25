import { describe, expect, it } from "vitest";
import { tcgPrimaryCents, type TcgFinishPrices } from "./catalogTile";
import { tcgPrimaryBasis, tcgPriceBasisBadge } from "./tcgPriceBasis";

const CENT_VALUES: Record<"market" | "low" | "direct" | "high", number> = {
  market: 100,
  low: 200,
  direct: 300,
  high: 400,
};

function combos(): TcgFinishPrices[] {
  const options = [true, false];
  const out: TcgFinishPrices[] = [];
  for (const hasMarket of options) {
    for (const hasLow of options) {
      for (const hasDirect of options) {
        out.push({
          market_cents: hasMarket ? CENT_VALUES.market : null,
          low_cents: hasLow ? CENT_VALUES.low : null,
          high_cents: CENT_VALUES.high,
          direct_cents: hasDirect ? CENT_VALUES.direct : null,
        });
      }
    }
  }
  return out;
}

describe("tcgPrimaryBasis agrees with tcgPrimaryCents", () => {
  for (const d of combos()) {
    const label = `market=${d.market_cents} low=${d.low_cents} direct=${d.direct_cents}`;
    it(`matches for ${label}`, () => {
      const primaryCents = tcgPrimaryCents(d);
      const basis = tcgPrimaryBasis(d);
      if (primaryCents == null) {
        expect(basis).toBeNull();
        return;
      }
      expect(basis).not.toBeNull();
      const field = `${basis}_cents` as keyof TcgFinishPrices;
      expect(d[field]).toBe(primaryCents);
    });
  }
});

describe("tcgPrimaryBasis", () => {
  it("market present -> 'market'", () => {
    expect(
      tcgPrimaryBasis({ market_cents: 100, low_cents: null, direct_cents: null }),
    ).toBe("market");
  });

  it("market null + low present -> 'low'", () => {
    expect(
      tcgPrimaryBasis({ market_cents: null, low_cents: 200, direct_cents: null }),
    ).toBe("low");
  });

  it("market null + low null + direct present -> 'direct'", () => {
    expect(
      tcgPrimaryBasis({ market_cents: null, low_cents: null, direct_cents: 300 }),
    ).toBe("direct");
  });

  it("all null -> null", () => {
    expect(
      tcgPrimaryBasis({ market_cents: null, low_cents: null, direct_cents: null }),
    ).toBeNull();
  });

  it("null/undefined input -> null", () => {
    expect(tcgPrimaryBasis(null)).toBeNull();
    expect(tcgPrimaryBasis(undefined)).toBeNull();
  });
});

describe("tcgPriceBasisBadge", () => {
  it("'market' -> null (trusted, no badge)", () => {
    expect(tcgPriceBasisBadge("market")).toBeNull();
  });

  it("'low' -> Asking badge with a title", () => {
    const badge = tcgPriceBasisBadge("low");
    expect(badge).not.toBeNull();
    expect(badge!.label).toBe("Asking");
    expect(badge!.title.length).toBeGreaterThan(0);
  });

  it("'direct' -> Asking badge with a title", () => {
    const badge = tcgPriceBasisBadge("direct");
    expect(badge).not.toBeNull();
    expect(badge!.label).toBe("Asking");
    expect(badge!.title.length).toBeGreaterThan(0);
  });

  it("null/undefined -> null", () => {
    expect(tcgPriceBasisBadge(null)).toBeNull();
    expect(tcgPriceBasisBadge(undefined)).toBeNull();
  });
});
