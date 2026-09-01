import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CatalogGrid, { type CatalogGridProps } from "./CatalogGrid";
import type { PokemonCardImageRow } from "./pokemonDashboardGridFetch";

const mockFrom = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(() => Promise.resolve("subscribed")),
    })),
    removeChannel: vi.fn(),
    from: (...args: unknown[]) => mockFrom(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

beforeEach(() => {
  mockFrom.mockImplementation(() => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue({ data: [], error: null }),
  }));
});

function row(over: Partial<PokemonCardImageRow>): PokemonCardImageRow {
  return {
    id: "c1",
    name: "Charizard",
    image_url: null,
    card_number: "025/165",
    card_set: "Base Set",
    series: "Base",
    rarity: "Rare",
    tcgplayer_product_id: null,
    tcgplayer_price_cents: 1000,
    tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
    tcgplayer_card_price_delta_sign: 0,
    tcgplayer_delta_normal_cents: null,
    tcgplayer_delta_holo_cents: null,
    tcgplayer_delta_reverse_holo_cents: null,
    retail_price_cents: null,
    ...(over as object),
  } as unknown as PokemonCardImageRow;
}

function baseProps(over: Partial<CatalogGridProps> = {}): CatalogGridProps {
  return {
    rows: [row({ id: "c1", name: "Charizard" }), row({ id: "c2", name: "Blastoise" })],
    isSealedMode: false,
    isLoading: false,
    isFetching: false,
    dataDefined: true,
    emptyTitle: "No cards",
    emptyBody: "try again",
    page: 1,
    totalPages: 3,
    totalRaw: 65,
    pageSize: 30,
    onPageChange: vi.fn(),
    view: "card",
    onViewChange: vi.fn(),
    sortLabel: "best match",
    showSortLabel: true,
    cardSetFilter: "",
    gradedHintsAllowed: false,
    collectionQuantities: undefined,
    quickAdjustLot: { mutate: vi.fn() } as unknown as CatalogGridProps["quickAdjustLot"],
    stepperRequireAuth: undefined,
    onError: vi.fn(),
    ...over,
  };
}

function harness(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("CatalogGrid", () => {
  it("renders card tiles for each row", () => {
    render(harness(<CatalogGrid {...baseProps()} />));
    expect(screen.getByText("Charizard")).toBeInTheDocument();
    expect(screen.getByText("Blastoise")).toBeInTheDocument();
  });

  it("shows the count + sort caption", () => {
    render(harness(<CatalogGrid {...baseProps()} />));
    expect(screen.getByText("65")).toBeInTheDocument();
    expect(screen.getByText("best match")).toBeInTheDocument();
  });

  it("disables Previous on page 1 and enables Next", () => {
    render(harness(<CatalogGrid {...baseProps({ page: 1 })} />));
    expect(screen.getByRole("button", { name: /Previous page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Next page/i })).toBeEnabled();
  });

  it("disables Next on the last page", () => {
    render(harness(<CatalogGrid {...baseProps({ page: 3 })} />));
    expect(screen.getByRole("button", { name: /Next page/i })).toBeDisabled();
  });

  it("renders the empty state when there are no rows", () => {
    render(
      harness(
        <CatalogGrid {...baseProps({ rows: [], totalRaw: 0, emptyTitle: "Nothing here" })} />,
      ),
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("shows a loading spinner and no tiles while loading", () => {
    render(harness(<CatalogGrid {...baseProps({ isLoading: true })} />));
    expect(screen.getByText("Loading cards…")).toBeInTheDocument();
    expect(screen.queryByText("Charizard")).not.toBeInTheDocument();
  });

  it("sealed mode labels steppers 'Qty' and counts sealed products", () => {
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            isSealedMode: true,
            rows: [row({ id: "s1", name: "Surging Sparks Booster Box", card_number: null })],
            totalRaw: 1,
          })}
        />,
      ),
    );
    expect(screen.getByText(/sealed products/)).toBeInTheDocument();
    expect(screen.getByText("Qty")).toBeInTheDocument();
  });

  it("tile surfaces the sold-comp source badge + sample/recency at a glance", async () => {
    // browse_estimate = an ASKING price, not a sold price — the tile must say so
    // without the user opening the trust receipt (#6/#7).
    mockFrom.mockImplementation((table: string) => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue(
        table === "market_sold_comps"
          ? {
              data: [
                {
                  pokemon_card_image_id: "c1",
                  card_type: "Normal",
                  average_price_cents: 850,
                  sample_size: 5,
                  updated_at: new Date().toISOString(),
                  source: "browse_estimate",
                  source_confidence: null,
                  last_checked_at: null,
                  last_verified_empty_at: null,
                  min_price_cents: null,
                  max_price_cents: null,
                  most_recent_sold_price_cents: null,
                  most_recent_sold_end_at: null,
                },
              ],
              error: null,
            }
          : { data: [], error: null },
      ),
    }));
    render(harness(<CatalogGrid {...baseProps()} />));
    // "Asking" badge (browse_estimate) and the sample-count sub-line. The count
    // is worded "listings", never "sales" — a browse_estimate sample is a count
    // of active asking listings, not sold transactions (issue #8).
    expect(await screen.findByText("Asking")).toBeInTheDocument();
    expect(await screen.findByText(/5 listings ·/)).toBeInTheDocument();
    expect(screen.queryByText(/5 sales ·/)).not.toBeInTheDocument();
  });

  it("tags a TCGplayer price with the 'Asking' badge when it fell back to a Low listing price", () => {
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            rows: [
              row({
                id: "c1",
                name: "Charizard",
                tcgplayer_prices_by_finish: { Normal: { market_cents: null, low_cents: 500 } },
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText("Asking")).toBeInTheDocument();
  });

  it("does not show the TCGplayer 'Asking' badge for a normal market-priced single", () => {
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            rows: [
              row({
                id: "c1",
                name: "Charizard",
                tcgplayer_prices_by_finish: { Normal: { market_cents: 1000, low_cents: 500 } },
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.queryByText("Asking")).not.toBeInTheDocument();
  });
});
