import { describe, expect, it } from "vitest";
import {
  primaryPriceCentsForFinish,
  tcgCardLevelPriceBasis,
  tcgPrimaryBasisForFinish,
  type TcgFinish,
} from "./tcgFinishScope";

/**
 * Coverage for the TCG price-BASIS resolvers (2026-08-29) — the honesty layer
 * behind the collection page's "Market" confidence band. The band claims the
 * displayed value rests on a real TCGplayer market price, so the resolver must
 * mirror `primaryPriceCentsForFinish()` exactly: any disagreement labels a
 * number after a field it did not come from.
 *
 * The finish tri-sync (`tcgplayerActiveFinishes`, invariant #4) is untouched by
 * these functions and is covered by `__tests__/listingPipeline/finishTriSync`.
 */

const detail = (over: Partial<Record<string, number | null>> = {}) => ({
  market_cents: null,
  low_cents: null,
  high_cents: null,
  direct_cents: null,
  ...over,
});

describe("tcgPrimaryBasisForFinish", () => {
  it("names the field the price came from, market first", () => {
    const card = {
      tcgplayer_prices_by_finish: { Holofoil: detail({ market_cents: 1200, low_cents: 900 }) },
      tcgplayer_price_cents: null,
    };
    expect(tcgPrimaryBasisForFinish(card, "Holo")).toBe("market");
  });

  it("reports the asking fallbacks as low / direct, not market", () => {
    const low = {
      tcgplayer_prices_by_finish: { Holofoil: detail({ low_cents: 900 }) },
      tcgplayer_price_cents: null,
    };
    const direct = {
      tcgplayer_prices_by_finish: { Holofoil: detail({ direct_cents: 800 }) },
      tcgplayer_price_cents: null,
    };
    expect(tcgPrimaryBasisForFinish(low, "Holo")).toBe("low");
    expect(tcgPrimaryBasisForFinish(direct, "Holo")).toBe("direct");
  });

  it("calls the Normal legacy fallback 'legacy' — unknown basis, not asking", () => {
    const card = { tcgplayer_prices_by_finish: null, tcgplayer_price_cents: 700 };
    expect(tcgPrimaryBasisForFinish(card, "Normal")).toBe("legacy");
    // The legacy scalar is Normal-only, exactly as primaryPriceCentsForFinish
    // applies it.
    expect(tcgPrimaryBasisForFinish(card, "Holo")).toBeNull();
  });

  it("resolves finish key aliases the same way the price lookup does", () => {
    const card = {
      tcgplayer_prices_by_finish: {
        "Reverse Holofoil": detail({ market_cents: 400 }),
      },
      tcgplayer_price_cents: null,
    };
    expect(tcgPrimaryBasisForFinish(card, "Reverse Holo")).toBe("market");
    expect(tcgPrimaryBasisForFinish(card, "Holo")).toBeNull();
  });

  it("returns null for a finish priced only at high_cents, matching the null price", () => {
    // `high` is not in the market ?? low ?? direct chain, so there is no
    // primary price and therefore no basis to name.
    const card = {
      tcgplayer_prices_by_finish: { Holofoil: detail({ high_cents: 5000 }) },
      tcgplayer_price_cents: null,
    };
    expect(primaryPriceCentsForFinish(card, "Holo")).toBeNull();
    expect(tcgPrimaryBasisForFinish(card, "Holo")).toBeNull();
  });

  it("is non-null exactly when primaryPriceCentsForFinish is non-null", () => {
    const cards = [
      { tcgplayer_prices_by_finish: null, tcgplayer_price_cents: null },
      { tcgplayer_prices_by_finish: null, tcgplayer_price_cents: 100 },
      { tcgplayer_prices_by_finish: {}, tcgplayer_price_cents: 100 },
      {
        tcgplayer_prices_by_finish: { Normal: detail({ market_cents: 100 }) },
        tcgplayer_price_cents: 999,
      },
      {
        tcgplayer_prices_by_finish: { Normal: detail({ high_cents: 100 }) },
        tcgplayer_price_cents: 999,
      },
      {
        tcgplayer_prices_by_finish: { Normal: detail({ high_cents: 100 }) },
        tcgplayer_price_cents: null,
      },
      {
        tcgplayer_prices_by_finish: { Holofoil: detail({ direct_cents: 100 }) },
        tcgplayer_price_cents: null,
      },
      {
        tcgplayer_prices_by_finish: { "Reverse Holofoil": detail({ low_cents: 100 }) },
        tcgplayer_price_cents: 50,
      },
    ];
    const finishes: TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];
    for (const card of cards) {
      for (const finish of finishes) {
        expect({
          card,
          finish,
          hasBasis: tcgPrimaryBasisForFinish(card, finish) != null,
        }).toEqual({
          card,
          finish,
          hasBasis: primaryPriceCentsForFinish(card, finish) != null,
        });
      }
    }
  });
});

describe("tcgCardLevelPriceBasis", () => {
  it("reads a sealed product's basis off its by-finish entry", () => {
    const card = {
      tcgplayer_prices_by_finish: { Normal: detail({ market_cents: 22_000 }) },
      tcgplayer_price_cents: 22_000,
    };
    expect(tcgCardLevelPriceBasis(card)).toBe("market");
  });

  it("finds a market price under any subtype key, not just Normal", () => {
    // tcgcsv keys the entry by subTypeName; sealed rows are not always "Normal".
    const card = {
      tcgplayer_prices_by_finish: { "1st Edition": detail({ market_cents: 90_000 }) },
      tcgplayer_price_cents: 90_000,
    };
    expect(tcgCardLevelPriceBasis(card)).toBe("market");
  });

  it("calls it asking when no entry carries a market price", () => {
    const card = {
      tcgplayer_prices_by_finish: { Normal: detail({ low_cents: 4_000 }) },
      tcgplayer_price_cents: 4_200,
    };
    expect(tcgCardLevelPriceBasis(card)).toBe("low");
  });

  it("falls back to 'legacy' when there is no usable by-finish JSON", () => {
    expect(
      tcgCardLevelPriceBasis({ tcgplayer_prices_by_finish: null, tcgplayer_price_cents: 500 }),
    ).toBe("legacy");
    expect(
      tcgCardLevelPriceBasis({ tcgplayer_prices_by_finish: {}, tcgplayer_price_cents: 500 }),
    ).toBe("legacy");
  });

  it("returns null when the product has no price at all", () => {
    expect(
      tcgCardLevelPriceBasis({ tcgplayer_prices_by_finish: null, tcgplayer_price_cents: null }),
    ).toBeNull();
  });
});
