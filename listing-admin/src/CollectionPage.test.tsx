import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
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
let valuationError: Error | null = null;
let valuationPartialError: Error | null = null;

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
        unrealizedPnlEstimated: false,
      },
      isLoading: false,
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
  useCollectionAdjust: () => ({ mutate: vi.fn() }),
  collectionKey: (cardId: string, cardType: string) => `${cardId}::${cardType}`,
}));

vi.mock("./useGradedCollection", () => ({
  useGradedCollectionAdjust: () => ({ mutate: vi.fn() }),
}));

// HoldingsList renders for real here; its quick-add search issues a query, and
// this file deliberately has no QueryClient. Covered in its own suites.
vi.mock("./collection/useQuickAddSearch", () => ({
  useQuickAddSearch: () => ({ candidates: [], isSearching: false, enabled: false }),
  useQuickAdd: () => ({ mutate: vi.fn(), isPending: false, error: null }),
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
    isSealed: false,
    tcgUnitCents: 10_000,
    soldUnitCents: 12_000,
    unitValueCents: 12_000,
    lineTotalCents: 12_000,
    soldMissing: false,
    deltaCents: null,
    soldTrust: null,
    costBasisUnitCents: null,
    costBasisTotalCents: null,
    unrealizedPnlCents: null,
    costBasisEstimated: false,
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
      "Highest-value series",
      "Movers today",
      "Sell or grade",
      "Set completion",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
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
   * POST-13. The Ledger rebuild dropped the Export CSV button, which left the
   * feature with no UI on any route — its module stayed unit-tested and
   * unreachable. These pin that it has a home again, and that the home is
   * tier-correct.
   */
  describe("CSV export", () => {
    it("offers export to a paying collector", () => {
      tier = "collector_pro";
      lines = [line({ cardId: "a", name: "Umbreon ex" })];
      renderPage();
      expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    });

    it("omits export when there is nothing to export", () => {
      // Found in the browser: an empty collection still offered Export, which
      // downloaded a header-and-footer-only file.
      tier = "collector_pro";
      lines = [];
      renderPage();
      expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    });

    it("omits export on the free tier", () => {
      tier = "free";
      lines = [line({ cardId: "a", name: "Umbreon ex" })];
      renderPage();
      expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    });

    it("exports the whole collection, not just the active scope", async () => {
      const user = userEvent.setup();
      tier = "collector_pro";
      lines = [
        line({ cardId: "a", name: "Umbreon ex", lineTotalCents: 40_000 }),
        line({ cardId: "b", name: "Booster Box", isSealed: true, cardNumber: null }),
      ];

      const createObjectURL = vi.fn((_blob: Blob) => "blob:mock");
      const revokeObjectURL = vi.fn();
      vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
      const clicked = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});

      renderPage();
      // Narrow the page to sealed first: a scoped export would silently ship a
      // one-row file because a filter chip happened to be set.
      await user.click(screen.getByRole("button", { name: "Sealed" }));
      await user.click(screen.getByRole("button", { name: "Export" }));

      expect(clicked).toHaveBeenCalled();
      const blob = createObjectURL.mock.calls[0]![0];
      const csv = await blob.text();
      expect(csv).toContain("Umbreon ex");
      expect(csv).toContain("Booster Box");
      expect(screen.getByRole("status").textContent).toMatch(/Exported 2 rows/);

      clicked.mockRestore();
      vi.unstubAllGlobals();
    });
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
});
