import { describe, expect, it } from "vitest";
import {
  LAUNCH_WEEK_LAST_DAY,
  PRICE_DISCOVERY_SINGLES_DAYS,
  PRICE_DISCOVERY_SEALED_DAYS,
  priceDiscoveryDay,
  priceDiscoveryPhase,
  inLaunchWeek,
  inPriceDiscoveryWindow,
  priceDiscoveryBadge,
  soldHeadlineFor,
  tcgMetaDescriptionPhrase,
} from "./priceDiscovery";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** An ISO date string `days` before NOW (whole UTC calendar days). */
function releasedDaysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString().slice(0, 10);
}

describe("priceDiscoveryDay", () => {
  it("is 0 on release day", () => {
    expect(priceDiscoveryDay(releasedDaysAgo(0), NOW)).toBe(0);
  });

  it("counts whole UTC calendar days since release", () => {
    expect(priceDiscoveryDay(releasedDaysAgo(1), NOW)).toBe(1);
    expect(priceDiscoveryDay(releasedDaysAgo(7), NOW)).toBe(7);
    expect(priceDiscoveryDay(releasedDaysAgo(8), NOW)).toBe(8);
    expect(priceDiscoveryDay(releasedDaysAgo(44), NOW)).toBe(44);
    expect(priceDiscoveryDay(releasedDaysAgo(45), NOW)).toBe(45);
    expect(priceDiscoveryDay(releasedDaysAgo(59), NOW)).toBe(59);
    expect(priceDiscoveryDay(releasedDaysAgo(60), NOW)).toBe(60);
  });

  it("is negative for a not-yet-released (presale) date", () => {
    expect(priceDiscoveryDay(releasedDaysAgo(-1), NOW)).toBe(-1);
    expect(priceDiscoveryDay(releasedDaysAgo(-14), NOW)).toBe(-14);
  });

  it("spans a leap day correctly", () => {
    // 2028-02-29 is a leap day. 10 days before it is 2028-02-19.
    const asOf = Date.parse("2028-02-29T00:00:00Z");
    expect(priceDiscoveryDay("2028-02-19", asOf)).toBe(10);
    // Crossing OVER the leap day: day before release is still day -1 no
    // matter whether the preceding month had 28 or 29 days.
    const dayBefore = Date.parse("2028-02-28T00:00:00Z");
    expect(priceDiscoveryDay("2028-02-29", dayBefore)).toBe(-1);
  });

  it("is null for a NULL/absent/unparseable release date", () => {
    expect(priceDiscoveryDay(null, NOW)).toBeNull();
    expect(priceDiscoveryDay(undefined, NOW)).toBeNull();
    expect(priceDiscoveryDay("", NOW)).toBeNull();
    expect(priceDiscoveryDay("not a date", NOW)).toBeNull();
  });
});

describe("priceDiscoveryPhase", () => {
  it("every boundary for a SINGLE (60-day window)", () => {
    expect(priceDiscoveryPhase(releasedDaysAgo(-1), false, NOW)).toBe("presale");
    expect(priceDiscoveryPhase(releasedDaysAgo(0), false, NOW)).toBe("launch_week");
    expect(priceDiscoveryPhase(releasedDaysAgo(LAUNCH_WEEK_LAST_DAY), false, NOW)).toBe(
      "launch_week",
    );
    expect(priceDiscoveryPhase(releasedDaysAgo(LAUNCH_WEEK_LAST_DAY + 1), false, NOW)).toBe(
      "discovery",
    );
    expect(priceDiscoveryPhase(releasedDaysAgo(44), false, NOW)).toBe("discovery");
    expect(priceDiscoveryPhase(releasedDaysAgo(45), false, NOW)).toBe("discovery");
    expect(priceDiscoveryPhase(releasedDaysAgo(PRICE_DISCOVERY_SINGLES_DAYS - 1), false, NOW)).toBe(
      "discovery",
    );
    expect(priceDiscoveryPhase(releasedDaysAgo(PRICE_DISCOVERY_SINGLES_DAYS), false, NOW)).toBe(
      "settled",
    );
  });

  it("sealed settles sooner (45-day window) — same day, different phase than a single", () => {
    expect(priceDiscoveryPhase(releasedDaysAgo(44), true, NOW)).toBe("discovery");
    expect(priceDiscoveryPhase(releasedDaysAgo(PRICE_DISCOVERY_SEALED_DAYS - 1), true, NOW)).toBe(
      "discovery",
    );
    expect(priceDiscoveryPhase(releasedDaysAgo(PRICE_DISCOVERY_SEALED_DAYS), true, NOW)).toBe(
      "settled",
    );
    // Day 50: settled for sealed, still discovery for a single.
    expect(priceDiscoveryPhase(releasedDaysAgo(50), true, NOW)).toBe("settled");
    expect(priceDiscoveryPhase(releasedDaysAgo(50), false, NOW)).toBe("discovery");
  });

  it("is 'null' for a NULL release date — no phase, no label", () => {
    expect(priceDiscoveryPhase(null, false, NOW)).toBe("null");
    expect(priceDiscoveryPhase(null, true, NOW)).toBe("null");
  });
});

describe("inLaunchWeek / inPriceDiscoveryWindow", () => {
  it("inLaunchWeek is true only for presale/launch_week", () => {
    expect(inLaunchWeek("presale")).toBe(true);
    expect(inLaunchWeek("launch_week")).toBe(true);
    expect(inLaunchWeek("discovery")).toBe(false);
    expect(inLaunchWeek("settled")).toBe(false);
    expect(inLaunchWeek("null")).toBe(false);
  });

  it("inPriceDiscoveryWindow covers the full window, settled/null excluded", () => {
    expect(inPriceDiscoveryWindow("presale")).toBe(true);
    expect(inPriceDiscoveryWindow("launch_week")).toBe(true);
    expect(inPriceDiscoveryWindow("discovery")).toBe(true);
    expect(inPriceDiscoveryWindow("settled")).toBe(false);
    expect(inPriceDiscoveryWindow("null")).toBe(false);
  });
});

describe("priceDiscoveryBadge", () => {
  it("presale -> 'Presale', calm tone, no forecast language", () => {
    const badge = priceDiscoveryBadge("presale", -3);
    expect(badge?.label).toBe("Presale");
    expect(badge?.shortLabel).toBe("Presale");
    expect(badge?.variant).toBe("neutral");
    expect(badge?.title).not.toMatch(/will settle|typically drops|⚠|inflated/i);
  });

  it("launch_week/discovery -> 'Price discovery · day N', short label 'Day N'", () => {
    const badge = priceDiscoveryBadge("launch_week", 3);
    expect(badge?.label).toBe("Price discovery · day 3");
    expect(badge?.shortLabel).toBe("Day 3");
    expect(badge?.variant).toBe("neutral");
    expect(badge?.title).not.toMatch(/will settle|typically drops|⚠|inflated/i);

    const later = priceDiscoveryBadge("discovery", 44);
    expect(later?.label).toBe("Price discovery · day 44");
    expect(later?.shortLabel).toBe("Day 44");
  });

  it("settled/null -> no badge", () => {
    expect(priceDiscoveryBadge("settled", 90)).toBeNull();
    expect(priceDiscoveryBadge("null", null)).toBeNull();
  });
});

describe("soldHeadlineFor", () => {
  const baseRow = {
    average_price_cents: 1000,
    sample_size: 12,
    source: "observed",
    most_recent_sold_price_cents: 2500,
    most_recent_sold_end_at: null as string | null,
  };

  it("default outside the price-discovery window (settled/null), even with a recent dated sale", () => {
    const row = { ...baseRow, most_recent_sold_end_at: new Date(NOW - 2 * DAY_MS).toISOString() };
    expect(soldHeadlineFor(row, "settled", NOW)).toEqual({ kind: "default" });
    expect(soldHeadlineFor(row, "null", NOW)).toEqual({ kind: "default" });
  });

  it("leads with the last sale when dated and within 14 days, in window", () => {
    const row = { ...baseRow, most_recent_sold_end_at: new Date(NOW - 3 * DAY_MS).toISOString() };
    const headline = soldHeadlineFor(row, "discovery", NOW);
    expect(headline).toEqual({
      kind: "last_sale",
      cents: 2500,
      daysAgo: 3,
      medianCents: 1000,
      sampleSize: 12,
    });
  });

  it("falls back to default when the dated sale is stale (> 14 days)", () => {
    const row = { ...baseRow, most_recent_sold_end_at: new Date(NOW - 15 * DAY_MS).toISOString() };
    expect(soldHeadlineFor(row, "launch_week", NOW)).toEqual({ kind: "default" });
  });

  it("labels an undated PriceCharting aggregate instead of inventing a last-sale line", () => {
    const row = { ...baseRow, source: "pricecharting", most_recent_sold_end_at: null };
    expect(soldHeadlineFor(row, "discovery", NOW)).toEqual({
      kind: "undated_pricecharting",
      cents: 1000,
    });
  });

  it("Browse (undated, non-PriceCharting) stays default — its existing estimate badge is enough", () => {
    const row = { ...baseRow, source: "browse_estimate", most_recent_sold_end_at: null };
    expect(soldHeadlineFor(row, "discovery", NOW)).toEqual({ kind: "default" });
  });

  it("null/undefined row -> default", () => {
    expect(soldHeadlineFor(null, "discovery", NOW)).toEqual({ kind: "default" });
    expect(soldHeadlineFor(undefined, "discovery", NOW)).toEqual({ kind: "default" });
  });

  it("boundary: exactly 14 days ago still leads with the last sale", () => {
    const row = { ...baseRow, most_recent_sold_end_at: new Date(NOW - 14 * DAY_MS).toISOString() };
    expect(soldHeadlineFor(row, "discovery", NOW).kind).toBe("last_sale");
  });
});

describe("tcgMetaDescriptionPhrase", () => {
  it("phrase table across every phase", () => {
    expect(tcgMetaDescriptionPhrase("presale", -3, "$12.34")).toBe(
      "TCGplayer presale price $12.34.",
    );
    expect(tcgMetaDescriptionPhrase("launch_week", 3, "$12.34")).toBe(
      "TCGplayer price $12.34 (price discovery, day 3 — new-release prices are still settling).",
    );
    expect(tcgMetaDescriptionPhrase("discovery", 44, "$12.34")).toBe(
      "TCGplayer price $12.34 (price discovery, day 44 — new-release prices are still settling).",
    );
    expect(tcgMetaDescriptionPhrase("settled", 90, "$12.34")).toBe("TCGplayer market $12.34.");
    expect(tcgMetaDescriptionPhrase("null", null, "$12.34")).toBe("TCGplayer market $12.34.");
  });

  it("never implies a forecast", () => {
    for (const [phase, day] of [
      ["presale", -3],
      ["launch_week", 3],
      ["discovery", 44],
      ["settled", 90],
      ["null", null],
    ] as const) {
      expect(tcgMetaDescriptionPhrase(phase, day, "$1.00")).not.toMatch(
        /will settle|typically drops|⚠|inflated/i,
      );
    }
  });
});
