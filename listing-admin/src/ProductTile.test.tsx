import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onlyAt, ProductTile, type ProductTileRow } from "./ProductTile";

vi.mock("./supabaseClient", () => ({ supabase: {} }));

const row = (over: Partial<ProductTileRow> = {}): ProductTileRow => ({
  id: "a",
  name: "Mew",
  image_url: null,
  card_set: "ME06: Delta Reign",
  tcgplayer_price_cents: 1250,
  tcgplayer_prices_by_finish: { Normal: { market_cents: 1250 } },
  set_release_date: "2020-01-01",
  ...over,
});
const show = (props: Parameters<typeof ProductTile>[0]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ProductTile {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("ProductTile", () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-12-29T12:00:00Z") }));
  afterEach(() => void vi.useRealTimers());

  it("shows a settled market price with no label", () => {
    show({ row: row() });
    expect(screen.getByText("$12.50")).toBeInTheDocument();
    expect(screen.queryByText(/asking|settling|Presale/)).toBeNull();
  });

  it("says asking when TCGplayer only has a listing price", () => {
    show({ row: row({ tcgplayer_prices_by_finish: { Normal: { market_cents: null, low_cents: 900 } } }) });
    expect(screen.getByText("asking")).toBeInTheDocument();
    expect(screen.getByText(/\$9/)).toBeInTheDocument();
  });

  it("says asking for a box with only a listing, and not for one with a market price", () => {
    show({ row: row({ tcgplayer_prices_by_finish: { Normal: { market_cents: null, low_cents: 1250 } } }), box: true });
    expect(screen.getByText("asking")).toBeInTheDocument();
    show({ row: row({ id: "b" }), box: true });
    expect(screen.getAllByText("asking")).toHaveLength(1);
  });

  it("labels new and unreleased prices, cards and boxes alike", () => {
    show({ row: row({ set_release_date: "2026-12-20" }) });
    expect(screen.getByText("Still settling")).toBeInTheDocument();
    show({ row: row({ id: "b", set_release_date: "2027-02-06" }), box: true });
    expect(screen.getByText("Presale")).toBeInTheDocument();
  });

  it("shortens a box's name inside its set and names the only store", () => {
    show({ row: row({ name: "Delta Reign Pokemon Center Elite Trainer Box (Exclusive)" }), box: true });
    expect(screen.getByRole("link", { name: /^Pokemon Center Elite/ })).toHaveAttribute("href", "/card/a");
    expect(screen.getByText("Only at Pokémon Center")).toBeInTheDocument();
  });

  it("knows the store names the catalog uses", () => {
    expect(onlyAt("Costco 3 Pack")).toBe("Costco");
    expect(onlyAt("Sams Club Bundle")).toBe("Sam’s Club");
    expect(onlyAt("Target Exclusive Tin")).toBe("Target");
    expect(onlyAt("Booster Box")).toBeNull();
  });
});
