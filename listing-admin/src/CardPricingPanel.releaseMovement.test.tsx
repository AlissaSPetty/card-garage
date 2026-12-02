import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardPricingPanel, { type PricingCardInfo } from "./CardPricingPanel";

/** Price-discovery plan A.3: the "since release week" line in the TCGplayer card. */

const NOW = Date.parse("2026-11-20T12:00:00Z"); // ME06 (2026-11-06) day 14

function card(over: Partial<PricingCardInfo> = {}): PricingCardInfo {
  return {
    name: "Test Card",
    series: "Mega Evolution",
    card_set: "ME06: Delta Reign",
    card_number: "001/120",
    tcgplayer_price_cents: 13124,
    tcgplayer_prices_by_finish: {
      Normal: { market_cents: 13124, low_cents: 12000, high_cents: 15000, direct_cents: null },
    },
    set_release_date: "2026-11-06",
    ...over,
  };
}

function renderPanel(c: PricingCardInfo, ref?: Record<string, number>) {
  return render(
    <CardPricingPanel
      card={c}
      cardLoading={false}
      soldLoading={false}
      soldByFinish={{}}
      activeFinishes={["Normal"]}
      releaseReferenceByFinish={ref}
    />,
  );
}

describe("CardPricingPanel — movement since release (A.3)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("shows the movement line in window against the market price", () => {
    renderPanel(card(), { Normal: 46658 });
    expect(screen.getByText("Down 72% since release week ($466.58 → $131.24)")).toBeInTheDocument();
  });

  it("says 'since release' during launch week", () => {
    vi.setSystemTime(Date.parse("2026-11-10T12:00:00Z")); // day 4
    renderPanel(card(), { Normal: 15000 });
    expect(screen.getByText(/since release \(/)).toBeInTheDocument();
  });

  it("shows nothing without a reference, on a settled card, or on release day", () => {
    const { unmount } = renderPanel(card());
    expect(screen.queryByText(/since release/)).toBeNull();
    unmount();

    const settled = renderPanel(card({ set_release_date: "2025-01-01" }), { Normal: 46658 });
    expect(screen.queryByText(/since release/)).toBeNull();
    settled.unmount();

    vi.setSystemTime(Date.parse("2026-11-06T15:00:00Z"));
    renderPanel(card(), { Normal: 46658 });
    expect(screen.queryByText(/since release/)).toBeNull();
  });
});
