import { describe, expect, it } from "vitest";
import { tcgPrimaryCents, type TcgFinishPrices } from "./catalogTile";
import {
  tcgPriceBadges,
  tcgPrimaryBasis,
  tcgPriceBasisBadge,
} from "./tcgPriceBasis";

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

// ---------------------------------------------------------------------------
// Price-discovery layer (priceDiscovery.ts), composed in via tcgPriceBadges()
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-09-21T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** An ISO date string `days` before NOW. */
function releasedDaysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString().slice(0, 10);
}

describe("tcgPriceBadges", () => {
  const labels = (badges: { label: string }[]) => badges.map((b) => b.label);

  it("shows the price-discovery chip on a presale row the asking badge cannot see", () => {
    // A presale row HAS market_cents, so the basis reads "market" and
    // tcgPriceBasisBadge() returns null.
    expect(tcgPriceBasisBadge("market")).toBeNull();
    const badges = tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(2) }, NOW);
    expect(labels(badges)).toEqual([`Price discovery · day 2`]);
  });

  it("shows BOTH badges on an asking-only launch price, price discovery first", () => {
    // Data-audit PR 3: the home carousel's #2 was a single asking listing that
    // used to read only "New release" under a one-badge precedence.
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(2) }, NOW)),
    ).toEqual(["Price discovery · day 2", "Asking"]);
    expect(
      labels(tcgPriceBadges("direct", { setReleaseDate: releasedDaysAgo(2) }, NOW)),
    ).toEqual(["Price discovery · day 2", "Asking"]);
    // Including a future-dated (preorder/presale) set.
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(-7) }, NOW)),
    ).toEqual(["Presale", "Asking"]);
  });

  it("shows only the asking badge outside the window", () => {
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(400) }, NOW)),
    ).toEqual(["Asking"]);
  });

  it("shows only the price-discovery chip when the basis is unknown inside the window", () => {
    expect(
      labels(tcgPriceBadges(null, { setReleaseDate: releasedDaysAgo(2) }, NOW)),
    ).toEqual(["Price discovery · day 2"]);
  });

  it("flags SEALED too, on the 45-day window (no longer exempt)", () => {
    // Re-measured 2026-12-01 at 1.5–1.8x at day 0 — the 1.01x figure that used
    // to exempt sealed was n=1, measured inside the launch-window price freeze.
    expect(
      labels(tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(2), isSealed: true }, NOW)),
    ).toEqual(["Price discovery · day 2"]);
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(2), isSealed: true }, NOW)),
    ).toEqual(["Price discovery · day 2", "Asking"]);
    // Past the 45-day sealed window but still inside the 60-day singles one —
    // sealed settles first.
    expect(
      labels(tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(50), isSealed: true }, NOW)),
    ).toEqual([]);
    expect(
      labels(tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(50), isSealed: false }, NOW)),
    ).toEqual(["Price discovery · day 50"]);
  });

  it("is empty for a settled market price, as before", () => {
    expect(tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(400) }, NOW)).toEqual([]);
    expect(tcgPriceBadges(null, {}, NOW)).toEqual([]);
  });
});
