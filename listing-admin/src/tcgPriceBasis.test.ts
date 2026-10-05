import { describe, expect, it } from "vitest";
import { tcgPrimaryCents, type TcgFinishPrices } from "./catalogTile";
import {
  NEW_RELEASE_BADGE,
  NEW_RELEASE_WINDOW_DAYS,
  isNewReleaseDate,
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
// Launch-window ("New release") layer
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-09-21T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** An ISO date string `days` before NOW. */
function releasedDaysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString().slice(0, 10);
}

describe("isNewReleaseDate", () => {
  it("flags a set released inside the window", () => {
    expect(isNewReleaseDate(releasedDaysAgo(0), NOW)).toBe(true);
    expect(isNewReleaseDate(releasedDaysAgo(5), NOW)).toBe(true);
    expect(isNewReleaseDate(releasedDaysAgo(NEW_RELEASE_WINDOW_DAYS - 1), NOW)).toBe(true);
  });

  it("stops flagging once the window has passed", () => {
    expect(isNewReleaseDate(releasedDaysAgo(NEW_RELEASE_WINDOW_DAYS + 1), NOW)).toBe(false);
    expect(isNewReleaseDate("1999-01-09", NOW)).toBe(false);
  });

  it("flags an unreleased (future-dated) set — a preorder price is the most presale of all", () => {
    expect(isNewReleaseDate(releasedDaysAgo(-14), NOW)).toBe(true);
  });

  it("stays silent on an absent or unparseable date rather than guessing", () => {
    // set_release_date_override deliberately pins some groups to NULL.
    expect(isNewReleaseDate(null, NOW)).toBe(false);
    expect(isNewReleaseDate(undefined, NOW)).toBe(false);
    expect(isNewReleaseDate("", NOW)).toBe(false);
    expect(isNewReleaseDate("not a date", NOW)).toBe(false);
  });
});

describe("tcgPriceBadges", () => {
  const labels = (badges: { label: string }[]) => badges.map((b) => b.label);

  it("shows the new-release badge on a presale row the asking badge cannot see", () => {
    // A presale row HAS market_cents, so the basis reads "market" and
    // tcgPriceBasisBadge() returns null.
    expect(tcgPriceBasisBadge("market")).toBeNull();
    expect(
      tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(2) }, NOW),
    ).toEqual([NEW_RELEASE_BADGE]);
  });

  it("shows BOTH badges on an asking-only launch price, new release first", () => {
    // Data-audit PR 3: the home carousel's #2 was a single asking listing that
    // read only "New release" under the old one-badge precedence.
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(2) }, NOW)),
    ).toEqual(["New release", "Asking"]);
    expect(
      labels(tcgPriceBadges("direct", { setReleaseDate: releasedDaysAgo(2) }, NOW)),
    ).toEqual(["New release", "Asking"]);
    // Including a future-dated (preorder) set.
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(-7) }, NOW)),
    ).toEqual(["New release", "Asking"]);
  });

  it("shows only the asking badge outside the window", () => {
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(400) }, NOW)),
    ).toEqual(["Asking"]);
  });

  it("shows only new release when the basis is unknown inside the window", () => {
    expect(
      tcgPriceBadges(null, { setReleaseDate: releasedDaysAgo(2) }, NOW),
    ).toEqual([NEW_RELEASE_BADGE]);
  });

  it("never flags sealed as a new release, but still flags an asking sealed price", () => {
    // Sealed measured 1.01x through a launch window.
    expect(
      tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(2), isSealed: true }, NOW),
    ).toEqual([]);
    expect(
      labels(tcgPriceBadges("low", { setReleaseDate: releasedDaysAgo(2), isSealed: true }, NOW)),
    ).toEqual(["Asking"]);
  });

  it("is empty for a settled market price, as before", () => {
    expect(tcgPriceBadges("market", { setReleaseDate: releasedDaysAgo(400) }, NOW)).toEqual([]);
    expect(tcgPriceBadges(null, {}, NOW)).toEqual([]);
  });
});
