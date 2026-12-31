import type { Session } from "@supabase/supabase-js";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "./HomePage";

const h = vi.hoisted(() => ({
  owned: { ids: [] as string[], isPending: false, isError: false, refetch: vi.fn() },
  binderId: null as string | null,
  cards: {} as Record<string, unknown[]>,
  deals: [] as unknown[],
  value: { lines: [], totals: { totalValueCents: 843000 }, isLoading: false, error: null, partialError: null } as Record<string, unknown>,
}));

vi.mock("./supabaseClient", () => ({
  supabase: { from: () => ({ select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) }) },
}));
vi.mock("./useSetData", () => ({
  useNewestSetName: () => ({ data: "ME05: New", isPending: false }),
  useOwnedIds: () => h.owned,
  useSetCards: (set: string | null) => ({ data: h.cards[set ?? ""] ?? [], isPending: false, isError: false }),
  useSetBoxes: () => ({ data: [] }),
}));
vi.mock("./useCardDetailPrefetch", () => ({
  useCardDetailPrefetch: () => ({ prefetchCardDetail: vi.fn(), cancelPrefetchCardDetail: vi.fn() }),
}));
vi.mock("./useMovers", () => ({
  useMovers: () => ({
    isPending: false,
    data: [{ id: "m", name: "Lucario", image_url: null, tcgplayer_price_cents: 299800, deltaCents: 25500 }],
  }),
}));
vi.mock("./useDealFinder", () => ({ DEFAULT_DEAL_FILTERS: {}, useDealFinder: () => ({ data: h.deals }) }));
vi.mock("./usePortfolioValuation", () => ({ usePortfolioValuation: () => h.value }));
vi.mock("./activeCollection", async (orig) => ({
  ...(await orig<typeof import("./activeCollection")>()),
  useActiveCollection: () => ({ collectionId: h.binderId, binderId: h.binderId, collection: { name: h.binderId ? "Trade Binder" : "My Collection" } }),
}));
vi.mock("./DowngradeCountdownBanner", () => ({ default: () => <p>billing notice</p> }));

const session = { user: { id: "u" } } as Session;
const card = (id: string) => ({ id, name: id, image_url: "x.png", tcgplayer_price_cents: 100, card_number: "1/2" });
const line = (name: string, cents: number, over = {}) => ({
  cardId: name, cardType: "Holo", quantity: 1, name, imageUrl: null, cardNumber: null, cardSet: "Jungle",
  isSealed: false, unitValueCents: cents, lineTotalCents: cents, deltaCents: null, soldTrust: null, setReleaseDate: null, ...over,
});
const deal = (over = {}) => ({
  pokemon_card_image_id: "d", card_type: "Normal", name: "Gengar ex", card_number: "108/112", image_url: null,
  bin_price_cents: 84000, headline_savings_cents: 30000, headline_discount_pct: 26,
  bin_listing_url: "https://www.ebay.com/itm/1", bin_updated_at: new Date().toISOString(), ...over,
});
const show = (s: Session | null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <HomePage session={s} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  Object.assign(h.owned, { ids: [], isPending: false, isError: false });
  h.binderId = null;
  h.cards = { "ME05: New": [card("a"), card("b"), card("c")] };
  h.deals = [];
  Object.assign(h.value, { lines: [line("Mew", 5000)], error: null, partialError: null });
});

describe("HomePage", () => {
  it("signed out: the pitch, one way in, movers, nothing personal", () => {
    show(null);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Skip the estimate. See the trade.");
    expect(screen.getByRole("link", { name: "Start your collection" })).toHaveAttribute("href", "/auth");
    expect(screen.getByText("Lucario")).toBeInTheDocument();
    expect(screen.queryByText("My Collection")).toBeNull();
  });

  it("new account: search, import, or the newest set", () => {
    show(session);
    expect(screen.getByRole("link", { name: "Find your first card" })).toHaveAttribute("href", "/search");
    expect(screen.getByRole("link", { name: "Import a spreadsheet" })).toHaveAttribute("href", "/collection/import");
    expect(screen.getByText("0 of 3 collected")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the set" })).toHaveAttribute("href", "/set?set=ME05%3A+New");
  });

  it("never shows the new-account page to someone whose collection failed to load", () => {
    h.owned.isError = true;
    show(session);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("We can’t load your collection");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(h.owned.refetch).toHaveBeenCalled();
  });

  it("leads with the total and the 25 most valuable items, cards and boxes together", () => {
    h.owned.ids = ["a"];
    h.value.lines = [
      line("Booster Box", 90000, { isSealed: true }),
      line("Charizard", 25000, { quantity: 2, lineTotalCents: 50000, tcgBasis: "low" }),
      ...Array.from({ length: 24 }, (_, i) => line(`Card${i + 1}`, 4000 - i)),
    ];
    show(session);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your collection is worth $8,430");
    const top = screen.getByRole("region", { name: "Your most valuable items" });
    expect(within(top).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(
      ["Booster Box", "Charizard", ...Array.from({ length: 23 }, (_, i) => `Card${i + 1}`)].map((n) => `/card/${n}`),
    );
    expect(within(top).getByText("2 at $250 each")).toBeInTheDocument();
    expect(within(top).getByText("$500 total")).toBeInTheDocument();
    expect(within(top).queryByText(/estimate|asking price/i)).toBeNull();
    // One copy: just its price.
    expect(within(top).getByText("$900")).toBeInTheDocument();
    expect(within(top).getAllByText("In your collection")).toHaveLength(25);
    expect(screen.getByRole("link", { name: "See your whole collection" })).toHaveAttribute("href", "/collection");
    expect(screen.getByText("billing notice")).toBeInTheDocument();
    expect(screen.getByText("1. Lucario")).toBeInTheDocument();
  });

  it("names the binder when one is open", () => {
    h.owned.ids = ["a"];
    h.binderId = "b";
    show(session);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Trade Binder is worth $8,430");
    expect(screen.getByRole("region", { name: "Most valuable in Trade Binder" })).toBeInTheDocument();
  });

  it("does not claim $0 when nothing has a price", () => {
    h.owned.ids = ["a"];
    h.value.lines = [line("Mew", 0, { unitValueCents: null })];
    show(session);
    expect(screen.getByText("We don’t have prices for these yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See your whole collection" })).toBeInTheDocument();
  });

  it("does not show an amount when prices could not be read", () => {
    h.owned.ids = ["a"];
    h.value.partialError = new Error("x");
    show(session);
    expect(screen.queryByText("$8,430")).toBeNull();
    expect(screen.getByText("We can’t work out the value right now")).toBeInTheDocument();
  });

  it("marks deals as sponsored asking prices and hides stale or doubtful ones", () => {
    h.owned.ids = ["a"];
    h.deals = [
      deal(),
      deal({ pokemon_card_image_id: "old", name: "Old", bin_updated_at: "2020-01-01T00:00:00Z" }),
      deal({ pokemon_card_image_id: "odd", name: "Odd", headline_discount_pct: 80 }),
    ];
    show(session);
    const shelf = screen.getByRole("region", { name: "Deals on eBay" });
    expect(within(shelf).getByText("As an eBay Partner, we may be compensated if you make a purchase.")).toBeInTheDocument();
    const link = within(shelf).getByRole("link", { name: /Gengar ex/ });
    expect(link).toHaveAttribute("rel", "noopener nofollow sponsored");
    expect(link).toHaveAttribute("href", expect.stringContaining("campid=5339297039&toolid=10001&customid=home"));
    expect(within(shelf).getByText("$840 asking")).toBeInTheDocument();
    expect(within(shelf).queryByText("Old")).toBeNull();
    expect(within(shelf).queryByText("Odd")).toBeNull();
  });

  it("leaves the deals shelf out when there are none", () => {
    h.owned.ids = ["a"];
    show(session);
    expect(screen.queryByText("Deals on eBay")).toBeNull();
  });
});
