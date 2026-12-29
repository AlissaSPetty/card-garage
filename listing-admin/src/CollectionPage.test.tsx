import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import CollectionPage from "./CollectionPage";
import type { PortfolioLine } from "./usePortfolioValuation";
import type { PortfolioSnapshotPoint } from "./usePortfolioHistory";
import type { SubscriptionTier } from "./tierConfig";
import type { MyCollection } from "./useMyCollections";
import type { HoldingChange } from "./collection/collectionView";

/** What the page puts together, and what a free or signed-out person never gets. */

const state = vi.hoisted(() => ({
  tier: "seller_pro" as string,
  lines: [] as unknown[],
  loading: false,
  error: null as Error | null,
  partialError: null as Error | null,
  history: [] as unknown[],
  collections: [] as unknown[],
  trial: true,
  canBuy: true,
  sales: new Map<string, number>(),
  changes: new Map<string, unknown>(),
}));
const spies = vi.hoisted(() => ({
  valuation: vi.fn(),
  history: vi.fn(),
  changes: vi.fn(),
  refetch: vi.fn(),
  from: vi.fn(),
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      spies.from(table);
      const done = Promise.resolve({ data: [], error: null });
      const q: unknown = new Proxy(done, {
        get: (t, k) =>
          k === "then" || k === "catch" || k === "finally"
            ? (t as never as Record<string, () => void>)[k as string]!.bind(t)
            : () => q,
      });
      return q;
    },
  },
}));
vi.mock("./nativePlatform", async (orig) => ({
  ...(await orig<typeof import("./nativePlatform")>()),
  purchasesAllowed: () => state.canBuy,
}));
vi.mock("./usePortfolioValuation", async (orig) => ({
  ...(await orig<typeof import("./usePortfolioValuation")>()),
  usePortfolioValuation: (...a: unknown[]) => {
    spies.valuation(...a);
    return {
      lines: state.lines,
      isLoading: state.loading,
      error: state.error,
      partialError: state.partialError,
      refetch: spies.refetch,
    };
  },
}));
vi.mock("./usePortfolioHistory", () => ({
  usePortfolioHistory: (id: unknown) => {
    spies.history(id);
    return { data: state.history, isLoading: false, error: null, refetch: vi.fn() };
  },
}));
vi.mock("./collection/usePriceChanges", () => ({
  usePriceChanges: (_l: unknown, _r: unknown, enabled: boolean) => {
    spies.changes(enabled);
    return { changes: enabled ? state.changes : new Map(), isLoading: false, error: null, refetch: vi.fn() };
  },
}));
vi.mock("./useSubscriptionTier", () => ({ useSubscriptionTier: () => ({ tier: state.tier, tierReady: true }) }));
vi.mock("./useIsOperator", () => ({ useIsOperator: () => ({ isOperator: false }) }));
vi.mock("./useAlerts", () => ({ useUserAlerts: () => ({ data: [] }) }));
vi.mock("./useWatchlist", () => ({ useWatchlist: () => ({ data: new Set<string>() }) }));
vi.mock("./alerts/useTrialAvailable", () => ({ useTrialAvailable: () => state.trial }));
vi.mock("./useMyCollections", () => ({ useMyCollections: () => ({ data: state.collections, isLoading: false }) }));
vi.mock("./useBinder", () => ({ useBinderMembers: () => ({ data: undefined }) }));
vi.mock("./DowngradeCountdownBanner", () => ({ default: () => null }));
vi.mock("./useSetImages", () => ({ useSetImages: () => new Map() }));
vi.mock("./useMovers", () => ({
  useMovers: () => ({
    data: [{ id: "m1", name: "Lucario", image_url: null, tcgplayer_price_cents: 299_800, deltaCents: 25_500 }],
    isLoading: false,
    error: null,
  }),
}));
vi.mock("./useCardDetailPrefetch", () => ({
  useCardDetailPrefetch: () => ({ prefetchCardDetail: vi.fn(), cancelPrefetchCardDetail: vi.fn() }),
}));
vi.mock("./collection/useCollectionInsights", async (orig) => ({
  ...(await orig<typeof import("./collection/useCollectionInsights")>()),
  useCollectionInsights: () => ({
    binByHolding: new Map([
      ["a::Holo", { cardId: "a", cardType: "Holo", priceCents: 84_000, listingUrl: "u", updatedAt: null }],
    ]),
    salesByCard: state.sales,
    catalogBySet: new Map(),
    watchedById: new Map(),
    isLoading: false,
  }),
}));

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
    tcgBasis: "market" as const,
    soldUnitCents: 12_000,
    unitValueCents: 12_000,
    lineTotalCents: 12_000,
    soldMissing: false,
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

const session = { user: { id: "user-1" } } as unknown as Session;
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

const snapshot = (n: number, total: number, sealed = 0): PortfolioSnapshotPoint => ({
  snapshotDate: daysAgo(n),
  totalValueCents: total,
  singlesValueCents: total - sealed,
  sealedValueCents: sealed,
  gradedValueCents: 0,
});

const collection = (over: Partial<MyCollection>): MyCollection => ({
  id: "mine",
  name: "My Collection",
  is_default: true,
  visibility: "private",
  share_token: null,
  archived_at: null,
  last_activity_at: null,
  owner_user_id: "user-1",
  role: "owner",
  is_favorite: false,
  ...over,
});

function renderPage(who: Session | null = session) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CollectionPage session={who} theme="dark" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const total = () => document.querySelector(".co-total")?.textContent ?? "";
const section = (name: string) => screen.queryByRole("heading", { name });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  const tier: SubscriptionTier = "seller_pro";
  const changes = new Map<string, HoldingChange>();
  Object.assign(state, {
    tier,
    loading: false,
    error: null,
    partialError: null,
    history: [snapshot(30, 30_000), snapshot(1, 45_000)],
    collections: [collection({})],
    trial: true,
    canBuy: true,
    sales: new Map(),
    changes,
    lines: [
      line({ cardId: "a", name: "Umbreon ex", unitValueCents: 40_000, lineTotalCents: 40_000 }),
      line({ cardId: "b", name: "Pikachu ex", cardSet: "Surging Sparks", unitValueCents: 7_400, lineTotalCents: 7_400 }),
    ],
  });
});

describe("CollectionPage", () => {
  it("leads with the total and how it changed", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(total()).toBe("$474");
    expect(screen.getByText(/in 30 days/)).toHaveTextContent("up $174 (58%) in 30 days");
    for (const name of ["Price changes", "Where the value is", "Your most valuable sets", "How sure is this total?", "Everything you have"]) {
      expect(section(name)).toBeInTheDocument();
    }
  });

  it("says since when, instead of a full range, when the history is shorter", () => {
    state.history = [snapshot(10, 40_000)];
    renderPage();
    expect(document.querySelector(".co-change")).toHaveTextContent(/since/);
    expect(screen.queryByText(/in 30 days$/)).not.toBeInTheDocument();
  });

  it("claims no change on the first day", () => {
    state.history = [];
    renderPage();
    expect(screen.getByText("Your chart starts tomorrow")).toBeInTheDocument();
    expect(document.querySelector(".co-change")).toBeNull();
  });

  it("offers cards and boxes apart only when there are both", async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();
    expect(screen.queryByRole("button", { name: "Boxes" })).not.toBeInTheDocument();
    unmount();

    state.lines = [
      ...state.lines,
      line({ cardId: "x", name: "Booster Box", isSealed: true, unitValueCents: 12_000, lineTotalCents: 12_000 }),
    ];
    renderPage();
    expect(total()).toBe("$594");
    await user.click(screen.getByRole("button", { name: "Boxes" }));
    expect(total()).toBe("$120");
    expect(screen.getByText(/Your boxes are worth/)).toBeInTheDocument();
    // Only the chart follows the choice: the rest of the page stays whole.
    expect(screen.getAllByText("Umbreon ex").length).toBeGreaterThan(0);
  });

  it("offers no way to refresh sold prices", () => {
    renderPage();
    expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();
  });

  it("calls the eBay price an asking price and never mentions grading profit", () => {
    state.sales = new Map([["a", 14], ["b", 4]]);
    renderPage();
    expect(section("Easy to sell right now")).toBeInTheDocument();
    expect(screen.getByText("14 sales in 30 days")).toBeInTheDocument();
    expect(screen.getByText("One is on eBay for $840, asking price")).toBeInTheDocument();
    expect(screen.queryByText("4 sales in 30 days")).not.toBeInTheDocument();
    expect(screen.queryByText(/grade it|grading profit/i)).not.toBeInTheDocument();
  });

  it("claims nothing until the first read lands", () => {
    state.loading = true;
    state.lines = [];
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Loading your collection");
    expect(screen.queryByText("Your collection starts here")).not.toBeInTheDocument();
    expect(total()).toBe("");
  });

  it("shows a new collector the ways in", () => {
    state.lines = [];
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Your collection starts here" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find your first card" })).toHaveAttribute("href", "/search");
    expect(screen.getByRole("link", { name: "Import a spreadsheet" })).toHaveAttribute("href", "/collection/import");
  });

  it("never tells someone their cards are gone when the read failed", async () => {
    state.lines = [];
    state.error = new Error("URI too long");
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Your cards are safe");
    expect(screen.queryByText("Your collection starts here")).not.toBeInTheDocument();
    expect(screen.queryByText(/URI too long/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(spies.refetch).toHaveBeenCalled();
  });

  it("says the total is incomplete when only the prices failed", () => {
    state.partialError = new Error("boom");
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Some prices didn’t load");
    expect(total()).toBe("$474");
  });

  describe("free", () => {
    beforeEach(() => {
      state.tier = "free";
    });

    it("locks the chart and never asks for the paid data", () => {
      renderPage();
      expect(screen.getByRole("heading", { name: "Unlock to see more" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Try it free for 14 days" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "30 days" })).not.toBeInTheDocument();
      expect(document.querySelector(".co-change")).toBeNull();
      expect(section("Price changes")).not.toBeInTheDocument();
      expect(screen.queryByText("Highest ever")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Change/ })).not.toBeInTheDocument();
      expect(spies.history).toHaveBeenCalledWith(null);
      expect(spies.changes).not.toHaveBeenCalledWith(true);
      expect(spies.from).not.toHaveBeenCalledWith("portfolio_value_snapshots");
    });

    it("keeps the total, how sure it is and every card", () => {
      renderPage();
      expect(total()).toBe("$474");
      expect(section("How sure is this total?")).toBeInTheDocument();
      expect(screen.getAllByText("Umbreon ex").length).toBeGreaterThan(0);
    });

    it("promises no trial to someone who already had one", () => {
      state.trial = false;
      renderPage();
      expect(screen.queryByText(/free for 14 days/)).not.toBeInTheDocument();
    });

    it("has no price, trial or link in the iPhone app", () => {
      state.canBuy = false;
      renderPage();
      expect(screen.getByText("Part of a paid plan")).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/\$12|trial|14 days|unlock|upgrade/i);
      expect(document.querySelector('a[href*="set-sec-plan"]')).toBeNull();
    });
  });

  describe("binders", () => {
    it("links a shared binder to its settings, not My Collection", () => {
      const { unmount } = renderPage();
      expect(screen.queryByRole("link", { name: "Binder settings" })).not.toBeInTheDocument();
      unmount();

      state.collections = [collection({}), collection({ id: "b1", name: "Trades", is_default: false })];
      localStorage.setItem("listing-admin-active-collection", "b1");
      renderPage();
      expect(screen.getByText(/This binder is worth/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Binder settings" })).toHaveAttribute("href", "/collection/binder");
    });

    it("keeps an archived binder read-only", () => {
      state.collections = [
        collection({}),
        collection({ id: "b1", name: "Trades", is_default: false, archived_at: "2026-01-01" }),
      ];
      localStorage.setItem("listing-admin-active-collection", "b1");
      renderPage();
      expect(screen.getByText(/is archived/)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Import a spreadsheet" })).not.toBeInTheDocument();
    });
  });

  describe("signed out", () => {
    it("shows the public page and reads no account data", () => {
      renderPage(null);
      expect(screen.getByRole("heading", { level: 1, name: "What’s your collection worth?" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Start your collection" })).toHaveAttribute(
        "href",
        "/auth?next=%2Fcollection",
      );
      expect(screen.getByText("Lucario")).toBeInTheDocument();
      expect(spies.valuation).not.toHaveBeenCalled();
      expect(spies.history).not.toHaveBeenCalled();
      expect(spies.from).not.toHaveBeenCalled();
    });

    it("mentions no purchase in the iPhone app", () => {
      state.canBuy = false;
      renderPage(null);
      expect(document.body).not.toHaveTextContent(/\$12 a month|trial|14 days|unlock/i);
    });
  });
});
