import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardDetailPage from "./CardDetailPage";

// ---------------------------------------------------------------------------
// Supabase mock
// ---------------------------------------------------------------------------
const mockFrom = vi.fn();
const mockInvoke = vi.fn();
const mockChannel = vi.fn();
const mockRemoveChannel = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
    channel: (...args: unknown[]) => mockChannel(...args),
    removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const CARD_ID = "card-abc";

const MOCK_CARD = {
  id: CARD_ID,
  tcgplayer_product_id: 99,
  tcgplayer_price_cents: 250,
  tcgplayer_prices_by_finish: {
    Normal: { market_cents: 250, low_cents: 200, high_cents: 300, direct_cents: 240 },
  } as Record<string, unknown>,
  name: "Charizard",
  image_url: "https://example.com/charizard.jpg",
  holo_image_url: null,
  reverse_holo_image_url: null,
  series: "Base Set Series",
  card_set: "Base Set",
  details: null,
  rarity: "Rare Holo",
  artist: "Mitsuhiro Arita",
  card_number: "4/102",
  created_at: "2024-01-01T00:00:00Z",
  updated_at: "2024-01-01T00:00:00Z",
};

const MOCK_SOLD_COMPS = [
  {
    id: "sc1",
    pokemon_card_image_id: CARD_ID,
    card_type: "Normal",
    average_price_cents: 250,
    sample_size: 10,
    updated_at: "2024-01-01T00:00:00Z",
  },
];

const DEFAULT_INVOKE_RESPONSE = {
  data: {
    ok: true,
    cached: false,
    cooldownMinutes: 15,
    fetchedAt: "2024-01-01T00:00:00Z",
    rows: [],
    errors: [],
  },
  error: null,
};

function channelStub() {
  return { on: vi.fn().mockReturnThis(), subscribe: vi.fn() };
}

function buildFromMock({
  card = MOCK_CARD as typeof MOCK_CARD | null,
  cardError = null as { message: string } | null,
  soldComps = MOCK_SOLD_COMPS as typeof MOCK_SOLD_COMPS,
  soldError = null as { message: string } | null,
  observations = [] as unknown[],
} = {}) {
  return (table: string) => {
    if (table === "pokemon_card_images_with_market_activity") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: card, error: cardError }),
          }),
        }),
      };
    }
    if (table === "market_sold_comps") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: soldComps, error: soldError }),
        }),
      };
    }
    if (table === "market_rss_active_observations") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: observations, error: null }),
            }),
          }),
        }),
      };
    }
    if (table === "listing_catalog_meta") {
      return {
        select: vi.fn().mockReturnValue({
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { updated_at: "2024-01-01T00:00:00Z" }, error: null }),
        }),
      };
    }
    if (table === "user_collection_cards") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        }),
      };
    }
    return { select: vi.fn().mockResolvedValue({ data: [], error: null }) };
  };
}

const session = { user: { id: "u1", email: "tester@example.com" } } as Session;

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/cards/${CARD_ID}`]}>
        <Routes>
          <Route
            path="/cards/:cardId"
            element={
              <CardDetailPage
                session={session}
                theme="light"
                setTheme={() => {}}
                onSignOut={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------
beforeEach(() => {
  mockFrom.mockImplementation(buildFromMock());
  mockInvoke.mockResolvedValue(DEFAULT_INVOKE_RESPONSE);
  mockChannel.mockImplementation(channelStub);
  mockRemoveChannel.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("CardDetailPage — card metadata", () => {
  it("shows a loading message before card data arrives", () => {
    // Card resolves eventually; check the initial render state
    mockFrom.mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockReturnValue(new Promise(() => {})),
        }),
      }),
    }));
    mockInvoke.mockReturnValue(new Promise(() => {}));

    renderPage();
    expect(screen.getByText(/Loading card/)).toBeInTheDocument();
  });

  it("renders card name after load", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
  });

  it("renders series, set, and card number", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Base Set Series")).toBeInTheDocument();
    });
    // Use regex to match set label without colliding with series text
    expect(screen.getAllByText(/Base Set/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("4/102")).toBeInTheDocument();
  });

  it("renders rarity", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Rare Holo")).toBeInTheDocument();
    });
  });
});

describe("CardDetailPage — market overview (sold comps)", () => {
  it("shows finish label in sold comps table", async () => {
    renderPage();
    await waitFor(() => {
      // The finish column in the market overview table
      expect(screen.getByRole("cell", { name: "Normal" })).toBeInTheDocument();
    });
  });

  it("shows formatted sold average price", async () => {
    renderPage();
    await waitFor(() => {
      // $2.50 appears in the eBay sold column; TCGplayer column may also show it
      expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(1);
    });
  });

  it("shows sample size metadata", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/n=10/)).toBeInTheDocument();
    });
  });

  it("shows TCGplayer price in market overview", async () => {
    renderPage();
    await waitFor(() => {
      // $2.50 appears twice: once for sold comps, once for TCGplayer
      const cells = screen.getAllByText("$2.50");
      expect(cells.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows 'No sold comp data yet' when there are no sold comps", async () => {
    mockFrom.mockImplementation(buildFromMock({ soldComps: [] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/No sold comp data yet/)).toBeInTheDocument();
    });
  });

  it("shows em-dash for a finish with no sold comp", async () => {
    // Card has Normal+Holo prices but sold comp only for Normal
    mockFrom.mockImplementation(
      buildFromMock({
        card: {
          ...MOCK_CARD,
          tcgplayer_prices_by_finish: {
            Normal: { market_cents: 250, low_cents: 200, high_cents: 300, direct_cents: 240 },
            Holofoil: { market_cents: 500, low_cents: 400, high_cents: 600, direct_cents: 490 },
          },
        },
      }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
    // Holo finish has no sold comp → "—" in the eBay sold column
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThan(0);
  });
});

describe("CardDetailPage — BIN section", () => {
  it("shows loading skeleton while BIN fetch is in progress", async () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    renderPage();
    // Card must load first (skeleton is inside {card && ...})
    await waitFor(() => {
      expect(screen.getByText(/Fetching Buy It Now/)).toBeInTheDocument();
    });
  });

  it("hides loading message after BIN fetch resolves", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.queryByText(/Fetching Buy It Now/)).not.toBeInTheDocument();
    });
  });

  it("shows cached notice when response is cached", async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: true, cached: true, cooldownMinutes: 15, fetchedAt: null, rows: [], errors: [] },
      error: null,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Using cached results/)).toBeInTheDocument();
    });
    expect(screen.getByText(/15 minutes/)).toBeInTheDocument();
  });

  it("shows error message when BIN invoke fails", async () => {
    mockFrom.mockImplementation(buildFromMock());
    mockInvoke.mockResolvedValue({ data: null, error: { message: "eBay API error" } });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/eBay API error/)).toBeInTheDocument();
    });
  });

  it("shows error from payload when ok is false", async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: false, error: "No eBay credentials", errors: [] },
      error: null,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/No eBay credentials/)).toBeInTheDocument();
    });
  });

  it("shows 'Results as of' timestamp after successful fetch", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Results as of/)).toBeInTheDocument();
    });
  });
});

describe("CardDetailPage — image lightbox", () => {
  it("opens lightbox when card image is clicked", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /View large image/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /View large image/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes lightbox when Close button is clicked", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /View large image/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /View large image/i }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes lightbox on Escape key", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /View large image/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /View large image/i }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("CardDetailPage — realtime subscription", () => {
  it("subscribes to a card-scoped sold comps channel", async () => {
    renderPage();
    await waitFor(() => {
      expect(mockChannel).toHaveBeenCalledWith(`market_sold_comps:${CARD_ID}`);
    });
  });

  it("removes the channel on unmount", async () => {
    const { unmount } = renderPage();
    await waitFor(() => {
      expect(mockChannel).toHaveBeenCalled();
    });
    unmount();
    expect(mockRemoveChannel).toHaveBeenCalled();
  });
});

describe("CardDetailPage — error states", () => {
  it("shows DB error when card fetch fails", async () => {
    mockFrom.mockImplementation(
      buildFromMock({ card: null, cardError: { message: "relation does not exist" } }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/relation does not exist/)).toBeInTheDocument();
    });
  });
});
