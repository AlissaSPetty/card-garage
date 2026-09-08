import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";
import type {
  CollectionQuickViewData,
  QuickViewCardRef,
  QuickViewMover,
} from "./useCollectionQuickView";

// The widget is purely presentational — the hook is mocked so these tests pin
// layout, not query behavior. Since 2026-07-25 there are two layouts: the
// restored three-column desktop body and the design-3a tabbed mobile card,
// picked by `useIsNarrowViewport` (640px). jsdom has no matchMedia, so each
// suite stubs it via `setViewport()`.
const mockUseCollectionQuickView = vi.fn();
vi.mock("./useCollectionQuickView", () => ({
  useCollectionQuickView: (...args: unknown[]) => mockUseCollectionQuickView(...args),
}));

function setViewport(kind: "mobile" | "desktop") {
  const narrow = kind === "mobile";
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: narrow && query.includes("max-width"),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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
    recentlyAdded: [cardRef({ id: "card-3", listKey: "card-3::::", name: "Venusaur", priceCents: null })],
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

/** Renders the mobile (design-3a) build unless `viewport: "desktop"`. */
function renderWidget(
  data: CollectionQuickViewData = makeData(),
  props: {
    loggedOut?: boolean;
    catalogMode?: "singles" | "sealed";
    viewport?: "mobile" | "desktop";
  } = {},
) {
  mockUseCollectionQuickView.mockReturnValue(data);
  const { loggedOut = false, catalogMode = "singles", viewport = "mobile" } = props;
  setViewport(viewport);
  return render(
    <MemoryRouter>
      <CollectionQuickViewWidget userId={loggedOut ? undefined : "user-1"} catalogMode={catalogMode} />
    </MemoryRouter>,
  );
}

/** The toggle-bar label repeats the active panel's heading, so panel-content
 *  assertions scope to the panel rather than the whole widget. */
function insightsPanel(): HTMLElement {
  const panel = document.querySelector(".cg-cw-movers-panel, .cg-cw-stats-panel, .cg-cw-valuable-panel");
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
    expect(screen.getByRole("tab", { name: "Top" })).toHaveAttribute("aria-selected", "false");
    // Toggle-bar heading tracks the active tab.
    expect(screen.getByText("Collection stats")).toBeInTheDocument();
    // Stats panel content is present, the other panels' content is not.
    expect(screen.getByText("Cards owned")).toBeInTheDocument();
    expect(screen.getByText("Sets tracked")).toBeInTheDocument();
    expect(screen.queryByText("Biggest movers")).not.toBeInTheDocument();
    expect(screen.queryByText("Biggest drops")).not.toBeInTheDocument();
    expect(screen.queryByText("Charizard")).not.toBeInTheDocument();
  });

  // The 2026-07-25 height pass moved "Most valuable" off the always-visible
  // summary and into a third tab, so only one list is ever on screen.
  it("shows the most-valuable rows only on the Top tab", async () => {
    const user = userEvent.setup();
    renderWidget();
    expect(document.querySelector(".cg-cw-summary .cg-cw-row")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Top" }));
    expect(screen.getByText("Most valuable")).toBeInTheDocument();
    expect(insightsPanel()).toHaveClass("cg-cw-valuable-panel");
    expect(screen.getByRole("link", { name: /Charizard/ })).toHaveAttribute("href", "/card/card-1");
    // Stats content is unmounted while the Top tab is open.
    expect(screen.queryByText("Cards owned")).not.toBeInTheDocument();
  });

  // The Top tab takes all 6 rows the hook returns (desktop shows 3) so its
  // height sits closer to the Movers/Stats tabs.
  it("renders every most-valuable row the hook returns", async () => {
    const user = userEvent.setup();
    const six = Array.from({ length: 6 }, (_, i) =>
      cardRef({ id: `card-${i}`, listKey: `card-${i}`, name: `Card ${i}` }),
    );
    renderWidget(makeData({ mostValuable: six }));

    await user.click(screen.getByRole("tab", { name: "Top" }));
    expect(document.querySelectorAll(".cg-cw-valuable-panel .cg-cw-row")).toHaveLength(6);
    expect(screen.getByText("Card 5")).toBeInTheDocument();
  });

  it("notes an empty most-valuable list", async () => {
    const user = userEvent.setup();
    renderWidget(makeData({ mostValuable: [] }));

    await user.click(screen.getByRole("tab", { name: "Top" }));
    expect(screen.getByText("Nothing valued yet.")).toBeInTheDocument();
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
  it("renders portfolio value and the 30d change", () => {
    renderWidget();
    expect(screen.getByText("Portfolio value")).toBeInTheDocument();
    expect(screen.getByText("$1,235")).toBeInTheDocument();
    expect(screen.getByText("▲ +8%")).toBeInTheDocument();
  });

  // The value silently follows the catalog scope (issue #9), so the label names
  // that scope inline — "· Singles" in singles mode, "· Sealed" in sealed mode.
  it("labels the portfolio value with its catalog scope", () => {
    renderWidget(makeData(), { catalogMode: "singles" });
    expect(screen.getByText("· Singles")).toBeInTheDocument();
  });

  it("labels the value 'Sealed' in sealed mode", () => {
    renderWidget(makeData(), { catalogMode: "sealed" });
    expect(screen.getByText("· Sealed")).toBeInTheDocument();
  });

  it("sets the sparkline beside the figure, with no month labels", () => {
    renderWidget();
    const split = document.querySelector(".cg-cw-value-split");
    expect(split).not.toBeNull();
    // Figure + 30d badge share one row; the graph is that row's sibling.
    const row = split!.querySelector(".cg-cw-value-row")!;
    expect(row).toHaveTextContent("$1,235");
    expect(row).toHaveTextContent("▲ +8%");
    expect(row).toHaveTextContent("30d");
    expect(row.querySelector(".cg-cw-sparkline")).toBeNull();
    expect(split!.querySelector(".cg-cw-value-graph .cg-cw-sparkline")).toHaveAttribute("height", "40");
    expect(document.querySelector(".cg-cw-sparkline-labels")).toBeNull();
    expect(document.querySelector(".cg-cw-value-fig")).toHaveClass("cg-cw-value-fig--compact");
  });

  // A flat history makes max - min === 0; the geometry leans on a `|| 1` guard
  // to avoid dividing by zero and emitting NaN coordinates (an invisible line).
  it("draws a flat history without NaN coordinates", () => {
    renderWidget(makeData({ sparkline: [500, 500, 500, 500] }));
    const line = document.querySelector(".cg-cw-sparkline polyline")!;
    const area = document.querySelector(".cg-cw-sparkline path")!;
    expect(line.getAttribute("points")).not.toMatch(/NaN/);
    expect(area.getAttribute("d")).not.toMatch(/NaN/);
    // Flat data sits on one horizontal line at the top of the padded box.
    const ys = line.getAttribute("points")!.split(" ").map((p) => p.split(",")[1]);
    expect(new Set(ys).size).toBe(1);
  });

  it("draws the two-point minimum without NaN coordinates", () => {
    renderWidget(makeData({ sparkline: [100, 900] }));
    const line = document.querySelector(".cg-cw-sparkline polyline")!;
    expect(line.getAttribute("points")).not.toMatch(/NaN/);
    // First and last x pin the full 280-wide viewBox.
    expect(line.getAttribute("points")).toMatch(/^0\.0,\S+ 280\.0,\S+$/);
  });

  it("drops the graph cell entirely when there is no sparkline", () => {
    renderWidget(makeData({ sparkline: [], sparklineLabels: [] }));
    expect(document.querySelector(".cg-cw-value-split")).not.toBeNull();
    expect(document.querySelector(".cg-cw-value-graph")).toBeNull();
    expect(screen.getByText("$1,235")).toBeInTheDocument();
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
  // Height pass (2026-07-25): the phone build caps these lists — 2 sets and 3
  // rarities — since the full lists ran the card past the viewport.
  it("caps the most-collected sets at the top 2", () => {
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
    expect(screen.getByText("Base Set")).toBeInTheDocument();
    expect(screen.getByText("49%")).toBeInTheDocument();
    expect(screen.getByText("Jungle")).toBeInTheDocument();
    expect(screen.getByText("47%")).toBeInTheDocument();
    expect(screen.queryByText("Fossil")).not.toBeInTheDocument();
    expect(screen.queryByText("Team Rocket")).not.toBeInTheDocument();
  });

  it("caps the rarity rows at the top 3 without rescaling their bars", () => {
    renderWidget(
      makeData({
        stats: {
          ...makeData().stats,
          rarity: [
            { label: "Holo Rare", count: 20 },
            { label: "Rare", count: 10 },
            { label: "Uncommon", count: 5 },
            { label: "Common", count: 1 },
          ],
        },
      }),
    );
    expect(screen.getByText("Holo Rare")).toBeInTheDocument();
    expect(screen.getByText("Rare")).toBeInTheDocument();
    expect(screen.getByText("Uncommon")).toBeInTheDocument();
    expect(screen.queryByText("Common")).not.toBeInTheDocument();
    // Bars stay scaled to the full spread's max (20), not the shown slice's.
    const fills = Array.from(document.querySelectorAll(".cg-cw-rarity-row .cg-cw-bar-fill"));
    expect(fills.map((f) => (f as HTMLElement).style.width)).toEqual(["100%", "50%", "25%"]);
  });

  it("stacks the sets/rarity boxes rather than pairing them", () => {
    renderWidget();
    expect(document.querySelector(".cg-cw-stats-boxes")).not.toBeNull();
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

describe("CollectionQuickViewWidget mobile layout regressions", () => {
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
    // The three-column desktop body never renders at phone widths.
    expect(document.querySelector(".cg-cw-body")).toBeNull();
    expect(document.querySelector(".cg-cw-valuable-col")).toBeNull();
  });
});

// ── Desktop build (restored 2026-07-25) ────────────────────────────────────
// Above 640px the widget renders the pre-2026-07-24 three-column body: stats
// (left) · value + movers mini-list (middle) · most valuable + recently added
// (right). No tabs — every section is visible at once.
describe("CollectionQuickViewWidget desktop layout", () => {
  const renderDesktop = (data: CollectionQuickViewData = makeData(), catalogMode?: "singles" | "sealed") =>
    renderWidget(data, { viewport: "desktop", catalogMode });

  it("renders the three-column body instead of the tabbed card", () => {
    renderDesktop();
    const body = document.querySelector(".cg-cw-body");
    expect(body).not.toBeNull();
    expect(body!.querySelector(".cg-cw-movers-block")).not.toBeNull();
    expect(body!.querySelector(".cg-cw-value-col")).not.toBeNull();
    expect(body!.querySelector(".cg-cw-valuable-col")).not.toBeNull();
    // The mobile tabbed shell is absent.
    expect(document.querySelector(".cg-cw-main")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Stats" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Movers" })).not.toBeInTheDocument();
  });

  it("shows stats, value and movers simultaneously", () => {
    renderDesktop();
    expect(screen.getByText("Collection stats")).toBeInTheDocument();
    expect(screen.getByText("Cards owned")).toBeInTheDocument();
    expect(screen.getByText("Sets tracked")).toBeInTheDocument();
    expect(screen.getByText("Portfolio value")).toBeInTheDocument();
    expect(screen.getByText("· Singles")).toBeInTheDocument();
    expect(screen.getByText("$1,235")).toBeInTheDocument();
    expect(screen.getByText("Biggest movers & drops")).toBeInTheDocument();
    expect(screen.getByText("Most valuable")).toBeInTheDocument();
  });

  it("keeps the stacked value block with its full-height sparkline and labels", () => {
    renderDesktop();
    // The mobile side-by-side split and compact figure are phone-only.
    expect(document.querySelector(".cg-cw-value-split")).toBeNull();
    expect(document.querySelector(".cg-cw-value-fig")).not.toHaveClass("cg-cw-value-fig--compact");
    expect(document.querySelector(".cg-cw-sparkline")).toHaveAttribute("height", "44");
    expect(document.querySelector(".cg-cw-sparkline-labels")).not.toBeNull();
  });

  it("renders the single most-collected-set tile with its owned/total line", () => {
    renderDesktop();
    expect(screen.getByText("Most collected set")).toBeInTheDocument();
    expect(screen.getByText("Base Set")).toBeInTheDocument();
    expect(screen.getByText("49%")).toBeInTheDocument();
    expect(screen.getByText("50 of 102 cards")).toBeInTheDocument();
  });

  it("takes the top-ranked set when the hook returns several", () => {
    renderDesktop(
      makeData({
        stats: {
          ...makeData().stats,
          mostCollectedSets: [
            { name: "Jungle", owned: 30, total: 64, pct: 47 },
            { name: "Fossil", owned: 20, total: 62, pct: 32 },
          ],
        },
      }),
    );
    expect(screen.getByText("Jungle")).toBeInTheDocument();
    expect(screen.queryByText("Fossil")).not.toBeInTheDocument();
  });

  it("omits the most-collected-set tile when no set has a known total", () => {
    renderDesktop(makeData({ stats: { ...makeData().stats, mostCollectedSets: [] } }));
    expect(screen.queryByText("Most collected set")).not.toBeInTheDocument();
  });

  it("holds the most-valuable column at 3 rows", () => {
    const six = Array.from({ length: 6 }, (_, i) =>
      cardRef({ id: `card-${i}`, listKey: `card-${i}`, name: `Card ${i}` }),
    );
    renderDesktop(makeData({ mostValuable: six }));
    expect(document.querySelectorAll(".cg-cw-valuable-col .cg-cw-row")).toHaveLength(3);
    expect(screen.getByText("Card 2")).toBeInTheDocument();
    expect(screen.queryByText("Card 3")).not.toBeInTheDocument();
  });

  it("renders the Recently added chips", () => {
    renderDesktop();
    expect(screen.getByText("Recently added")).toBeInTheDocument();
    const chip = document.querySelector(".cg-cw-chip");
    expect(chip).not.toBeNull();
    expect(chip).toHaveAttribute("href", "/card/card-3");
    expect(within(chip as HTMLElement).getByText("Venusaur")).toBeInTheDocument();
  });

  it("falls back to an empty note with no recent additions", () => {
    renderDesktop(makeData({ recentlyAdded: [] }));
    expect(screen.getByText("No cards added yet.")).toBeInTheDocument();
    expect(document.querySelector(".cg-cw-chip")).toBeNull();
  });

  it("merges movers and drops into one mini-list ordered by absolute delta", () => {
    renderDesktop(
      makeData({
        biggestMovers: [mover({ id: "up", listKey: "up", name: "Pikachu", deltaCents: 500, deltaPct: 5 })],
        biggestDrops: [mover({ id: "down", listKey: "down", name: "Blastoise", deltaCents: -9_000, deltaPct: -20 })],
      }),
    );
    const rows = Array.from(document.querySelectorAll(".cg-cw-movers-mini .cg-cw-row"));
    expect(rows.map((r) => r.textContent)).toHaveLength(2);
    // Largest absolute move first, and each row signed by its own direction.
    expect(rows[0]!.textContent).toContain("Blastoise");
    expect(rows[0]!.textContent).toContain("▼ −$90");
    expect(rows[1]!.textContent).toContain("Pikachu");
    expect(rows[1]!.textContent).toContain("▲ +$5");
  });

  it("relabels tiles and omits singles-only sections in sealed mode", () => {
    renderDesktop(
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
      "sealed",
    );
    expect(screen.getByText("Products owned")).toBeInTheDocument();
    expect(screen.getByText("Categories tracked")).toBeInTheDocument();
    expect(screen.queryByText("Most collected set")).not.toBeInTheDocument();
    expect(screen.queryByText("By rarity")).not.toBeInTheDocument();
  });

  it("asks the hook for the desktop-only recently-added data", () => {
    renderDesktop();
    expect(mockUseCollectionQuickView).toHaveBeenCalledWith("user-1", "singles", {
      includeRecentlyAdded: true,
      // Null = the personal collection: the widget takes its scope from the
      // dashboard's active collection and defaults to personal.
      collectionId: null,
    });
  });
});

describe("CollectionQuickViewWidget mobile data scope", () => {
  it("skips the recently-added queries on phones", () => {
    renderWidget();
    expect(mockUseCollectionQuickView).toHaveBeenCalledWith("user-1", "singles", {
      includeRecentlyAdded: false,
      collectionId: null,
    });
  });
});
