import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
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
  // Settled by default — price-discovery cases override this explicitly.
  set_release_date: null as string | null,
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

type QueryResponse = { data: unknown; error: { message: string } | null };

/**
 * Chainable + thenable stand-in for a PostgREST query builder. Any filter /
 * modifier call returns the builder; awaiting it (or calling maybeSingle)
 * resolves with the given response. Pass a never-resolving promise to model
 * an in-flight query.
 */
function queryBuilder(response: QueryResponse | Promise<QueryResponse>) {
  const promise = Promise.resolve(response);
  const builder: Record<string, unknown> = {
    /** Every filter/modifier call, in order — for asserting the query shape. */
    calls: [] as [string, unknown[]][],
    maybeSingle: () =>
      promise.then(({ data, error }) => ({
        data: Array.isArray(data) ? (data[0] ?? null) : data,
        error,
      })),
    then: (
      onFulfilled?: (value: QueryResponse) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => promise.then(onFulfilled, onRejected),
  };
  for (const method of ["select", "eq", "neq", "not", "is", "in", "ilike", "gte", "order", "limit", "range"]) {
    builder[method] = (...args: unknown[]) => {
      (builder.calls as [string, unknown[]][]).push([method, args]);
      return builder;
    };
  }
  return builder;
}

function buildFromMock({
  card = MOCK_CARD as typeof MOCK_CARD | null,
  cardError = null as { message: string } | null,
  soldComps = MOCK_SOLD_COMPS as unknown[],
  soldError = null as { message: string } | null,
  observations = [] as unknown[],
  observedSales = [] as unknown[],
  gradedSummaries = [] as unknown[],
  // Alerts/history/graded prices are tier-gated. Default the mock to a paid
  // tier so the pre-gating tests keep exercising the unlocked paths; the
  // free-tier tests override this.
  tier = "seller_pro" as string,
} = {}) {
  return (table: string) => {
    if (table === "pokemon_card_images") {
      return queryBuilder({ data: card, error: cardError });
    }
    if (table === "market_sold_comps") {
      return queryBuilder({ data: soldComps, error: soldError });
    }
    if (table === "market_observed_sales") {
      return queryBuilder({ data: observedSales, error: null });
    }
    if (table === "market_rss_active_observations") {
      return queryBuilder({ data: observations, error: null });
    }
    if (table === "graded_card_sold_summaries") {
      return queryBuilder({ data: gradedSummaries, error: null });
    }
    if (table === "listing_catalog_meta") {
      return queryBuilder({ data: { updated_at: "2024-01-01T00:00:00Z" }, error: null });
    }
    if (table === "billing_subscriptions") {
      return queryBuilder({ data: { tier }, error: null });
    }
    if (table === "profiles") {
      return queryBuilder({ data: { is_operator: false }, error: null });
    }
    return queryBuilder({ data: [], error: null });
  };
}

const session = { user: { id: "u1", email: "tester@example.com" } } as Session;

function renderPage(sessionOverride: Session | null = session) {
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
                session={sessionOverride}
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
  it("shows skeleton placeholders before card data arrives", () => {
    // Card resolves eventually; check the initial render state
    mockFrom.mockImplementation(() => queryBuilder(new Promise(() => {})));
    mockInvoke.mockReturnValue(new Promise(() => {}));

    const { container } = renderPage();
    expect(container.querySelector(".skeleton-block")).toBeInTheDocument();
  });

  it("renders card name after load", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
  });

  it("renders series, set, and card number", async () => {
    renderPage();
    // Series renders in both the tags row and the meta grid
    await waitFor(() => {
      expect(screen.getAllByText("Base Set Series").length).toBeGreaterThanOrEqual(1);
    });
    // Use regex to match set label without colliding with series text
    expect(screen.getAllByText(/Base Set/).length).toBeGreaterThanOrEqual(1);
    // Card number renders in both the art overlay and the tag row
    expect(screen.getAllByText("4/102").length).toBeGreaterThanOrEqual(1);
  });

  it("renders rarity", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Rare Holo")).toBeInTheDocument();
    });
  });
});

describe("CardDetailPage — market overview (sold comps)", () => {
  it("shows finish labels in the market overview when multiple finishes are active", async () => {
    // Finish labels only render with >1 active finish in the source-card layout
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
      expect(screen.getAllByText("Normal").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByText("Holo").length).toBeGreaterThanOrEqual(1);
  });

  it("shows formatted sold average price", async () => {
    renderPage();
    await waitFor(() => {
      // $2.50 appears in the eBay sold column; TCGplayer column may also show it
      expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(1);
    });
  });

  it("shows 'Not individually sold' when checked but sample size is zero", async () => {
    mockFrom.mockImplementation(
      buildFromMock({
        soldComps: [
          {
            ...MOCK_SOLD_COMPS[0],
            sample_size: 0,
            last_checked_at: "2024-01-01T00:00:00Z",
          },
        ],
      }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Not individually sold/)).toBeInTheDocument();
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

describe("CardDetailPage — price discovery (A.1)", () => {
  const RECENT_RELEASE = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

  it("shows the price-discovery chip in the Market Overview head for a recently released card", async () => {
    mockFrom.mockImplementation(
      buildFromMock({ card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE } }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Price discovery · day 3")).toBeInTheDocument();
    });
  });

  it("shows no chip for a settled card (set_release_date null)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Price discovery/)).toBeNull();
    expect(screen.queryByText("Presale")).toBeNull();
  });

  it("leads the eBay Sold headline with the last sale when recent and in window", async () => {
    mockFrom.mockImplementation(
      buildFromMock({
        card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE },
        soldComps: [
          {
            ...MOCK_SOLD_COMPS[0],
            average_price_cents: 1000,
            most_recent_sold_price_cents: 2500,
            most_recent_sold_end_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          },
        ],
      }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/\$25\.00/)).toBeInTheDocument();
    });
    expect(screen.getByText(/last sale, 2 days ago/)).toBeInTheDocument();
    expect(screen.getByText(/Median \$10\.00/)).toBeInTheDocument();
  });

  it("settled cards keep the exact pre-existing eBay Sold display (byte-identical)", async () => {
    // MOCK_CARD has no set_release_date (settled/null phase) — this is the
    // existing "shows formatted sold average price" behavior, unaffected.
    renderPage();
    await waitFor(() => {
      expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText(/last sale/)).toBeNull();
  });
});

describe("CardDetailPage — Recent sales list + Sales-tab auto-open (A.1)", () => {
  const RECENT_RELEASE = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const OBSERVED_SALE = {
    quantity: 1,
    observed_at: new Date(Date.now() - 1 * 86_400_000).toISOString(),
    price_cents: 999,
    card_type: "Normal",
    method: "qty_delta",
  };

  it("shows a Recent sales list and opens the Sales tab first when in window with a sale", async () => {
    mockFrom.mockImplementation(
      buildFromMock({
        card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE },
        observedSales: [OBSERVED_SALE],
      }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    });
    expect(screen.getByText("$9.99")).toBeInTheDocument();
  });

  it("defaults to Price history when settled, even with observed sales", async () => {
    mockFrom.mockImplementation(buildFromMock({ observedSales: [OBSERVED_SALE] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });

  it("excludes identity-flagged sales from the observed-sales read (20261110000000)", async () => {
    const builders: Record<string, unknown>[] = [];
    const base = buildFromMock({ observedSales: [OBSERVED_SALE] });
    mockFrom.mockImplementation((table: string) => {
      const b = base(table) as Record<string, unknown>;
      if (table === "market_observed_sales") builders.push(b);
      return b;
    });
    renderPage();
    await waitFor(() => expect(builders.length).toBeGreaterThan(0));
    for (const b of builders) {
      expect(b.calls as [string, unknown[]][]).toContainEqual(["is", ["listing_mismatch_reason", null]]);
    }
  });

  it("does not show the Recent sales list when settled", async () => {
    mockFrom.mockImplementation(buildFromMock({ observedSales: [OBSERVED_SALE] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Sales" }));
    await waitFor(() => {
      expect(screen.queryByText("$9.99")).toBeNull();
    });
  });
});

describe("CardDetailPage — sealed products", () => {
  const SEALED_CARD: typeof MOCK_CARD = {
    ...MOCK_CARD,
    name: "Base Set Booster Box",
    card_number: null as unknown as string,
    rarity: null as unknown as string,
  };

  it("labels a sealed product instead of showing a card number", async () => {
    mockFrom.mockImplementation(buildFromMock({ card: SEALED_CARD, soldComps: [] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Base Set Booster Box" })).toBeInTheDocument();
    });
    expect(screen.getAllByText("Sealed Product").length).toBeGreaterThanOrEqual(1);
  });

  // Sealed became sold-comp-eligible 2026-07-25 (20260923010000): a sealed
  // product with no comp row is awaiting its first sweep, NOT permanently
  // untracked. The old copy here was "Not tracked (sealed)".
  it("shows 'Not checked yet' in the market overview sold column", async () => {
    mockFrom.mockImplementation(buildFromMock({ card: SEALED_CARD, soldComps: [] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Not checked yet/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Not tracked \(sealed\)/)).toBeNull();
  });

  it("shows the real eBay sold price once observed data exists for a sealed product", async () => {
    mockFrom.mockImplementation(
      buildFromMock({
        card: SEALED_CARD,
        soldComps: [
          {
            ...MOCK_SOLD_COMPS[0],
            source: "observed",
            source_confidence: 0.8,
          },
        ],
      }),
    );
    renderPage();
    await waitFor(() => {
      expect(screen.getAllByText("eBay Sold").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText(/Not tracked \(sealed\)/)).not.toBeInTheDocument();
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

  it("free tier: BIN section fetches and renders (free since 20260811000000); alerts + history stay locked", async () => {
    mockFrom.mockImplementation(buildFromMock({ tier: "free" }));
    renderPage();
    // The live fetch runs for any signed-in tier.
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "market-comps-card-fetch",
        expect.objectContaining({ body: { pokemon_card_image_id: CARD_ID, force: false } }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText(/0 listings/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/are a Seller Pro feature/)).not.toBeInTheDocument();
    // Alerts + price history are locked.
    expect(screen.getByText(/Price alerts are a paid feature/)).toBeInTheDocument();
    expect(screen.queryByText("+ Add alert")).not.toBeInTheDocument();
  });

  it("logged out: renders prices and the BIN section without invoking the live fetch (public browsing)", async () => {
    renderPage(null);
    // Public data still renders.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Charizard" })).toBeInTheDocument();
    });
    expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(1);
    // BIN section renders stored data only — no stored rows in this mock, so
    // the sign-in hint appears and the edge function is never invoked.
    await waitFor(() => {
      expect(screen.getByText(/No stored listings yet/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Fetching Buy It Now/)).not.toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalled();
    const signInLinks = screen.getAllByRole("link", { name: "Sign in →" });
    expect(signInLinks.length).toBeGreaterThanOrEqual(1);
    expect(signInLinks[0]).toHaveAttribute(
      "href",
      `/auth?next=${encodeURIComponent(`/card/${CARD_ID}`)}`,
    );
    // My Collection panel is replaced by a sign-in CTA.
    expect(screen.getByText(/Track your collection/)).toBeInTheDocument();
    // Alerts panel prompts sign-in instead of upgrade.
    expect(screen.getByText(/Sign in to set price alerts/)).toBeInTheDocument();
    expect(screen.queryByText(/Price alerts are a paid feature/)).not.toBeInTheDocument();
    // Account/sign-in controls now live in the global SiteHeader (mounted by
    // App), no longer in the card-detail sub-header.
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

  it("shows the listing count after successful fetch", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/0 listings/)).toBeInTheDocument();
    });
  });
});

describe("CardDetailPage — graded prices (paid, migration 20260811000000)", () => {
  const MOCK_GRADED_SUMMARIES = [
    {
      grading_company: "PSA",
      grade: "10",
      sale_count: 12,
      average_price_cents: 50000,
      median_price_cents: 49000,
      min_price_cents: 40000,
      max_price_cents: 60000,
      smart_price_cents: 51000,
      smart_price_confidence: "high",
      market_trend: "up",
      updated_at: "2024-01-01T00:00:00Z",
    },
  ];

  it("paid tier: renders the graded prices table, no locked panel", async () => {
    mockFrom.mockImplementation(buildFromMock({ gradedSummaries: MOCK_GRADED_SUMMARIES }));
    renderPage();
    // Graded content lives under the Grading research tab (D16) — select it.
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Grading" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Grading" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Graded Prices (eBay sold)" })).toBeInTheDocument();
    });
    // "PSA" also appears as an <option> in the always-visible graded add row's
    // grading-company select, and again in the Grading ROI table (which is
    // derived from these same summaries) — so scope to the summary table.
    const gradedTable = document.querySelector(".graded-comps-table") as HTMLElement;
    expect(gradedTable).not.toBeNull();
    expect(within(gradedTable).getByRole("cell", { name: "PSA" })).toBeInTheDocument();
    expect(within(gradedTable).getByText("$510.00")).toBeInTheDocument();
    expect(screen.queryByText(/Per-grade eBay sold prices .* are a paid feature/)).not.toBeInTheDocument();
  });

  it("free tier: locks the graded section with an upgrade CTA and never queries summaries", async () => {
    mockFrom.mockImplementation(
      buildFromMock({ tier: "free", gradedSummaries: MOCK_GRADED_SUMMARIES }),
    );
    renderPage();
    // The graded lock lives under the Grading research tab (D16) — select it.
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Grading" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Grading" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Per-grade eBay sold prices \(PSA \/ CGC \/ BGS \/ SGC\) are a paid feature/),
      ).toBeInTheDocument();
    });
    // (getAllBy: the history-chart gate renders its own Upgrade → link too.)
    expect(screen.getAllByRole("link", { name: "Upgrade →" }).length).toBeGreaterThanOrEqual(1);
    // The summaries query is skipped entirely (RLS would blank it anyway).
    expect(mockFrom).not.toHaveBeenCalledWith("graded_card_sold_summaries");
    expect(screen.queryByRole("cell", { name: "PSA" })).not.toBeInTheDocument();
  });

  it("logged out: locks the graded section with a sign-in CTA", async () => {
    mockFrom.mockImplementation(buildFromMock({ gradedSummaries: MOCK_GRADED_SUMMARIES }));
    renderPage(null);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Grading" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Grading" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Per-grade eBay sold prices \(PSA \/ CGC \/ BGS \/ SGC\) are a paid feature/),
      ).toBeInTheDocument();
    });
    expect(mockFrom).not.toHaveBeenCalledWith("graded_card_sold_summaries");
  });
});

describe("CardDetailPage — research tabs (D16)", () => {
  it("defaults to the Price history tab and exposes tab/panel a11y wiring", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Price history" })).toBeInTheDocument();
    });
    const historyTab = screen.getByRole("tab", { name: "Price history" });
    expect(historyTab).toHaveAttribute("aria-selected", "true");
    expect(historyTab).toHaveAttribute("tabindex", "0");
    // The other tabs are present but not selected (roving tabindex).
    const salesTab = screen.getByRole("tab", { name: "Sales" });
    expect(salesTab).toHaveAttribute("aria-selected", "false");
    expect(salesTab).toHaveAttribute("tabindex", "-1");
    // Flaky under load (issue seen on CI, pre-existing/unrelated to this
    // change): the Grading tab renders off the same `card` state as the
    // other two, but sometimes lands a tick later — findByRole retries
    // instead of asserting on whatever's painted the instant Price history
    // shows up.
    expect(await screen.findByRole("tab", { name: "Grading" })).toBeInTheDocument();
    // aria-controls points at a rendered panel.
    const panelId = historyTab.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)).toHaveAttribute("role", "tabpanel");
  });

  it("moves selection with the Right arrow key (roving tabindex)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Price history" })).toBeInTheDocument();
    });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Price history" }), { key: "ArrowRight" });
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    });
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute("aria-selected", "false");
  });

  it("drops the Grading tab for sealed products (can't be graded)", async () => {
    const SEALED_CARD = {
      ...MOCK_CARD,
      name: "Base Set Booster Box",
      card_number: null as unknown as string,
      rarity: null as unknown as string,
    };
    mockFrom.mockImplementation(buildFromMock({ card: SEALED_CARD, soldComps: [] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Price history" })).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: "Sales" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Grading" })).not.toBeInTheDocument();
  });
});

describe("CardDetailPage — sealed collection terminology (D10)", () => {
  const SEALED_CARD = {
    ...MOCK_CARD,
    name: "Base Set Booster Box",
    card_number: null as unknown as string,
    rarity: null as unknown as string,
  };

  it("uses a single 'Copies' holdings section with no Raw Cards / Graded split", async () => {
    mockFrom.mockImplementation(buildFromMock({ card: SEALED_CARD, soldComps: [] }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Copies")).toBeInTheDocument();
    });
    expect(screen.queryByText("Raw Cards")).not.toBeInTheDocument();
    expect(screen.queryByText("Graded")).not.toBeInTheDocument();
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
