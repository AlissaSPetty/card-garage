import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardPricingPanel, { type PricingCardInfo, type SoldCompDisplayRow } from "./CardPricingPanel";

/**
 * Price-discovery PR 6: the eBay Sold card notes an observed comp that still
 * includes launch-week sales (market_sold_comps.launch_week_included), and the
 * trust meter stops calling a launch-week disagreement a possible wrong match.
 */

const NOW = Date.parse("2026-11-20T12:00:00Z");

function card(over: Partial<PricingCardInfo> = {}): PricingCardInfo {
  return {
    name: "Test Card",
    series: "Mega Evolution",
    card_set: "ME06: Delta Reign",
    card_number: "001/120",
    tcgplayer_price_cents: 1000,
    tcgplayer_prices_by_finish: { Normal: { market_cents: 1000, low_cents: 900, high_cents: 3000, direct_cents: null } },
    set_release_date: "2025-01-01",
    ...over,
  };
}

function sold(over: Partial<SoldCompDisplayRow> = {}): SoldCompDisplayRow {
  return {
    card_type: "Normal",
    average_price_cents: 1100,
    sample_size: 6,
    updated_at: new Date(NOW - 3600_000).toISOString(),
    source: "observed",
    source_confidence: 0.9,
    last_checked_at: new Date(NOW - 3600_000).toISOString(),
    last_verified_empty_at: null,
    min_price_cents: 900,
    max_price_cents: 1300,
    most_recent_sold_price_cents: null,
    most_recent_sold_end_at: null,
    ...over,
  };
}

function renderPanel(c: PricingCardInfo, row: SoldCompDisplayRow) {
  return render(
    <CardPricingPanel
      card={c}
      cardLoading={false}
      soldLoading={false}
      soldByFinish={{ Normal: row }}
      activeFinishes={["Normal"]}
    />,
  );
}

describe("CardPricingPanel — launch-week sales note (PR 6)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows the note only when launch_week_included is true", () => {
    const { unmount } = renderPanel(card(), sold({ launch_week_included: true }));
    expect(screen.getByText("Includes launch-week sales")).toBeInTheDocument();
    unmount();
    const off = renderPanel(card(), sold({ launch_week_included: false }));
    expect(screen.queryByText("Includes launch-week sales")).toBeNull();
    off.unmount();
    // Absent (public-pages does not select it) = no note.
    renderPanel(card(), sold());
    expect(screen.queryByText("Includes launch-week sales")).toBeNull();
  });

  it("does not show 'possible wrong match' for a launch-week disagreement (day 3), but does on day 8+", () => {
    // 2.5x a $10 market, PriceCharting: uncorroborated outside launch week.
    const pc = sold({ source: "pricecharting", sample_size: null, average_price_cents: 2500 });
    const { container, unmount } = renderPanel(card({ set_release_date: "2026-11-17" }), pc);
    expect(container.innerHTML).not.toMatch(/possible wrong match/);
    unmount();
    const later = renderPanel(card({ set_release_date: "2026-11-10" }), pc);
    // The reason line lives in the trust meter's tooltip/receipt text.
    expect(later.container.innerHTML).toMatch(/possible wrong match/);
  });
});
