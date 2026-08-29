import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SealedHoldingsList from "./SealedHoldingsList";
import { sealedCompsBasis } from "./sealedMetrics";
import type { PortfolioLine } from "../usePortfolioValuation";
import type { SealedGhostRow, SealedMetaLike } from "./sealedMetrics";

/**
 * The sealed inventory. Mutation hooks are mocked so these cases pin behaviour
 * rather than Supabase wiring.
 *
 * The rules under test are the handoff's non-negotiables: every count follows
 * the ownership toggle, a zero-comp product says so instead of showing a
 * confident number, an asking price is never dressed up as a sold price, and
 * stepping a NOT OWNED row up from 0 routes through the add path that creates
 * a lot row.
 */

const adjustMutate = vi.fn();
const quickAddMutate = vi.fn();

vi.mock("../useCollection", () => ({
  useCollectionAdjust: () => ({ mutate: adjustMutate }),
  collectionKey: (cardId: string, cardType: string) => `${cardId}::${cardType}`,
}));

vi.mock("./useQuickAddSearch", () => ({
  useQuickAdd: () => ({ mutate: quickAddMutate, isPending: false, error: null }),
}));

const NOW = Date.parse("2026-07-27T12:00:00Z");
const MONTH_MS = 30.436875 * 24 * 60 * 60 * 1000;

function product(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return {
    cardId: "prod-1",
    cardType: "Normal",
    quantity: 1,
    name: "Prismatic Evolutions Booster Bundle",
    imageUrl: null,
    cardNumber: null,
    cardSet: null,
    series: null,
    rarity: null,
    isSealed: true,
    tcgUnitCents: 5_000,
    // Sealed products get a by-finish price entry from the same tcgcsv rows as
    // singles, so a real TCGplayer market basis is the normal case.
    tcgBasis: "market" as const,
    soldUnitCents: 5_000,
    unitValueCents: 5_000,
    lineTotalCents: 5_000,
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
  } as PortfolioLine;
}

const meta = (entries: Record<string, SealedMetaLike>) =>
  new Map(Object.entries(entries)) as ReadonlyMap<string, SealedMetaLike>;

const ghost = (over: Partial<SealedGhostRow> = {}): SealedGhostRow => ({
  id: "ghost-1",
  name: "151 Ultra Premium Collection",
  category: "booster_box",
  priceCents: 22_000,
  retailPriceCents: null,
  ...over,
});

function renderList(over: Partial<React.ComponentProps<typeof SealedHoldingsList>> = {}) {
  const onOwnershipChange = vi.fn();
  const onPageChange = vi.fn();
  const utils = render(
    <MemoryRouter>
      <SealedHoldingsList
        userId="user-1"
        lines={[product()]}
        metaByCardId={meta({ "prod-1": { category: "booster_box", retailPriceCents: null } })}
        ghostRows={[]}
        ghostTotal={0}
        isLoading={false}
        ownership="owned"
        onOwnershipChange={onOwnershipChange}
        page={1}
        onPageChange={onPageChange}
        nowMs={NOW}
        {...over}
      />
    </MemoryRouter>,
  );
  return { ...utils, onOwnershipChange, onPageChange };
}

beforeEach(() => {
  adjustMutate.mockClear();
  quickAddMutate.mockClear();
});

describe("ownership toggle", () => {
  it("hides ghost rows under OWNED and counts only the collection", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 4412, ownership: "owned" });
    expect(screen.queryByText("151 Ultra Premium Collection")).toBeNull();
    expect(screen.getByText(/Showing 1 of 1 products/)).toBeTruthy();
  });

  it("appends ghost rows under ALL and counts the tracked catalog", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 4412, ownership: "all" });
    expect(screen.getByText("151 Ultra Premium Collection")).toBeTruthy();
    expect(screen.getByText(/Showing 2 of 4,412 tracked products/)).toBeTruthy();
  });

  it("re-counts every group meta when the mode flips", () => {
    const { rerender } = renderList({ ghostRows: [ghost()], ghostTotal: 4412, ownership: "owned" });
    expect(screen.getByText("1 product")).toBeTruthy();

    rerender(
      <MemoryRouter>
        <SealedHoldingsList
          userId="user-1"
          lines={[product()]}
          metaByCardId={meta({ "prod-1": { category: "booster_box", retailPriceCents: null } })}
          ghostRows={[ghost()]}
          ghostTotal={4412}
          isLoading={false}
          ownership="all"
          onOwnershipChange={() => {}}
          page={1}
          onPageChange={() => {}}
          nowMs={NOW}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("1 product · 1 not owned")).toBeTruthy();
  });

  it("offers LOAD MORE when the catalog has more to give", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 4412, ownership: "all" });
    expect(screen.getByRole("button", { name: /Load more/ })).toBeTruthy();
  });

  it("offers no LOAD MORE under OWNED — the collection is already whole", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 4412, ownership: "owned" });
    expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
  });
});

describe("ghost rows", () => {
  it("steps up from 0 through the add path, so a lot row always exists", async () => {
    const user = userEvent.setup();
    renderList({ ghostRows: [ghost()], ghostTotal: 100, ownership: "all" });

    await user.click(screen.getByRole("button", { name: "Add one 151 Ultra Premium Collection" }));

    expect(quickAddMutate).toHaveBeenCalledWith({ cardId: "ghost-1", cardType: "Normal" });
    // Never the bare quantity bump, which would create no lot.
    expect(adjustMutate).not.toHaveBeenCalled();
  });

  it("cannot be stepped below zero", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 100, ownership: "all" });
    const remove = screen.getByRole("button", {
      name: "Remove one 151 Ultra Premium Collection",
    });
    expect(remove).toHaveProperty("disabled", true);
  });

  it("em-dashes every owned-only figure rather than claiming a zero", () => {
    renderList({ ghostRows: [ghost()], ghostTotal: 100, ownership: "all" });
    const row = screen.getByText("151 Ultra Premium Collection").closest("li")!;
    expect(within(row).getByText("NOT OWNED")).toBeTruthy();
    expect(within(row).getByText("never owned")).toBeTruthy();
    expect(within(row).getByText("held —")).toBeTruthy();
  });
});

describe("owned rows", () => {
  it("says so when a product has no eBay solds, instead of implying one", () => {
    renderList({ lines: [product({ soldTrust: null })] });
    expect(screen.getByText("no eBay solds yet")).toBeTruthy();
  });

  it("calls a product with no TCG market price an asking price, not a market one", () => {
    renderList({ lines: [product({ soldTrust: null, tcgBasis: "low" })] });
    expect(screen.getByText("asking prices only")).toBeTruthy();
  });

  it("never presents an asking price as a sold price", () => {
    renderList({
      lines: [
        product({
          soldTrust: {
            source: "browse_estimate",
            confidence: null,
            sampleSize: 9,
            updatedAt: "2026-07-26",
            checkedAt: "2026-07-26",
          },
        }),
      ],
    });
    expect(screen.getByText("asking prices only")).toBeTruthy();
    expect(screen.queryByText(/9 sold comps/)).toBeNull();
  });

  it("tags a standout grower and shows months held", () => {
    renderList({
      lines: [
        product({
          valueAtAddUnitCents: 4_000,
          valueAtAddQuantity: 1,
          unitValueCents: 6_000,
          acquiredAt: new Date(NOW - 14 * MONTH_MS).toISOString(),
        }),
      ],
    });
    expect(screen.getByText("TOP GROWER")).toBeTruthy();
    expect(screen.getByText("held 1 yr 2 mo")).toBeTruthy();
  });

  it("steps an owned holding through the plain adjust path", async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(
      screen.getByRole("button", { name: "Add one Prismatic Evolutions Booster Bundle" }),
    );
    expect(adjustMutate).toHaveBeenCalledWith({
      cardId: "prod-1",
      cardType: "Normal",
      delta: 1,
    });
  });

  it("carries no thumbnail — sealed lists are text-first by design", () => {
    const { container } = renderList();
    expect(container.querySelector(".cg-cd-art")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("says the collection is empty rather than showing a bare list", () => {
    renderList({ lines: [], ghostRows: [], ghostTotal: 0 });
    expect(screen.getByText(/No sealed product in your collection yet/)).toBeTruthy();
  });
});

describe("sealedCompsBasis", () => {
  const trust = (over: Record<string, unknown> = {}) =>
    product({
      soldTrust: {
        source: "observed",
        confidence: 0.95,
        sampleSize: 8,
        updatedAt: "2026-07-26",
        checkedAt: "2026-07-26",
        ...over,
      },
    } as Partial<PortfolioLine>);

  it("distinguishes confirmed solds from an aggregate", () => {
    expect(sealedCompsBasis(trust()).label).toBe("8 real solds");
    expect(sealedCompsBasis(trust({ source: "pokemonpricetracker" })).label).toBe("8 sold comps");
  });

  it("calls a two-sale market thin rather than quoting a count", () => {
    const basis = sealedCompsBasis(trust({ source: "pokemonpricetracker", sampleSize: 2 }));
    expect(basis.label).toBe("thin market");
    expect(basis.hasComps).toBe(true);
  });

  it("treats a zero sample as no comps at all", () => {
    const basis = sealedCompsBasis(trust({ sampleSize: 0 }));
    expect(basis.label).toBe("no eBay solds yet");
    expect(basis.hasComps).toBe(false);
    // Honest wording: no eBay comp, but the TCGplayer market price behind the
    // number is a real sales average — so it is NOT flagged as asking.
    expect(basis.isAsking).toBe(false);
    expect(basis.title).toMatch(/TCGplayer market price/);
  });

  it("does flag a comp-less product whose TCG price is only a listing price", () => {
    // tcgBasis rides on the LINE, not on the sold-comp trust — an asking TCG
    // fallback with no eBay comp leaves nothing sale-derived behind the number.
    const basis = sealedCompsBasis(product({ soldTrust: null, tcgBasis: "low" }));
    expect(basis.label).toBe("asking prices only");
    expect(basis.isAsking).toBe(true);
  });

  it("flags an asking-price basis as unbacked, never as a comp", () => {
    const basis = sealedCompsBasis(trust({ source: "browse_estimate", confidence: null }));
    expect(basis.isAsking).toBe(true);
    expect(basis.hasComps).toBe(false);
    expect(basis.title).toMatch(/ASKING/);
  });
});
