import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HoldingsList from "./HoldingsList";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * The holdings list is the page's most stateful component: search, grouping,
 * sorting, the bulk filter, LOAD MORE paging and the quantity steppers all
 * interact. The collection mutation hooks are mocked so these tests pin that
 * behaviour rather than Supabase wiring.
 */

const rawAdjust = vi.fn();
const gradedAdjust = vi.fn();

vi.mock("../useCollection", () => ({
  useCollectionAdjust: () => ({ mutate: rawAdjust }),
  collectionKey: (cardId: string, cardType: string) => `${cardId}::${cardType}`,
}));

vi.mock("../useGradedCollection", () => ({
  useGradedCollectionAdjust: () => ({ mutate: gradedAdjust }),
}));

/**
 * Quick-add is mocked so these cases stay about the list. The panel's own
 * rendering and wiring are exercised in the "quick-add" block below by driving
 * this mock; the hook's search/filter logic is covered separately in
 * useQuickAddSearch.test.ts.
 */
const quickAddMutate = vi.fn();
const quickAddState = vi.hoisted(() => ({
  candidates: [] as unknown[],
  isSearching: false,
  enabled: false,
}));

vi.mock("./useQuickAddSearch", () => ({
  // Mirrors the real hook's OWNED ONLY branch: with it on, nothing is searched.
  useQuickAddSearch: (_query: string, _owned: ReadonlySet<string>, ownedOnly = false) =>
    ownedOnly ? { candidates: [], isSearching: false, enabled: false } : quickAddState,
  useQuickAdd: () => ({ mutate: quickAddMutate, isPending: false, error: null }),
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

function renderList(lines: PortfolioLine[], props: Partial<Parameters<typeof HoldingsList>[0]> = {}) {
  return render(
    <MemoryRouter>
      <HoldingsList
        userId="user-1"
        lines={lines}
        isLoading={false}
        sparklineByCard={new Map()}
        onImportClick={() => {}}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("HoldingsList", () => {
  it("groups holdings by set and prints each group's total", () => {
    renderList([
      line({ cardId: "a", name: "Umbreon ex", cardSet: "Prismatic Evolutions", lineTotalCents: 40_000 }),
      line({ cardId: "b", name: "Pikachu ex", cardSet: "Surging Sparks", lineTotalCents: 7_400 }),
    ]);

    const groups = screen.getAllByRole("button", { expanded: true });
    expect(within(groups[0]!).getByText("Prismatic Evolutions")).toBeInTheDocument();
    expect(within(groups[0]!).getByText("$400")).toBeInTheDocument();
    expect(within(groups[1]!).getByText("Surging Sparks")).toBeInTheDocument();
  });

  it("calls a comp-less holding's TCGplayer price a real market price, not a gap", () => {
    // The per-row counterpart of the "Market" confidence band: a TCGplayer
    // market price is TCGplayer's own sales average, so the glyph must not read
    // as the thinnest state and the tooltip must not apologise for it.
    renderList([line({ cardId: "a", soldTrust: null, tcgBasis: "market" })]);
    expect(
      screen.getByTitle(/valued from the TCGplayer market price, TCGplayer's own average/),
    ).toBeInTheDocument();
    expect(screen.getByText("market")).toBeInTheDocument();
  });

  it("says so when the only price behind a holding is an asking price", () => {
    renderList([line({ cardId: "a", soldTrust: null, tcgBasis: "low" })]);
    expect(screen.getByTitle(/rests on an asking price, not a sale/)).toBeInTheDocument();
  });

  it("prints since-added from the value at add, not from what was paid", () => {
    renderList([
      line({
        quantity: 1,
        unitValueCents: 12_000,
        // A cost basis that would imply +200% if it were still driving this cell.
        costBasisUnitCents: 4_000,
        costBasisTotalCents: 4_000,
        valueAtAddUnitCents: 10_000,
        valueAtAddQuantity: 1,
      }),
    ]);
    expect(screen.getByText("+20%")).toBeInTheDocument();
    expect(screen.getByText("since added")).toBeInTheDocument();
  });

  it("says how many copies a partial since-added figure covers", () => {
    renderList([
      line({ quantity: 4, unitValueCents: 12_000, valueAtAddUnitCents: 10_000, valueAtAddQuantity: 1 }),
    ]);
    expect(screen.getByText("since added (1 of 4)")).toBeInTheDocument();
  });

  it("filters across name and set as the user searches", async () => {
    const user = userEvent.setup();
    renderList([
      line({ cardId: "a", name: "Umbreon ex", cardSet: "Prismatic Evolutions" }),
      line({ cardId: "b", name: "Pikachu ex", cardSet: "Surging Sparks" }),
    ]);

    await user.type(screen.getByLabelText("Search your collection"), "surging");

    expect(screen.queryByText("Umbreon ex")).not.toBeInTheDocument();
    expect(screen.getByText("Pikachu ex")).toBeInTheDocument();
  });

  it("collapses a group without removing it from the count", async () => {
    const user = userEvent.setup();
    renderList([line({ cardId: "a", name: "Umbreon ex", cardSet: "Prismatic Evolutions" })]);

    await user.click(screen.getByRole("button", { expanded: true }));

    expect(screen.queryByText("Umbreon ex")).not.toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 1 holding/)).toBeInTheDocument();
  });

  it("offers the bulk filter only when there is bulk to hide, and hides it on demand", async () => {
    const user = userEvent.setup();
    const { rerender } = renderList([line({ cardId: "a", unitValueCents: 12_000 })]);
    expect(screen.queryByRole("button", { name: "Hide bulk" })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <HoldingsList
          userId="user-1"
          lines={[
            line({ cardId: "a", name: "Charizard", unitValueCents: 12_000 }),
            line({ cardId: "b", name: "Pawmot", unitValueCents: 50, lineTotalCents: 50 }),
          ]}
          isLoading={false}
          sparklineByCard={new Map()}
          onImportClick={() => {}}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "Hide bulk" }));
    expect(screen.queryByText("Pawmot")).not.toBeInTheDocument();
    expect(screen.getByText("Charizard")).toBeInTheDocument();
  });

  /**
   * Raw/graded filter (Phase 6, additive): the chips appear only once a graded
   * slab is held, default to All, and filter the rendered rows by isGraded
   * without touching the write hooks.
   */
  describe("raw/graded filter", () => {
    it("hides the filter entirely for a raw-only collection", () => {
      renderList([line({ cardId: "a", name: "Charizard" })]);
      expect(screen.queryByRole("group", { name: "Filter by raw or graded" })).not.toBeInTheDocument();
    });

    it("filters to raw or graded once a graded holding exists, and All restores both", async () => {
      const user = userEvent.setup();
      renderList([
        line({ cardId: "a", name: "Umbreon ex", cardType: "Holo" }),
        line({
          cardId: "a",
          name: "Umbreon ex",
          cardType: "PSA 10",
          gradingCompany: "PSA",
          grade: "10",
        }),
      ]);

      const group = screen.getByRole("group", { name: "Filter by raw or graded" });
      // Default All shows both.
      expect(screen.getByText("Holo")).toBeInTheDocument();
      expect(screen.getByText("PSA 10")).toBeInTheDocument();

      await user.click(within(group).getByRole("button", { name: "Graded" }));
      expect(screen.queryByText("Holo")).not.toBeInTheDocument();
      expect(screen.getByText("PSA 10")).toBeInTheDocument();

      await user.click(within(group).getByRole("button", { name: "Raw" }));
      expect(screen.getByText("Holo")).toBeInTheDocument();
      expect(screen.queryByText("PSA 10")).not.toBeInTheDocument();

      await user.click(within(group).getByRole("button", { name: "All" }));
      expect(screen.getByText("Holo")).toBeInTheDocument();
      expect(screen.getByText("PSA 10")).toBeInTheDocument();
    });
  });

  it("pages with LOAD MORE rather than rendering a thousand rows at once", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 30 }, (_, i) =>
      line({ cardId: `c${i}`, name: `Card ${i}`, lineTotalCents: (30 - i) * 100 }),
    );
    renderList(many);

    expect(screen.getByText(/Showing 25 of 30 holdings/)).toBeInTheDocument();
    expect(screen.queryByText("Card 29")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Load more ↓" }));

    expect(screen.getByText("Card 29")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more ↓" })).not.toBeInTheDocument();
  });

  it("increments through the raw collection hook", async () => {
    const user = userEvent.setup();
    rawAdjust.mockClear();
    renderList([line({ cardId: "a", cardType: "Holo", name: "Umbreon ex", quantity: 2 })]);

    await user.click(screen.getByRole("button", { name: "Add one Umbreon ex Holo" }));

    expect(rawAdjust).toHaveBeenCalledWith({ cardId: "a", cardType: "Holo", delta: 1 });
  });

  it("routes a graded holding's stepper to the graded hook", async () => {
    const user = userEvent.setup();
    gradedAdjust.mockClear();
    renderList([
      line({
        cardId: "a",
        cardType: "PSA 10",
        name: "Sylveon ex",
        quantity: 2,
        gradingCompany: "PSA",
        grade: "10",
      }),
    ]);

    await user.click(screen.getByRole("button", { name: "Add one Sylveon ex PSA 10" }));

    expect(gradedAdjust).toHaveBeenCalledWith({
      cardId: "a",
      company: "PSA",
      grade: "10",
      delta: 1,
    });
  });

  it("confirms before removing the last copy, and does not write until confirmed", async () => {
    const user = userEvent.setup();
    rawAdjust.mockClear();
    renderList([line({ cardId: "a", cardType: "Holo", name: "Umbreon ex", quantity: 1 })]);

    await user.click(screen.getByRole("button", { name: "Remove one Umbreon ex Holo" }));

    expect(rawAdjust).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Remove your last copy");

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(rawAdjust).toHaveBeenCalledWith({ cardId: "a", cardType: "Holo", delta: -1 });
  });

  it("decrements without confirmation when other copies remain", async () => {
    const user = userEvent.setup();
    rawAdjust.mockClear();
    renderList([line({ cardId: "a", cardType: "Holo", name: "Umbreon ex", quantity: 3 })]);

    await user.click(screen.getByRole("button", { name: "Remove one Umbreon ex Holo" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(rawAdjust).toHaveBeenCalledWith({ cardId: "a", cardType: "Holo", delta: -1 });
  });

  it("distinguishes an empty collection from an over-filtered one", async () => {
    const user = userEvent.setup();
    const { rerender } = renderList([]);
    expect(screen.getByText("Nothing in your collection yet.")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <HoldingsList
          userId="user-1"
          lines={[line({ cardId: "a", name: "Umbreon ex" })]}
          isLoading={false}
          sparklineByCard={new Map()}
          onImportClick={() => {}}
        />
      </MemoryRouter>,
    );
    await user.type(screen.getByLabelText("Search your collection"), "zzzz");
    expect(screen.getByText("No holdings match those filters.")).toBeInTheDocument();
  });

  /**
   * The design's "search doubles as quick-add": typing a card the collector
   * does not own offers to add it. Before this, a search that matched nothing
   * owned just emptied the list and the only way in was another route.
   */
  describe("quick-add", () => {
    const candidate = {
      id: "new-card",
      name: "Umbreon ex",
      cardNumber: "161/131",
      cardSet: "Prismatic Evolutions",
      series: "Scarlet & Violet",
      imageUrl: null,
      priceCents: 40_000,
      finishes: ["Normal", "Holo"],
      isSealed: false,
    };

    beforeEach(() => {
      quickAddState.candidates = [];
      quickAddState.isSearching = false;
      quickAddState.enabled = false;
      quickAddMutate.mockClear();
    });

    it("stays hidden while the collector is only filtering their own holdings", () => {
      renderList([line({ cardId: "a", name: "Charizard" })]);
      expect(screen.queryByText("Not in your collection")).not.toBeInTheDocument();
    });

    it("offers an unowned match, with a button per finish", () => {
      quickAddState.enabled = true;
      quickAddState.candidates = [candidate];
      renderList([line({ cardId: "a", name: "Charizard" })]);

      expect(screen.getByText("Not in your collection")).toBeInTheDocument();
      // A finish is never guessed — the whole valuation blend is per-finish.
      expect(screen.getByRole("button", { name: "Add Normal" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add Holo" })).toBeInTheDocument();
    });

    it("OWNED ONLY keeps the search inside the collection", async () => {
      const user = userEvent.setup();
      quickAddState.enabled = true;
      quickAddState.candidates = [candidate];
      renderList([line({ cardId: "a", name: "Charizard" })]);
      expect(screen.getByText("Not in your collection")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "OWNED ONLY" }));
      expect(screen.queryByText("Not in your collection")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "OWNED ONLY" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("adds the finish that was clicked", async () => {
      const user = userEvent.setup();
      quickAddState.enabled = true;
      quickAddState.candidates = [candidate];
      renderList([]);

      await user.click(screen.getByRole("button", { name: "Add Holo" }));
      expect(quickAddMutate).toHaveBeenCalledTimes(1);
      expect(quickAddMutate.mock.calls[0][0]).toEqual({ cardId: "new-card", cardType: "Holo" });
    });

    it("labels a sealed product without a finish", () => {
      quickAddState.enabled = true;
      quickAddState.candidates = [
        { ...candidate, id: "box", name: "Booster Box", isSealed: true, finishes: ["Normal"] },
      ];
      renderList([]);
      expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add Normal" })).not.toBeInTheDocument();
    });
  });
});
