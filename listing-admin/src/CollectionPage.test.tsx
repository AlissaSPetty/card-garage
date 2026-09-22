import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import CollectionPage from "./CollectionPage";
import type { PortfolioLine } from "./usePortfolioValuation";
import type { SubscriptionTier } from "./tierConfig";

/**
 * Composition smoke tests for `/collection`. Every data hook is mocked, so
 * these pin what the page assembles and — critically — what it does and does
 * not show a free-tier viewer. The modules' own behaviour is tested next to
 * each module.
 */

let tier: SubscriptionTier = "collector_pro";
let lines: PortfolioLine[] = [];
let valuationLoading = false;
let valuationError: Error | null = null;
let valuationPartialError: Error | null = null;
let sealedMeta = new Map<string, { category: string | null; retailPriceCents: number | null }>();

vi.mock("./usePortfolioValuation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./usePortfolioValuation")>();
  return {
    ...actual,
    usePortfolioValuation: () => ({
      lines,
      totals: {
        totalValueCents: lines.reduce((s, l) => s + l.lineTotalCents, 0),
        singlesValueCents: 0,
        sealedValueCents: 0,
        gradedValueCents: 0,
        unrealizedPnlCents: null,
      },
      isLoading: valuationLoading,
      error: valuationError,
      partialError: valuationPartialError,
    }),
  };
});

vi.mock("./usePortfolioHistory", () => ({
  usePortfolioHistory: () => ({ data: [], isLoading: false }),
  PORTFOLIO_HISTORY_DAYS: 90,
}));

vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier, tierReady: true }),
}));

vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: false, isOperatorReady: true }),
}));

vi.mock("./useAlerts", () => ({
  useUserAlerts: () => ({ data: [] }),
}));

vi.mock("./useWatchlist", () => ({
  useWatchlist: () => ({ data: new Set<string>() }),
}));

vi.mock("./useCollection", () => ({
  useCollectionAdjust: () => ({ mutate: vi.fn(), error: null }),
  collectionKey: (cardId: string, cardType: string) => `${cardId}::${cardType}`,
}));

vi.mock("./useGradedCollection", () => ({
  useGradedCollectionAdjust: () => ({ mutate: vi.fn(), error: null }),
}));

// `useActiveCollection` resolves the stored active-collection id against the
// user's memberships through a useQuery, and this file deliberately has no
// QueryClient (see the quick-add note below). An empty membership list
// resolves to the personal collection, which is what these cases exercise.
vi.mock("./useMyCollections", () => ({
  useMyCollections: () => ({ data: [], isLoading: false }),
}));

// Same reason as the quick-add stub below: the §7 countdown banner runs two
// useQuery calls of its own and this file has no QueryClient. Its show/hide
// rules and copy are covered in DowngradeCountdownBanner.test.tsx.
vi.mock("./DowngradeCountdownBanner", () => ({
  default: () => null,
}));

// HoldingsList renders for real here; its quick-add search issues a query, and
// this file deliberately has no QueryClient. Covered in its own suites.
vi.mock("./collection/useQuickAddSearch", () => ({
  useQuickAddSearch: () => ({ candidates: [], isSearching: false, enabled: false }),
  useQuickAdd: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

// SetCompletionPanel asks for its sets' logo/symbol images, which is a useQuery
// of its own, and this file deliberately has no QueryClient. The images are
// decorative (the set name is the label), so an empty map is the honest stub —
// it is also the real hook's result for a set with no TCGdex image.
vi.mock("./useSetImages", () => ({
  useSetImages: () => new Map(),
}));

vi.mock("./collection/useSealedInsights", () => ({
  useSealedInsights: () => ({
    metaByCardId: sealedMeta,
    ghostRows: [],
    ghostTotal: 0,
    isLoading: false,
  }),
}));

vi.mock("./collection/useCollectionInsights", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./collection/useCollectionInsights")>();
  return {
    ...actual,
    useCollectionInsights: () => ({
      binByHolding: new Map(),
      salesByCard: new Map(),
      gradedByCard: new Map(),
      catalogBySet: new Map(),
      watchedById: new Map(),
      sparklineByCard: new Map(),
      isLoading: false,
    }),
  };
});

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

/**
 * The portfolio total deliberately appears twice — in the hero and in the
 * donut's hole — so assertions name which one they mean.
 */
function heroFigure(): string {
  return document.querySelector(".cg-cd-hero-figure")?.textContent ?? "";
}

function renderPage() {
  return render(
    <MemoryRouter>
      <CollectionPage
        session={session}
        theme="dark"
        setTheme={() => {}}
        onSignOut={() => {}}
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  tier = "collector_pro";
  valuationLoading = false;
  lines = [
    line({ cardId: "a", name: "Umbreon ex", cardSet: "Prismatic Evolutions", lineTotalCents: 40_000 }),
    line({ cardId: "b", name: "Pikachu ex", cardSet: "Surging Sparks", lineTotalCents: 7_400 }),
  ];
});

describe("CollectionPage", () => {
  it("leads with the portfolio value and the modules beneath it", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "My Collection" })).toBeInTheDocument();
    expect(heroFigure()).toBe("$474");
    for (const title of [
      "Portfolio value",
      "Value history",
      "Value confidence",
      "Where value sits",
      // The All scope mixes singles and sealed, so the ranked module is
      // scope-neutral "holdings" here, never the misleading "cards".
      "Highest-value holdings",
      "Highest-value series",
      "Movers today",
      "Sell or grade",
      "Set completion",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(
      screen.queryByRole("heading", { name: "Highest-value cards" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the methodology disclosure on the page", () => {
    renderPage();
    expect(
      screen.getByText(/blend the eBay sold average with the TCGplayer market price/),
    ).toBeInTheDocument();
  });

  it("offers no refresh control — the app is read-only for sold comps", () => {
    renderPage();
    expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();
  });

  /**
   * Loading must not be mistaken for empty. Every module is derived from the
   * valuation, so a first read still in flight used to paint a $0 hero and a
   * row of "nothing here yet" panels — confident claims about a collection
   * nobody had read.
   */
  it("skeletons every module until the first read lands", () => {
    valuationLoading = true;
    lines = [];
    const { container } = renderPage();

    expect(container.querySelector(".cg-cd-skeleton-row")).toBeInTheDocument();
    expect(screen.queryByText("Nothing in your collection yet")).not.toBeInTheDocument();
    expect(heroFigure()).toBe("");
    // The panels are named while they load, so it's clear what is still coming.
    for (const title of ["Where value sits", "Sell or grade", "Holdings"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    // ...and no module claims a figure it cannot know yet.
    expect(screen.queryByText("Nothing to break down yet.")).not.toBeInTheDocument();
  });

  it("shows a first-run state that names the ways in", () => {
    lines = [];
    renderPage();
    expect(screen.getByText("Nothing in your collection yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Browse the catalog/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Import a CSV/ })).toBeInTheDocument();
  });

  describe("free tier", () => {
    beforeEach(() => {
      tier = "free";
    });

    it("locks history, grading and alerts visibly rather than hiding them", () => {
      renderPage();
      expect(screen.getByText(/Value history and gain\/loss tracking are a Collector Pro/))
        .toBeInTheDocument();
      expect(screen.getByText(/Graded prices/)).toBeInTheDocument();
      expect(screen.getByText(/Price alerts email you/)).toBeInTheDocument();
      expect(screen.getAllByRole("link", { name: /Upgrade to Collector Pro/ }).length)
        .toBeGreaterThan(0);
    });

    it("still shows the free value, confidence and holdings", () => {
      renderPage();
      expect(heroFigure()).toBe("$474");
      expect(screen.getByRole("heading", { name: "Value confidence" })).toBeInTheDocument();
      // The card is named in the ranked breakdown AND in the inventory; the
      // inventory is the one gating would have removed.
      const holdings = screen.getByRole("region", { name: "Holdings" });
      expect(within(holdings).getByText("Umbreon ex")).toBeInTheDocument();
    });

    it("disables the chart range selector it cannot serve", () => {
      renderPage();
      expect(screen.getByRole("button", { name: "90D" })).toBeDisabled();
    });
  });

  it("scopes every module when the sealed/singles switch is used", async () => {
    const user = userEvent.setup();
    lines = [
      line({ cardId: "a", name: "Umbreon ex", lineTotalCents: 40_000 }),
      line({
        cardId: "b",
        name: "Booster Box",
        isSealed: true,
        cardNumber: null,
        lineTotalCents: 12_000,
      }),
    ];
    renderPage();

    expect(heroFigure()).toBe("$520");

    await user.click(screen.getByRole("button", { name: "Sealed" }));

    expect(heroFigure()).toBe("$120");
    expect(screen.queryByText("Umbreon ex")).not.toBeInTheDocument();
    // Sealed product has no set checklist, so that module drops out entirely.
    expect(screen.queryByRole("heading", { name: "Set completion" })).not.toBeInTheDocument();
  });

  /**
   * The bundle lists error states under "Not yet designed". They were shipped
   * because the alternative was worse: a failed read produces zero lines, so
   * the page told a collector with a full collection that they owned nothing.
   */
  describe("load failures", () => {
    afterEach(() => {
      valuationError = null;
      valuationPartialError = null;
    });

    it("says the read failed instead of showing the first-run empty state", () => {
      lines = [];
      valuationError = new Error("URI too long");
      renderPage();

      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your collection");
      // The distinction that matters: this must never read as data loss.
      expect(screen.queryByText("Nothing in your collection yet")).not.toBeInTheDocument();
      expect(screen.getByText(/URI too long/)).toBeInTheDocument();
    });

    it("still shows the first-run empty state when the read simply found nothing", () => {
      lines = [];
      valuationError = null;
      renderPage();

      expect(screen.getByText("Nothing in your collection yet")).toBeInTheDocument();
      expect(screen.queryByText("Couldn't load your collection")).not.toBeInTheDocument();
    });

    it("flags incomplete totals when only the pricing inputs failed", () => {
      lines = [line({ cardId: "a", name: "Umbreon ex" })];
      valuationPartialError = new Error("sold comps unavailable");
      renderPage();

      // The holdings still render — only the figures are degraded. Scoped to
      // the inventory: the name also appears in the ranked breakdowns.
      const holdings = screen.getByRole("region", { name: "Holdings" });
      expect(within(holdings).getByText("Umbreon ex")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("totals below are incomplete");
    });
  });

describe("sealed scope", () => {
  const sealed = (over = {}) =>
    line({
      isSealed: true,
      cardType: "Normal",
      cardNumber: null,
      cardSet: null,
      series: null,
      ...over,
    });

  async function switchTo(label: string) {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: label }));
    return user;
  }

  beforeEach(() => {
    lines = [
      line({ cardId: "a", name: "Umbreon ex", lineTotalCents: 40_000 }),
      sealed({ cardId: "s1", name: "Prismatic Evolutions Booster Box", lineTotalCents: 60_000 }),
    ];
    sealedMeta = new Map([["s1", { category: "booster_box", retailPriceCents: null }]]);
    localStorage.clear();
  });

  it("swaps in the sealed module set", async () => {
    renderPage();
    await switchTo("Sealed");

    for (const title of ["Sealed value", "Sealed value history", "Value by product line", "Held longest"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByRole("region", { name: "Sealed holdings" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Highest-value products" })).toBeInTheDocument();
  });

  it("hides the modules that have no meaning for sealed product", async () => {
    renderPage();
    await switchTo("Sealed");

    // Grading ROI would price a transaction that cannot happen; a set
    // checklist has no denominator for product.
    expect(screen.queryByRole("heading", { name: "Sell or grade" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Set completion" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Highest-value series" })).not.toBeInTheDocument();
  });

  it("keeps alerts — they work on sealed product", async () => {
    renderPage();
    await switchTo("Sealed");
    expect(screen.getByRole("heading", { name: "Alerts & watchlist" })).toBeInTheDocument();
  });

  it("scopes the total to the sealed holdings", async () => {
    renderPage();
    expect(heroFigure()).toBe("$1,000");
    await switchTo("Sealed");
    expect(heroFigure()).toBe("$600");
  });

  it("states the sealed valuation rule verbatim", async () => {
    renderPage();
    await switchTo("Sealed");
    expect(screen.getByText(/factory-sealed only/)).toBeInTheDocument();
  });

  it("persists the ownership toggle across a Singles switch and a reload", async () => {
    renderPage();
    const user = await switchTo("Sealed");

    await user.click(screen.getByRole("button", { name: "All sealed" }));
    expect(localStorage.getItem("listing-admin-collection-ownership")).toBe("all");

    await user.click(screen.getByRole("button", { name: "Singles" }));
    await user.click(screen.getByRole("button", { name: "Sealed" }));
    expect(screen.getByRole("button", { name: "All sealed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // A fresh mount reads it back — this is the "survives a reload" case.
    cleanup();
    renderPage();
    await switchTo("Sealed");
    expect(screen.getByRole("button", { name: "All sealed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers the scope switch only once the collector owns sealed product", () => {
    lines = [line({ cardId: "a" })];
    renderPage();
    expect(screen.queryByRole("button", { name: "Sealed" })).not.toBeInTheDocument();
  });
});

/**
 * Issue #65: the Singles/Sealed view filter is persisted per-device, and a
 * singles-only binder opened while it is stuck on "Sealed" filters out every
 * holding. The cards are real (a co-viewer at scope "all" sees them), so this
 * must never read as an empty collection, and the user must always have a way
 * back to "All".
 */
describe("view-filter recovery", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("shows a recoverable notice — not the empty state — when the scope hides everything", async () => {
    localStorage.setItem("listing-admin-collection-scope", "sealed");
    lines = [
      line({ cardId: "a", name: "Umbreon ex", lineTotalCents: 40_000 }),
      line({ cardId: "b", name: "Pikachu ex", lineTotalCents: 7_400 }),
    ];
    renderPage();

    // Not "you own nothing" — the cards exist, the view is hiding them.
    expect(screen.getByText("Hidden by the Sealed view")).toBeInTheDocument();
    expect(screen.queryByText("Nothing in your collection yet")).not.toBeInTheDocument();
    // The header scope control is unhidden even with no sealed holdings, so
    // "All" is reachable on the page.
    const showAll = screen.getByRole("button", { name: "Show all holdings" });
    expect(showAll).toBeInTheDocument();

    // One tap restores the full collection.
    await userEvent.setup().click(showAll);
    expect(screen.queryByText("Hidden by the Sealed view")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Holdings" })).toBeInTheDocument();
  });
});
});
