import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import ValueConfidenceBanner from "./ValueConfidenceBanner";
import { valueConfidence } from "./collectionMetrics";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * The banner is the platform's differentiator stated as one sentence, so these
 * cases are about the CLAIM, not the layout: a TCGplayer market price counts as
 * backed, it is never described as an eBay sale, and every segment still prints
 * its own value (the dark palette's segments sit too close in contrast for
 * colour to carry the reading).
 */

const NOW = Date.parse("2026-08-29T12:00:00Z");
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

function line(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return {
    cardId: "card-1",
    cardType: "Holo",
    quantity: 1,
    name: "Charizard",
    imageUrl: null,
    cardNumber: "004/102",
    cardSet: "Base Set",
    series: "Base",
    rarity: "Holo Rare",
    // Default: a settled set — launch-window cases set this explicitly.
    setReleaseDate: null,
    isSealed: false,
    tcgUnitCents: 10_000,
    tcgBasis: "market",
    soldUnitCents: null,
    unitValueCents: 10_000,
    lineTotalCents: 10_000,
    soldMissing: true,
    deltaCents: null,
    soldTrust: null,
    costBasisUnitCents: null,
    costBasisTotalCents: null,
    unrealizedPnlCents: null,
    valueAtAddUnitCents: null,
    valueAtAddQuantity: 0,
    acquiredAt: null,
    ...over,
  };
}

const soldComp = {
  source: "observed",
  confidence: 0.98,
  sampleSize: 12,
  updatedAt: iso(1),
  checkedAt: iso(1),
};

/** 75% TCG-market-priced, 25% backed by a real eBay sold comp. */
function mixedConfidence() {
  return valueConfidence(
    [
      line({ cardId: "a", lineTotalCents: 750_00 }),
      line({
        cardId: "b",
        lineTotalCents: 250_00,
        soldTrust: soldComp,
        soldUnitCents: 14_000,
        soldMissing: false,
      }),
    ],
    NOW,
  );
}

describe("ValueConfidenceBanner", () => {
  it("leads with backed = sold comps + market, not with sold comps alone", () => {
    render(<ValueConfidenceBanner confidence={mixedConfidence()} unbackedCount={1} />);
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(
      screen.getByText(/backed by real market prices — eBay sold comps or the TCGplayer market/),
    ).toBeInTheDocument();
  });

  it("prints each band's own dollar value beside its label", () => {
    render(<ValueConfidenceBanner confidence={mixedConfidence()} unbackedCount={1} />);
    for (const label of ["Sold comps", "Market", "Price discovery", "Estimated", "Stale >14d"]) {
      expect(screen.getByText(new RegExp(label))).toBeInTheDocument();
    }
    expect(screen.getByText("$750")).toBeInTheDocument();
    expect(screen.getByText("$250")).toBeInTheDocument();
  });

  it("never calls the TCGplayer market price an eBay sale in the receipts", async () => {
    render(<ValueConfidenceBanner confidence={mixedConfidence()} unbackedCount={1} />);
    await userEvent.click(screen.getByRole("button", { name: /See receipts/ }));

    const market = screen.getByText(/priced from a real TCGplayer market price/);
    expect(market).toHaveTextContent(/TCGplayer's own average of recent sales/);
    expect(market).toHaveTextContent(/not an eBay sold comp/);
    expect(
      screen.getByText(/no eBay sold comp yet, so it is priced from the TCGplayer market price/),
    ).toBeInTheDocument();
  });

  it("keeps an asking-only holding out of the backed figure", () => {
    const confidence = valueConfidence(
      [
        line({ cardId: "a", lineTotalCents: 400_00 }),
        // Only a TCGplayer listing (asking) price behind it.
        line({ cardId: "b", lineTotalCents: 600_00, tcgBasis: "low" }),
      ],
      NOW,
    );
    render(<ValueConfidenceBanner confidence={confidence} unbackedCount={2} />);
    expect(screen.getByText("40%")).toBeInTheDocument();
  });

  it("names the price-discovery share, keeps it in the total, and out of backed", () => {
    const confidence = valueConfidence(
      [
        line({ cardId: "a", lineTotalCents: 800_00 }),
        line({
          cardId: "b",
          lineTotalCents: 200_00,
          setReleaseDate: new Date(NOW - 3 * 86_400_000).toISOString().slice(0, 10),
        }),
      ],
      NOW,
    );
    render(<ValueConfidenceBanner confidence={confidence} unbackedCount={2} />);
    // Backed drops to the settled 80% — the price-discovery value is excluded.
    expect(screen.getByText("80%")).toBeInTheDocument();
    const caveat = screen.getByText(
      /\$200 is in price discovery — from sets released in the last 60 days/,
    );
    // Calm tone, no forecast language (A.4): never "will settle" / "typically
    // drops to" / "⚠" / "inflated".
    expect(caveat).not.toHaveTextContent(/settle/);
    expect(caveat).not.toHaveTextContent(/inflated/);
    // ...but it is still counted, and the copy says so.
    expect(caveat).toHaveTextContent(/counted in your total as-is/);
  });

  it("stays silent about price discovery when nothing in the portfolio is new", () => {
    render(<ValueConfidenceBanner confidence={mixedConfidence()} unbackedCount={1} />);
    expect(screen.queryByText(/is in price discovery/)).toBeNull();
  });

  it("renders nothing for a portfolio with no value to describe", () => {
    const { container } = render(
      <ValueConfidenceBanner confidence={valueConfidence([], NOW)} unbackedCount={0} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
