import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddCardProvider } from "./addCard";
import CardDetailPage from "./CardDetailPage";
import { ToastProvider } from "./toast";

// Recharts can't lay out in jsdom; what matters here is who gets the chart.
vi.mock("./PriceHistoryChart", () => ({
  default: (p: { finish?: string; grade?: string }) => <div data-testid="chart">{p.grade ?? p.finish ?? "all"}</div>,
}));

const mockRpc = vi.fn();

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
    rpc: (...args: unknown[]) => mockRpc(...args),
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
  for (const method of ["select", "eq", "neq", "not", "is", "or", "lte", "lt", "gt", "match", "in", "ilike", "gte", "order", "limit", "range"]) {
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
  storedListings = [] as unknown[],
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
    if (table === "market_rss_cards") {
      return queryBuilder({ data: storedListings, error: null });
    }
    if (table === "graded_card_sold_summaries") {
      return queryBuilder({ data: gradedSummaries, error: null });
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

function renderPage(sessionOverride: Session | null = session, search = "") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[`/card/${CARD_ID}${search}`]}>
          <AddCardProvider session={sessionOverride}>
            <Routes>
              <Route path="/card/:cardId" element={<CardDetailPage session={sessionOverride} />} />
            </Routes>
          </AddCardProvider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------
beforeEach(() => {
  mockFrom.mockImplementation(buildFromMock());
  mockRpc.mockImplementation(() => queryBuilder({ data: null, error: null }));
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
const RECENT_RELEASE = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
const BOX = {
  ...MOCK_CARD,
  name: "Base Set Booster Box",
  card_number: null as unknown as string,
  rarity: null as unknown as string,
};
const OBSERVED_SALE = {
  quantity: 1,
  observed_at: new Date(Date.now() - 86_400_000).toISOString(),
  price_cents: 999,
  card_type: "Normal",
  method: "qty_delta",
};
const TWO_VERSIONS = {
  ...MOCK_CARD,
  tcgplayer_prices_by_finish: {
    Normal: { market_cents: 250, low_cents: 200, high_cents: 300, direct_cents: 240 },
    Holofoil: { market_cents: 500, low_cents: 400, high_cents: 600, direct_cents: 490 },
  },
};
const listing = (n: number, cents: number, finish = "Normal") => ({
  id: `bin-${n}`,
  card_type: finish,
  average_price_cents: cents,
  updated_at: new Date().toISOString(),
  listing_url: `https://www.ebay.com/itm/${n}`,
  price_cents_history: [cents],
  ebay_item_id: `v1|${n}|0`,
  rss_title: `Charizard listing ${n}`,
});

/** The page is ready once the card's name is up. */
const ready = (name = "Charizard") => screen.findByRole("heading", { level: 1, name });
const section = (name: string) => screen.getByRole("region", { name });
const given = (over: Parameters<typeof buildFromMock>[0]) => mockFrom.mockImplementation(buildFromMock(over));

describe("CardDetailPage: the card", () => {
  it("holds the page's place while the card loads", () => {
    mockFrom.mockImplementation(() => queryBuilder(new Promise(() => {})));
    mockInvoke.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: "Loading card" })).toBeInTheDocument();
  });

  it("shows name, set, number, rarity and artist, and a way back to the set", async () => {
    renderPage();
    await ready();
    expect(screen.getByText("Base Set, 4/102")).toBeInTheDocument();
    const about = section("About this card");
    expect(within(about).getByText("Rare Holo")).toBeInTheDocument();
    expect(within(about).getByText("Mitsuhiro Arita")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Base Set" })).toBeInTheDocument();
  });

  it("says so when there is no such card", async () => {
    given({ card: null });
    renderPage();
    expect(await screen.findByText("We can’t find that card")).toBeInTheDocument();
  });

  it("offers a retry when the card doesn't load, without the server's words", async () => {
    given({ card: null, cardError: { message: "relation does not exist" } });
    renderPage();
    expect(await screen.findByText("This card didn’t load")).toBeInTheDocument();
    expect(screen.queryByText(/relation does not exist/)).toBeNull();
    given({});
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await ready();
  });

  it("opens the art full screen; Close and Escape both leave it", async () => {
    renderPage();
    await ready();
    const art = screen.getByRole("button", { name: "See Charizard full screen" });
    fireEvent.click(art);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(art);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("CardDetailPage: prices", () => {
  it("leads with TCGplayer and shows eBay sales beside it", async () => {
    renderPage();
    await ready();
    expect(await screen.findByText("TCGplayer price")).toBeInTheDocument();
    expect(await screen.findByText("Average eBay sale")).toBeInTheDocument();
    expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(2);
  });

  it("lets you choose a version, and the price follows", async () => {
    given({ card: TWO_VERSIONS });
    renderPage();
    await ready();
    expect(screen.getByText("TCGplayer price").parentElement).toHaveTextContent("$2.50");
    fireEvent.click(within(screen.getByRole("group", { name: "Version" })).getByText("Holo"));
    expect(screen.getByText("TCGplayer price").parentElement).toHaveTextContent("$5");
    // Holo has no eBay row at all: not checked, which is not the same as none sold.
    expect(screen.getByText("Not checked yet")).toBeInTheDocument();
  });

  it("shines only on a foil version, and sweeps only when one is picked", async () => {
    given({ card: TWO_VERSIONS });
    const { container } = renderPage();
    await ready();
    const versions = within(screen.getByRole("group", { name: "Version" }));
    expect(container.querySelector(".cx-foil")).toBeNull();
    fireEvent.click(versions.getByText("Holo"));
    expect(container.querySelector(".cx-foil-sweep")).not.toBeNull();
    fireEvent.click(versions.getByText("Normal"));
    expect(container.querySelector(".cx-foil")).toBeNull();
  });

  it("says no sales yet when we looked and found none", async () => {
    given({
      soldComps: [{ ...MOCK_SOLD_COMPS[0], average_price_cents: null, sample_size: 0, last_checked_at: "2024-01-01T00:00:00Z" }],
    });
    renderPage();
    await ready();
    expect(await screen.findByText("No eBay sales yet")).toBeInTheDocument();
    expect(screen.queryByText("Average eBay sale")).toBeNull();
  });

  it("never calls an asking price a sale", async () => {
    given({
      soldComps: [{ ...MOCK_SOLD_COMPS[0], average_price_cents: 777, sample_size: 4, source: "browse_estimate" }],
    });
    renderPage();
    await ready();
    const asking = await screen.findByText("Sellers are asking");
    expect(asking.closest(".cx-row")).toHaveTextContent("$7.77");
    expect(asking.closest(".cx-row")).toHaveTextContent("Not a sale");
    expect(screen.queryByText("Average eBay sale")).toBeNull();
    expect(screen.getAllByText("$7.77")).toHaveLength(1);
  });
});

describe("CardDetailPage: new releases", () => {
  it("says prices are still settling, and only then", async () => {
    given({ card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE } });
    renderPage();
    await ready();
    expect(await screen.findByText("Day 3 of 60")).toBeInTheDocument();
    cleanup();
    given({});
    renderPage();
    await ready();
    expect(screen.queryByText(/of 60/)).toBeNull();
  });

  it("leads with the last sale while settling, and keeps the average below", async () => {
    given({
      card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE },
      soldComps: [
        {
          ...MOCK_SOLD_COMPS[0],
          source: "observed",
          average_price_cents: 270,
          most_recent_sold_price_cents: 311,
          most_recent_sold_end_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        },
      ],
    });
    renderPage();
    await ready();
    const line = await screen.findByText("Last eBay sale");
    expect(line).toHaveTextContent("$3.11");
    expect(screen.getByText("Average eBay sale").closest(".cx-row")).toHaveTextContent("$2.70");
  });

  it("a settled card has no last-sale line", async () => {
    renderPage();
    await ready();
    await screen.findByText("Average eBay sale");
    expect(screen.queryByText("Last eBay sale")).toBeNull();
  });

  it("marks a sale from release week", async () => {
    given({ card: { ...MOCK_CARD, set_release_date: RECENT_RELEASE }, observedSales: [OBSERVED_SALE] });
    renderPage();
    await ready();
    const sales = await screen.findByRole("region", { name: "Recent eBay sales" });
    expect(sales).toHaveTextContent("$9.99");
    expect(sales).toHaveTextContent("Release week");
  });

  it("leaves out sales whose title fails the identity check (20261110000000)", async () => {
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
});

describe("CardDetailPage: boxes", () => {
  it("is about a box: no card number, no graded copies", async () => {
    given({ card: BOX, soldComps: [] });
    renderPage();
    expect(await screen.findByRole("region", { name: "About this box" })).toBeInTheDocument();
    expect(screen.queryByText("4/102")).toBeNull();
    expect(screen.queryByText("Graded")).toBeNull();
    // No row yet means it's waiting for its first check, not that it never gets one.
    expect(await screen.findByText("Not checked yet")).toBeInTheDocument();
  });

  it("shows the real eBay price once there are sales", async () => {
    given({ card: BOX, soldComps: [{ ...MOCK_SOLD_COMPS[0], source: "observed", source_confidence: 0.8 }] });
    renderPage();
    expect(await screen.findByText("Average eBay sale")).toBeInTheDocument();
    expect(screen.queryByText("Not checked yet")).toBeNull();
  });
});

describe("CardDetailPage: on eBay now", () => {
  it("shows it's checking while the live look runs", async () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    renderPage();
    await ready();
    expect(await screen.findByText("Checking eBay")).toBeInTheDocument();
  });

  it("free plan: listings are looked up live; the chart stays locked", async () => {
    given({ tier: "free" });
    renderPage();
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "market-comps-card-fetch",
        expect.objectContaining({ body: { pokemon_card_image_id: CARD_ID, force: false } }),
      );
    });
    expect(await screen.findByText(/Nobody is selling this card on eBay right now/)).toBeInTheDocument();
    expect(await screen.findByText(/price has moved over a full year/)).toBeInTheDocument();
    expect(screen.queryByTestId("chart")).toBeNull();
  });

  it("paid plan: gets the chart, no lock", async () => {
    renderPage();
    expect(await screen.findByTestId("chart")).toHaveTextContent("Normal");
    expect(screen.queryByText(/price has moved over a full year/)).toBeNull();
  });

  it("signed out: shows prices and stored listings, and never starts a live look", async () => {
    given({ storedListings: [listing(1, 900), listing(2, 1100, "Holo")] });
    renderPage(null);
    await ready();
    expect(screen.getAllByText("$2.50").length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText("Charizard listing 1")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalled();
    // Their collection isn't shown, and adding asks them to sign in.
    expect(screen.queryByRole("region", { name: "Your copies" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I found this one" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("signed out with nothing stored: offers sign-in that returns here", async () => {
    renderPage(null);
    await ready();
    expect(await screen.findByText(/We haven’t checked eBay for this one yet/)).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/auth?next=${encodeURIComponent(`/card/${CARD_ID}`)}`,
    );
  });

  it.each([
    ["the call fails", { data: null, error: { message: "eBay API error" } }],
    ["the answer isn't ok", { data: { ok: false, error: "No eBay credentials", errors: [] }, error: null }],
  ])("offers a retry when %s, in plain words", async (_, response) => {
    mockInvoke.mockResolvedValue(response);
    renderPage();
    expect(await screen.findByText(/We couldn’t check eBay just now/)).toBeInTheDocument();
    expect(screen.queryByText(/eBay API error|credentials/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
  });

  it("lists every listing on its own page, marked as sponsored asking prices", async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: true, fetchedAt: new Date().toISOString(), rows: [listing(1, 900)], errors: [] },
      error: null,
    });
    renderPage(session, "?view=ebay");
    await ready("Charizard on eBay");
    expect(await screen.findByText("Charizard listing 1")).toBeInTheDocument();
    expect(screen.getByText(/^Asking prices/)).toBeInTheDocument();
    expect(screen.getByText(/As an eBay Partner/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "View on eBay: Charizard listing 1" });
    expect(link).toHaveAttribute("rel", "noopener nofollow sponsored");
    expect(link).toHaveAttribute("href", expect.stringContaining("campid=5339297039&toolid=10001&customid=listings"));
    expect(screen.getByRole("button", { name: /mark/i })).toBeInTheDocument();
  });
});

describe("CardDetailPage: graded prices (paid, migration 20260811000000)", () => {
  const SUMMARIES = [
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
  const openGraded = async () => {
    const tabs = await screen.findByRole("group", { name: "Version" });
    fireEvent.click(within(tabs).getByText("Graded"));
  };

  it("paid plan: lists what each grade sells for", async () => {
    given({ gradedSummaries: SUMMARIES });
    renderPage();
    await openGraded();
    const row = await screen.findByRole("button", { name: /PSA 10.*12 sales/ });
    expect(row).toHaveTextContent("$510");
    expect(row).toHaveTextContent("12 sales");
    expect(screen.queryByText("See what graded copies sell for")).toBeNull();
    expect(await screen.findByTestId("chart")).toHaveTextContent("PSA 10");
  });

  it.each([
    ["free plan", session, "/settings#set-sec-plan"],
    ["signed out", null, `/auth?next=${encodeURIComponent(`/card/${CARD_ID}`)}`],
  ])("%s: locked, and the prices are never asked for", async (_, who, to) => {
    given({ tier: "free", gradedSummaries: SUMMARIES });
    renderPage(who);
    await openGraded();
    expect(await screen.findByRole("heading", { name: "See what graded copies sell for" })).toBeInTheDocument();
    expect(document.querySelector(".cx-unlock a")).toHaveAttribute("href", to);
    expect(mockFrom).not.toHaveBeenCalledWith("graded_card_sold_summaries");
    expect(screen.queryByText(/PSA 10/)).toBeNull();
  });
});

describe("CardDetailPage: live updates", () => {
  it("listens for new eBay sales on this card, and stops on the way out", async () => {
    const { unmount } = renderPage();
    await waitFor(() => expect(mockChannel).toHaveBeenCalledWith(expect.stringContaining(`market_sold_comps:${CARD_ID}`)));
    unmount();
    expect(mockRemoveChannel).toHaveBeenCalled();
  });
});
