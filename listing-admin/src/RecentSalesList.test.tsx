import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import RecentSalesList, { type RecentSale } from "./RecentSalesList";

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(n: number): string {
  return new Date(Date.now() - n * DAY_MS).toISOString();
}

describe("RecentSalesList", () => {
  it("renders nothing for an empty list", () => {
    const { container } = render(<RecentSalesList sales={[]} releaseDate={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders price and finish for each sale, most-recent-first order preserved", () => {
    const sales: RecentSale[] = [
      { observed_at: daysAgo(1), price_cents: 1234, card_type: "Holo" },
      { observed_at: daysAgo(5), price_cents: 500, card_type: "Normal" },
    ];
    render(<RecentSalesList sales={sales} releaseDate={null} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("$12.34");
    expect(items[0]).toHaveTextContent("Holo");
    expect(items[1]).toHaveTextContent("$5.00");
    expect(items[1]).toHaveTextContent("Normal");
  });

  it("tags a sale from before release day 'presale'", () => {
    const releaseDate = daysAgo(-3).slice(0, 10); // releases 3 days from now
    const sales: RecentSale[] = [
      { observed_at: daysAgo(5), price_cents: 1000, card_type: "Normal" },
    ];
    render(<RecentSalesList sales={sales} releaseDate={releaseDate} />);
    expect(screen.getByText("presale")).toBeInTheDocument();
  });

  it("tags a sale from days 0-7 'launch week'", () => {
    const releaseDate = daysAgo(10).slice(0, 10);
    const sales: RecentSale[] = [
      // Observed 5 days ago, release was 10 days ago -> day 5, launch week.
      { observed_at: daysAgo(5), price_cents: 1000, card_type: "Normal" },
    ];
    render(<RecentSalesList sales={sales} releaseDate={releaseDate} />);
    expect(screen.getByText("launch week")).toBeInTheDocument();
  });

  it("leaves a settled-era sale untagged", () => {
    const releaseDate = daysAgo(90).slice(0, 10);
    const sales: RecentSale[] = [
      { observed_at: daysAgo(1), price_cents: 1000, card_type: "Normal" },
    ];
    render(<RecentSalesList sales={sales} releaseDate={releaseDate} />);
    expect(screen.queryByText("presale")).toBeNull();
    expect(screen.queryByText("launch week")).toBeNull();
  });

  it("leaves every sale untagged when the release date is unknown", () => {
    const sales: RecentSale[] = [
      { observed_at: daysAgo(1), price_cents: 1000, card_type: "Normal" },
    ];
    render(<RecentSalesList sales={sales} releaseDate={null} />);
    expect(screen.queryByText("presale")).toBeNull();
    expect(screen.queryByText("launch week")).toBeNull();
  });
});
