import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";
import type {
  CollectionQuickViewData,
  QuickViewCardRef,
  QuickViewMover,
} from "./useCollectionQuickView";

// The widget is purely presentational — the hook is mocked so these tests
// pin the 2026-07-24 design-3a layout (tabbed insights panel, no
// "Recently added" section) rather than any query behavior.
const mockUseCollectionQuickView = vi.fn();
vi.mock("./useCollectionQuickView", () => ({
  useCollectionQuickView: (...args: unknown[]) => mockUseCollectionQuickView(...args),
}));

function cardRef(over: Partial<QuickViewCardRef> = {}): QuickViewCardRef {
  return {
    id: "card-1",
    listKey: "card-1::Normal::::",
    name: "Charizard",
    imageUrl: null,
    setLabel: "Base Set · 4",
    priceCents: 42_000,
    isGraded: false,
    ...over,
  };
}

function mover(over: Partial<QuickViewMover> = {}): QuickViewMover {
  return {
    ...cardRef(),
    deltaCents: 1_500,
    deltaPct: 12,
    ...over,
  };
}

function makeData(over: Partial<CollectionQuickViewData> = {}): CollectionQuickViewData {
  return {
    hasCollection: true,
    totalOwned: 12,
    uniqueSets: 3,
    totalValueCents: 123_456,
    changePct30d: 8.4,
    changeCents30d: 9_000,
    sparkline: [100, 200, 300],
    sparklineLabels: ["Jun", "Jul", "Jul 24"],
    mostValuable: [cardRef()],
    biggestMovers: [mover()],
    biggestDrops: [mover({ id: "card-2", listKey: "card-2", name: "Blastoise", deltaCents: -800, deltaPct: -6 })],
    alertCount: 0,
    stats: {
      cardsTotal: 12,
      cardsRaw: 10,
      cardsGraded: 2,
      addedPerMonth: 4,
      groupsTotal: 3,
      groupsComplete: 1,
      groupsInProgress: 2,
      mostCollectedSets: [{ name: "Base Set", owned: 50, total: 102, pct: 49 }],
      rarity: [{ label: "Holo Rare", count: 6 }],
    },
    lastUpdated: Date.UTC(2026, 6, 24),
    isLoading: false,
    ...over,
  };
}

function renderWidget(
  data: CollectionQuickViewData = makeData(),
  props: { loggedOut?: boolean; catalogMode?: "singles" | "sealed" } = {},
) {
  mockUseCollectionQuickView.mockReturnValue(data);
  const { loggedOut = false, catalogMode = "singles" } = props;
  return render(
    <MemoryRouter>
      <CollectionQuickViewWidget userId={loggedOut ? undefined : "user-1"} catalogMode={catalogMode} />
    </MemoryRouter>,
  );
}

/** The toggle-bar label repeats the active panel's heading, so panel-content
 *  assertions scope to the panel rather than the whole widget. */
function insightsPanel(): HTMLElement {
  const panel = document.querySelector(".cg-cw-movers-panel, .cg-cw-stats-panel");
  if (!panel) throw new Error("no insights panel rendered");
  return panel as HTMLElement;
}

describe("CollectionQuickViewWidget visibility", () => {
  it("renders nothing while logged out", () => {
    const { container } = renderWidget(makeData(), { loggedOut: true });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing until the user owns something", () => {
    const { container } = renderWidget(makeData({ hasCollection: false }));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("CollectionQuickViewWidget insights tabs", () => {
  it("opens on the Stats tab", () => {
    renderWidget();
    expect(screen.getByRole("tab", { name: "Stats" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Movers" })).toHaveAttribute("aria-selected", "false");
    // Toggle-bar heading tracks the active tab.
    expect(screen.getByText("Collection stats")).toBeInTheDocument();
    // Stats panel content is present, movers panel content is not.
    expect(screen.getByText("Cards owned")).toBeInTheDocument();
    expect(screen.getByText("Sets tracked")).toBeInTheDocument();
    expect(screen.queryByText("Biggest movers")).not.toBeInTheDocument();
    expect(screen.queryByText("Biggest drops")).not.toBeInTheDocument();
  });

  it("swaps to the movers panel and back", async () => {
    const user = userEvent.setup();
    renderWidget();

    await user.click(screen.getByRole("tab", { name: "Movers" }));
    expect(screen.getByRole("tab", { name: "Movers" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Stats" })).toHaveAttribute("aria-selected", "false");
    expect(insightsPanel()).toHaveClass("cg-cw-movers-panel");
    const movers = within(insightsPanel());
    expect(movers.getByText("Biggest movers")).toBeInTheDocument();
    expect(movers.getByText("Biggest drops")).toBeInTheDocument();
    expect(movers.getByText("Blastoise")).toBeInTheDocument();
    // Stats tiles are unmounted, not merely hidden.
    expect(screen.queryByText("Cards owned")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Stats" }));
    expect(screen.getByText("Cards owned")).toBeInTheDocument();
    expect(screen.queryByText("Biggest drops")).not.toBeInTheDocument();
  });

  it("shows per-side empty notes when a movers list is empty", async () => {
    const user = userEvent.setup();
    renderWidget(makeData({ biggestMovers: [], biggestDrops: [] }));

    await user.click(screen.getByRole("tab", { name: "Movers" }));
    expect(screen.getByText("No gainers in the last 24h.")).toBeInTheDocument();
    expect(screen.getByText("No decliners in the last 24h.")).toBeInTheDocument();
  });

  it("renders signed deltas per direction", async () => {
    const user = userEvent.setup();
    renderWidget();

    await user.click(screen.getByRole("tab", { name: "Movers" }));
    expect(screen.getByText(/▲ \+\$15/)).toBeInTheDocument();
    expect(screen.getByText(/▼ −\$8/)).toBeInTheDocument();
  });
});

describe("CollectionQuickViewWidget summary column", () => {
  it("renders portfolio value, 30d change and the most-valuable rows", () => {
    renderWidget();
    expect(screen.getByText("Portfolio value")).toBeInTheDocument();
    expect(screen.getByText("$1,235")).toBeInTheDocument();
    expect(screen.getByText("▲ +8%")).toBeInTheDocument();
    expect(screen.getByText("Most valuable")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Charizard/ })).toHaveAttribute("href", "/card/card-1");
    expect(screen.getByText("$420")).toBeInTheDocument();
  });

  it("omits the change badge and sparkline when there is no history", () => {
    renderWidget(makeData({ changePct30d: null, sparkline: [], sparklineLabels: [] }));
    expect(screen.queryByText(/▲ \+8%/)).not.toBeInTheDocument();
    expect(document.querySelector(".cg-cw-sparkline")).toBeNull();
  });

  it("links the footer to the full collection", () => {
    renderWidget();
    expect(screen.getByRole("link", { name: /View full collection/ })).toHaveAttribute(
      "href",
      "/collection",
    );
  });
});

describe("CollectionQuickViewWidget alerts strip", () => {
  it("stays hidden with no active alerts", () => {
    renderWidget();
    expect(screen.queryByText(/price alert/)).not.toBeInTheDocument();
  });

  it("singularizes one alert and links to /alerts", () => {
    renderWidget(makeData({ alertCount: 1 }));
    const strip = screen.getByRole("link", { name: /price alert active/ });
    expect(strip).toHaveAttribute("href", "/alerts");
    expect(strip).toHaveTextContent("1 price alert active");
  });

  it("pluralizes multiple alerts", () => {
    renderWidget(makeData({ alertCount: 3 }));
    expect(screen.getByRole("link", { name: /price alerts active/ })).toHaveTextContent(
      "3 price alerts active",
    );
  });
});

describe("CollectionQuickViewWidget stats panel", () => {
  it("lists every most-collected set with its completion percent", () => {
    renderWidget(
      makeData({
        stats: {
          ...makeData().stats,
          mostCollectedSets: [
            { name: "Base Set", owned: 50, total: 102, pct: 49 },
            { name: "Jungle", owned: 30, total: 64, pct: 47 },
            { name: "Fossil", owned: 20, total: 62, pct: 32 },
            { name: "Team Rocket", owned: 10, total: 83, pct: 12 },
          ],
        },
      }),
    );
    expect(screen.getByText("Most collected sets")).toBeInTheDocument();
    for (const [name, pct] of [
      ["Base Set", "49%"],
      ["Jungle", "47%"],
      ["Fossil", "32%"],
      ["Team Rocket", "12%"],
    ]) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByText(pct)).toBeInTheDocument();
    }
  });

  it("drops the sets/rarity row when both are empty", () => {
    renderWidget(
      makeData({ stats: { ...makeData().stats, mostCollectedSets: [], rarity: [] } }),
    );
    expect(screen.queryByText("Most collected sets")).not.toBeInTheDocument();
    expect(screen.queryByText("By rarity")).not.toBeInTheDocument();
    // The owned/sets tile row survives.
    expect(screen.getByText("Cards owned")).toBeInTheDocument();
  });

  it("relabels tiles and omits singles-only sections in sealed mode", () => {
    renderWidget(
      makeData({
        stats: {
          cardsTotal: 5,
          cardsRaw: null,
          cardsGraded: null,
          addedPerMonth: 1,
          groupsTotal: 2,
          groupsComplete: null,
          groupsInProgress: null,
          mostCollectedSets: [],
          rarity: [],
        },
      }),
      { catalogMode: "sealed" },
    );
    expect(screen.getByText("Products owned")).toBeInTheDocument();
    expect(screen.getByText("Categories tracked")).toBeInTheDocument();
    expect(screen.queryByText("Cards owned")).not.toBeInTheDocument();
    expect(screen.queryByText("Sets tracked")).not.toBeInTheDocument();
    // Raw/Graded and Complete/In-progress sub-stats are singles-only.
    expect(screen.queryByText("Raw")).not.toBeInTheDocument();
    expect(screen.queryByText("Graded")).not.toBeInTheDocument();
    expect(screen.queryByText("Complete")).not.toBeInTheDocument();
    expect(screen.queryByText("In progress")).not.toBeInTheDocument();
    // "Added / mo" applies to both modes.
    expect(screen.getByText("Added / mo")).toBeInTheDocument();
  });
});

describe("CollectionQuickViewWidget layout regressions", () => {
  it("has no Recently added section on either tab", async () => {
    const user = userEvent.setup();
    renderWidget();
    expect(screen.queryByText(/Recently added/i)).not.toBeInTheDocument();
    expect(document.querySelector(".cg-cw-recent-strip")).toBeNull();
    expect(document.querySelector(".cg-cw-chip")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Movers" }));
    expect(screen.queryByText(/Recently added/i)).not.toBeInTheDocument();
  });

  it("renders the summary and insights columns inside one main split", () => {
    renderWidget();
    const main = document.querySelector(".cg-cw-main");
    expect(main).not.toBeNull();
    expect(main!.querySelector(".cg-cw-summary")).not.toBeNull();
    expect(main!.querySelector(".cg-cw-insights")).not.toBeNull();
    // The pre-2026-07-24 three-column body is gone.
    expect(document.querySelector(".cg-cw-body")).toBeNull();
    expect(document.querySelector(".cg-cw-valuable-col")).toBeNull();
  });
});
