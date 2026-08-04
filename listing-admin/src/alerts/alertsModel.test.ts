import { describe, it, expect } from "vitest";
import type { AlertSubscription } from "../useAlerts";
import {
  alertCounts,
  alertSide,
  bestDealByCard,
  buildAlertRows,
  buildSparkGeometry,
  friendlyAlertError,
  isSealedCardNumber,
  pctAway,
  priceSuggestions,
  rowMatchesFilter,
  rowMatchesQuery,
  seriesValuesFor,
  type AlertCardMeta,
  type AlertDeal,
  type AlertHistoryPoint,
  type AlertSoldComp,
} from "./alertsModel";

function alert(over: Partial<AlertSubscription> & { id: string; pokemon_card_image_id: string }): AlertSubscription {
  return {
    card_type: "Normal",
    alert_kind: "sold_above",
    threshold_cents: 10000,
    grading_company: null,
    grade: null,
    last_triggered_at: null,
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function meta(over: Partial<AlertCardMeta> & { id: string }): AlertCardMeta {
  return {
    name: "Card " + over.id,
    cardNumber: "1/100",
    cardSet: "Base",
    imageUrl: null,
    tcgPriceCents: null,
    deltaByFinish: { Normal: null, Holo: null, "Reverse Holo": null },
    ...over,
  };
}

describe("isSealedCardNumber", () => {
  it("treats null/blank/whitespace as sealed", () => {
    expect(isSealedCardNumber(null)).toBe(true);
    expect(isSealedCardNumber("")).toBe(true);
    expect(isSealedCardNumber("   ")).toBe(true);
  });
  it("treats a real number as a single", () => {
    expect(isSealedCardNumber("125/197")).toBe(false);
  });
});

describe("alertSide", () => {
  it("maps kinds to sides, folding graded onto up/down", () => {
    expect(alertSide("sold_above")).toBe("up");
    expect(alertSide("sold_below")).toBe("down");
    expect(alertSide("graded_sold_above")).toBe("up");
    expect(alertSide("graded_sold_below")).toBe("down");
    expect(alertSide("hot_mover_enter")).toBe("hot");
  });
});

describe("pctAway", () => {
  it("computes distance still to travel for up and down", () => {
    expect(pctAway("up", 11300, 10000)).toBe(13); // 13% above current
    expect(pctAway("down", 8500, 10000)).toBe(15); // 15% below current
  });
  it("returns null for hot, missing threshold, or non-positive price", () => {
    expect(pctAway("hot", 100, 100)).toBeNull();
    expect(pctAway("up", null, 100)).toBeNull();
    expect(pctAway("up", 100, 0)).toBeNull();
    expect(pctAway("up", 100, null)).toBeNull();
  });
});

describe("buildAlertRows", () => {
  const cardMeta = new Map<string, AlertCardMeta>([
    ["c1", meta({ id: "c1", name: "Charizard", cardNumber: "125/197", tcgPriceCents: 20000, deltaByFinish: { Normal: 700, Holo: null, "Reverse Holo": null } })],
    ["s1", meta({ id: "s1", name: "Booster Box", cardNumber: null, tcgPriceCents: 13000, deltaByFinish: { Normal: null, Holo: null, "Reverse Holo": null } })],
  ]);
  const sold = new Map<string, AlertSoldComp>([
    ["c1::Normal", { cardId: "c1", cardType: "Normal", averagePriceCents: 21200, sampleSize: 8, source: "ebay_sold" }],
  ]);

  it("buckets singles and sealed, one row per card with a chip per alert", () => {
    const alerts = [
      alert({ id: "a1", pokemon_card_image_id: "c1", alert_kind: "sold_above", threshold_cents: 24000 }),
      alert({ id: "a2", pokemon_card_image_id: "c1", alert_kind: "sold_below", threshold_cents: 18000 }),
      alert({ id: "a3", pokemon_card_image_id: "s1", alert_kind: "sold_below", threshold_cents: 11500 }),
    ];
    const { singles, sealed } = buildAlertRows(alerts, cardMeta, sold, []);
    expect(singles).toHaveLength(1);
    expect(sealed).toHaveLength(1);
    const c1 = singles[0];
    expect(c1.chips).toHaveLength(2);
    expect(c1.hasUp).toBe(true);
    expect(c1.hasDown).toBe(true);
    // Uses the sold average for the primary finish, not the TCG fallback.
    expect(c1.currentPriceCents).toBe(21200);
    expect(c1.deltaCents).toBe(700);
    // Sealed row falls back to TCG price (no sold comp).
    expect(sealed[0].currentPriceCents).toBe(13000);
    expect(sealed[0].isSealed).toBe(true);
  });

  it("orders chips up-before-down", () => {
    const alerts = [
      alert({ id: "a2", pokemon_card_image_id: "c1", alert_kind: "sold_below", threshold_cents: 18000 }),
      alert({ id: "a1", pokemon_card_image_id: "c1", alert_kind: "sold_above", threshold_cents: 24000 }),
    ];
    const { singles } = buildAlertRows(alerts, cardMeta, sold, []);
    expect(singles[0].chips.map((c) => c.side)).toEqual(["up", "down"]);
  });

  it("sorts recently-fired rows first", () => {
    const alerts = [
      alert({ id: "a1", pokemon_card_image_id: "c1" }),
      alert({ id: "a3", pokemon_card_image_id: "s1", last_triggered_at: "2026-07-30T00:00:00Z" }),
    ];
    // both are different buckets, so sort within a bucket: add a second single
    const cardMeta2 = new Map(cardMeta);
    cardMeta2.set("c2", meta({ id: "c2", name: "Pikachu", cardNumber: "58/102" }));
    const alerts2 = [
      alert({ id: "a1", pokemon_card_image_id: "c1", last_triggered_at: null }),
      alert({ id: "a4", pokemon_card_image_id: "c2", last_triggered_at: "2026-07-31T00:00:00Z" }),
    ];
    const { singles } = buildAlertRows(alerts2, cardMeta2, sold, []);
    expect(singles[0].cardId).toBe("c2"); // fired first
    void alerts;
  });

  it("labels a chip's finish only when the card spans more than one finish", () => {
    const alerts = [
      alert({ id: "a1", pokemon_card_image_id: "c1", card_type: "Normal", alert_kind: "sold_above" }),
      alert({ id: "a2", pokemon_card_image_id: "c1", card_type: "Holo", alert_kind: "sold_below" }),
    ];
    const { singles } = buildAlertRows(alerts, cardMeta, sold, []);
    expect(singles[0].chips.every((c) => c.finishLabel != null)).toBe(true);

    const single = buildAlertRows(
      [alert({ id: "a1", pokemon_card_image_id: "c1" })],
      cardMeta,
      sold,
      [],
    ).singles[0];
    expect(single.chips[0].finishLabel).toBeNull();
  });

  it("seeds a row for a watched card with no alert (empty chip list)", () => {
    // The Wishlist tab passes watched card ids as extraCardIds so a watched
    // but un-alerted card still renders a row — just "+ ADD", no chips.
    const { singles } = buildAlertRows([], cardMeta, sold, [], ["c1"]);
    expect(singles).toHaveLength(1);
    expect(singles[0].cardId).toBe("c1");
    expect(singles[0].chips).toHaveLength(0);
    expect(singles[0].currentPriceCents).toBe(21200); // still resolves market data
  });

  it("does not duplicate a card that is both watched and alerted", () => {
    const alerts = [alert({ id: "a1", pokemon_card_image_id: "c1", alert_kind: "sold_above" })];
    const { singles } = buildAlertRows(alerts, cardMeta, sold, [], ["c1"]);
    expect(singles).toHaveLength(1);
    expect(singles[0].chips).toHaveLength(1);
  });

  it("buckets a watched sealed product into the sealed list", () => {
    const { singles, sealed } = buildAlertRows([], cardMeta, sold, [], ["s1"]);
    expect(singles).toHaveLength(0);
    expect(sealed).toHaveLength(1);
    expect(sealed[0].isSealed).toBe(true);
  });
});

describe("seriesValuesFor", () => {
  const hist: AlertHistoryPoint[] = [
    { cardId: "c1", cardType: "Normal", series: "tcgplayer", priceCents: 100, observedAt: "2026-07-01" },
    { cardId: "c1", cardType: "Normal", series: "ebay_sold", priceCents: 210, observedAt: "2026-07-02" },
    { cardId: "c1", cardType: "Normal", series: "ebay_sold", priceCents: 220, observedAt: "2026-07-03" },
    { cardId: "c1", cardType: "Holo", series: "ebay_sold", priceCents: 999, observedAt: "2026-07-02" },
    { cardId: "c2", cardType: "Normal", series: "ebay_sold", priceCents: 5, observedAt: "2026-07-02" },
  ];
  it("prefers sold points and filters by card+finish, oldest first", () => {
    expect(seriesValuesFor(hist, "c1", "Normal")).toEqual([210, 220]);
  });
  it("falls back to tcgplayer when there are fewer than two sold points", () => {
    const sparse: AlertHistoryPoint[] = [
      { cardId: "c1", cardType: "Normal", series: "tcgplayer", priceCents: 100, observedAt: "2026-07-01" },
      { cardId: "c1", cardType: "Normal", series: "tcgplayer", priceCents: 110, observedAt: "2026-07-02" },
      { cardId: "c1", cardType: "Normal", series: "ebay_sold", priceCents: 210, observedAt: "2026-07-03" },
    ];
    expect(seriesValuesFor(sparse, "c1", "Normal")).toEqual([100, 110]);
  });
});

describe("buildSparkGeometry", () => {
  it("returns null for fewer than two points", () => {
    expect(buildSparkGeometry([100], [])).toBeNull();
    expect(buildSparkGeometry([], [])).toBeNull();
  });
  it("reports direction from first→last and keeps thresholds on-canvas", () => {
    const geo = buildSparkGeometry([100, 120], [130, 90], 150, 42)!;
    expect(geo.direction).toBe("up");
    expect(geo.thresholdYs).toHaveLength(2);
    // every y within the viewBox
    for (const y of geo.thresholdYs) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(42);
    }
    expect(geo.points.split(" ")).toHaveLength(2);
  });
  it("marks a falling series as down", () => {
    expect(buildSparkGeometry([120, 100], [])!.direction).toBe("down");
  });
});

describe("filters and counts", () => {
  const cardMeta = new Map<string, AlertCardMeta>([["c1", meta({ id: "c1", name: "Charizard" })]]);
  const rows = buildAlertRows(
    [
      alert({ id: "a1", pokemon_card_image_id: "c1", last_triggered_at: "2026-07-30T00:00:00Z" }),
      alert({ id: "a2", pokemon_card_image_id: "c1", alert_kind: "sold_below", last_triggered_at: null }),
    ],
    cardMeta,
    new Map(),
    [],
  ).singles;

  it("counts total / hit / armed across chips", () => {
    expect(alertCounts(rows)).toEqual({ total: 2, hit: 1, armed: 1 });
  });
  it("filters rows by fired state", () => {
    const row = rows[0];
    expect(rowMatchesFilter(row, "all")).toBe(true);
    expect(rowMatchesFilter(row, "hit")).toBe(true); // has one fired chip
  });
  it("matches query against name and subtitle", () => {
    expect(rowMatchesQuery(rows[0], "chari")).toBe(true);
    expect(rowMatchesQuery(rows[0], "blastoise")).toBe(false);
    expect(rowMatchesQuery(rows[0], "")).toBe(true);
  });
});

describe("priceSuggestions", () => {
  const values = [100, 150, 120, 200, 90];
  it("offers highs for up and lows for down, de-duped", () => {
    const up = priceSuggestions("up", values, null);
    expect(up.some((s) => s.label === "90D HIGH" && s.cents === 200)).toBe(true);
    const down = priceSuggestions("down", values, null);
    expect(down.some((s) => s.label === "90D LOW" && s.cents === 90)).toBe(true);
  });
  it("adds cost-based suggestions only when cost basis is known", () => {
    expect(priceSuggestions("down", values, 5000).some((s) => s.label === "WHAT I PAID" && s.cents === 5000)).toBe(true);
    expect(priceSuggestions("up", values, 5000).some((s) => s.label === "2× PAID" && s.cents === 10000)).toBe(true);
    expect(priceSuggestions("down", values, null).some((s) => s.label === "WHAT I PAID")).toBe(false);
  });
});

describe("friendlyAlertError", () => {
  it("maps a unique-violation to the exact-duplicate message", () => {
    expect(
      friendlyAlertError('duplicate key value violates unique constraint "uq_alert_subscriptions_sold"'),
    ).toBe("You already have that exact alert on this card.");
    expect(friendlyAlertError("some UNIQUE constraint failed")).toBe(
      "You already have that exact alert on this card.",
    );
  });
  it("passes other messages through unchanged (e.g. the friendly cap message)", () => {
    expect(friendlyAlertError("Alert limit reached for your plan (cap: 25)")).toBe(
      "Alert limit reached for your plan (cap: 25)",
    );
    expect(friendlyAlertError("Failed to save.")).toBe("Failed to save.");
  });
});

describe("bestDealByCard", () => {
  const deal = (over: Partial<AlertDeal> & { cardId: string }): AlertDeal => ({
    cardType: "Holo",
    ebayItemId: "v1|1|0",
    binPriceCents: 5000,
    discountPct: 30,
    ...over,
  });

  it("keeps one deal per card — the biggest discount", () => {
    const map = bestDealByCard([
      deal({ cardId: "a", discountPct: 30, ebayItemId: "a-lo" }),
      deal({ cardId: "a", discountPct: 55, ebayItemId: "a-hi" }),
      deal({ cardId: "b", discountPct: 40, ebayItemId: "b" }),
    ]);
    expect(map.size).toBe(2);
    expect(map.get("a")?.ebayItemId).toBe("a-hi");
    expect(map.get("b")?.ebayItemId).toBe("b");
  });

  it("prefers a verifiable listing (has an item id) on a discount tie", () => {
    const map = bestDealByCard([
      deal({ cardId: "a", discountPct: 40, ebayItemId: null }),
      deal({ cardId: "a", discountPct: 40, ebayItemId: "has-id" }),
    ]);
    expect(map.get("a")?.ebayItemId).toBe("has-id");
  });

  it("returns an empty map for no deals", () => {
    expect(bestDealByCard([]).size).toBe(0);
  });
});
