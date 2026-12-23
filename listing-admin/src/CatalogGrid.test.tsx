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

// Set logo/symbol lookup — stubbed so these cases control exactly which sets
// have an image (the real hook signs Storage URLs). Absence is the normal case:
// 68 of ~217 sets carry no image at all.
let setImages = new Map<string, { logoUrl?: string; symbolUrl?: string }>();
vi.mock("./useSetImages", () => ({
  useSetImages: () => setImages,
}));

beforeEach(() => {
  setImages = new Map();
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

  it.each(["card", "list"] as const)("labels a type-default MSRP as an estimate in %s view", (view) => {
    const sealed = { card_number: null, retail_price_cents: 4999 };
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            isSealedMode: true,
            view,
            rows: [
              row({ ...sealed, id: "s1", name: "Est Box", retail_price_source: "type_default" }),
              row({ ...sealed, id: "s2", name: "Manual Box", retail_price_source: "manual" }),
            ],
          })}
        />,
      ),
    );
    const [est, manual] = Array.from(document.querySelectorAll(".db-msrp-row, .db-msrp-chip"));
    expect(est).toHaveTextContent(/^Typical MSRP\s*≈ \$49\.99/);
    expect(est).toHaveAttribute("title");
    expect(manual).toHaveTextContent(/^MSRP\s*\$49\.99/);
    expect(manual).not.toHaveAttribute("title");
  });

  it.each(["card", "list"] as const)("shows change since retail, and nothing without an MSRP, in %s view", (view) => {
    const sealed = {
      card_number: null,
      tcgplayer_price_cents: 7499,
      tcgplayer_prices_by_finish: { Normal: { market_cents: 7499 } },
    };
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            isSealedMode: true,
            view,
            rows: [
              row({ ...sealed, id: "s1", name: "Priced Box", retail_price_cents: 4999, retail_price_source: "manual" }),
              row({ ...sealed, id: "s2", name: "No MSRP Box", retail_price_cents: null }),
            ],
          })}
        />,
      ),
    );
    const badges = document.querySelectorAll(".db-msrp-row, .db-msrp-chip");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent("+$25.00 (+50%)");
    expect(badges[0].className).toContain("--above");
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

  it("shows the set symbol on a tile whose set has one", () => {
    setImages = new Map([["Base Set", { symbolUrl: "https://img/base1-symbol.webp" }]]);
    const { container } = render(harness(<CatalogGrid {...baseProps()} />));
    const symbols = container.querySelectorAll("img.db-set-symbol");
    // Both fixture rows are in "Base Set".
    expect(symbols).toHaveLength(2);
    expect(symbols[0]).toHaveAttribute("src", "https://img/base1-symbol.webp");
    // Decorative: the set NAME is the accessible label, so the img is silent.
    expect(symbols[0]).toHaveAttribute("alt", "");
    expect(symbols[0]).toHaveAttribute("aria-hidden");
    // …and the set name itself is still printed.
    expect(screen.getAllByText(/Base Set/).length).toBeGreaterThan(0);
  });

  it("tags a launch-window single with the price-discovery chip even though its price basis is market", () => {
    // The defect this closes: a presale row HAS market_cents, so the "Asking"
    // badge is structurally blind to it and the tile read as settled value.
    // Narrow tiles show the short "Day N" label (full label in title/aria-label).
    const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            rows: [row({ id: "c1", name: "Charizard", set_release_date: recent })],
          })}
        />,
      ),
    );
    const chip = screen.getByText("Day 3");
    expect(chip).toHaveAttribute("aria-label", "Price discovery · day 3");
    expect(screen.queryByText("Asking")).toBeNull();
  });

  it("tags an asking-only launch-window single with both the price-discovery chip and 'Asking'", () => {
    // Data-audit PR 3 set this precedent (both badges, not a one-badge
    // precedence); the price-discovery plan keeps it.
    const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            rows: [
              row({
                id: "c1",
                name: "Mew",
                set_release_date: recent,
                tcgplayer_prices_by_finish: { Normal: { market_cents: null, low_cents: 380000 } },
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText("Day 3")).toBeInTheDocument();
    expect(screen.getByText("Asking")).toBeInTheDocument();
  });

  it("does not tag a settled set", () => {
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            rows: [row({ id: "c1", name: "Charizard", set_release_date: "1999-01-09" })],
          })}
        />,
      ),
    );
    expect(screen.queryByText(/^Day \d+$/)).toBeNull();
    expect(screen.queryByText("Presale")).toBeNull();
  });

  it("tags a SEALED tile in its discovery window too (no longer suppressed)", () => {
    // Re-measured 2026-12-01 at 1.5–1.8x at day 0 — the "sealed measured
    // 1.01x" premise that used to suppress this was n=1, measured inside the
    // launch-window price freeze.
    const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            isSealedMode: true,
            rows: [row({ id: "s1", name: "Booster Box", card_number: "", set_release_date: recent })],
          })}
        />,
      ),
    );
    expect(screen.getByText("Day 3")).toBeInTheDocument();
  });

  it("tags a SEALED presale tile 'Presale'", () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    render(
      harness(
        <CatalogGrid
          {...baseProps({
            isSealedMode: true,
            rows: [row({ id: "s1", name: "Booster Box", card_number: "", set_release_date: future })],
          })}
        />,
      ),
    );
    expect(screen.getByText("Presale")).toBeInTheDocument();
  });

  it("renders no symbol img for a set with no image (absence is normal)", () => {
    setImages = new Map([["Jungle", { symbolUrl: "https://img/base2-symbol.webp" }]]);
    const { container } = render(harness(<CatalogGrid {...baseProps()} />));
    expect(container.querySelectorAll("img.db-set-symbol")).toHaveLength(0);
    expect(screen.getAllByText(/Base Set/).length).toBeGreaterThan(0);
  });

  it("shows the set symbol in list view too", () => {
    setImages = new Map([["Base Set", { symbolUrl: "https://img/base1-symbol.webp" }]]);
    const { container } = render(harness(<CatalogGrid {...baseProps({ view: "list" })} />));
    const symbols = container.querySelectorAll("img.db-set-symbol--list");
    expect(symbols).toHaveLength(2);
    expect(symbols[0]).toHaveAttribute("src", "https://img/base1-symbol.webp");
  });

  it("does not show a set symbol when only a logo resolved for the set", () => {
    // A row may carry only a logo; the tiles show the symbol, so nothing renders.
    setImages = new Map([["Base Set", { logoUrl: "https://img/base1-logo.webp" }]]);
    const { container } = render(harness(<CatalogGrid {...baseProps()} />));
    expect(container.querySelectorAll("img.db-set-symbol")).toHaveLength(0);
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
