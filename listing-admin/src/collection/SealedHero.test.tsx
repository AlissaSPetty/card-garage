import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SealedHero, { formatMonths } from "./SealedHero";
import HeldLongest from "./HeldLongest";
import type { ValuePoint } from "./collectionMetrics";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * The rendered sealed chart and hold-time modules.
 *
 * Same bug class `PortfolioHero.test.tsx` exists to catch: a hand-rolled SVG
 * fails silently, because a `d` attribute containing `NaN` renders as an empty
 * box with no error and no console warning. A sealed collection is far more
 * likely than a portfolio to produce the degenerate series (all-zero, flat,
 * one point) that divides by a zero range.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30.436875 * DAY_MS;
const NOW = Date.parse("2026-07-27T12:00:00Z");

function point(over: Partial<ValuePoint> = {}): ValuePoint {
  return { date: "2026-07-01", totalCents: 50_000, rawCents: 50_000, gradedCents: 0, ...over };
}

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

const series = (n: number, valueCents = 50_000): ValuePoint[] =>
  Array.from({ length: n }, (_, i) =>
    point({
      date: `2026-05-${String((i % 28) + 1).padStart(2, "0")}`,
      totalCents: valueCents,
      rawCents: valueCents,
    }),
  );

function renderHero(over: Partial<React.ComponentProps<typeof SealedHero>> = {}) {
  return render(
    <MemoryRouter>
      <SealedHero
        currentValueCents={50_000}
        lines={[product()]}
        collectionTotalCents={200_000}
        history={series(20)}
        historyLoading={false}
        hasHistoryAccess
        range="ALL"
        onRangeChange={() => {}}
        nowMs={NOW}
        {...over}
      />
    </MemoryRouter>,
  );
}

function pathData(container: HTMLElement): string {
  return Array.from(container.querySelectorAll("path,polyline"))
    .map((el) => `${el.getAttribute("d") ?? ""} ${el.getAttribute("points") ?? ""}`)
    .join(" ");
}

describe("SealedHero chart geometry", () => {
  it("emits finite path data on a flat series", () => {
    const { container } = renderHero({ history: series(20) });
    const d = pathData(container);
    expect(d).not.toMatch(/NaN|Infinity/);
    expect(d.trim().length).toBeGreaterThan(0);
  });

  it("emits finite path data when every point is zero", () => {
    // The degenerate case: max 0 would divide every y by zero.
    const { container } = renderHero({
      currentValueCents: 0,
      history: series(20, 0),
    });
    expect(pathData(container)).not.toMatch(/NaN|Infinity/);
  });

  it("shows the not-enough-history note rather than a one-point chart", () => {
    const { container } = renderHero({ history: series(1) });
    expect(container.querySelector("svg.cg-cd-chart")).toBeNull();
    expect(screen.getByText(/starts building/i)).toBeTruthy();
  });
});

describe("SealedHero content", () => {
  it("draws one band and no raw/graded legend — snapshots carry no line split", () => {
    renderHero();
    expect(screen.queryByText("Graded")).toBeNull();
    expect(screen.queryByText("Raw")).toBeNull();
    expect(screen.queryByText(/Raw vs graded/i)).toBeNull();
  });

  it("does not repeat the product counts the donut already shows", () => {
    renderHero();
    expect(screen.queryByText(/owned/i)).toBeNull();
    expect(screen.queryByText(/product lines/i)).toBeNull();
  });

  it("states share of the whole collection, not of itself", () => {
    renderHero({ currentValueCents: 50_000, collectionTotalCents: 200_000 });
    expect(screen.getByText("25%")).toBeTruthy();
  });

  it("reports an em-dash rather than a zero when no holding has a cost basis", () => {
    renderHero();
    const gain = screen.getByText("Unrealized gain").parentElement!;
    expect(gain.textContent).toContain("—");
  });

  it("measures unrealized gain only over holdings that have a basis", () => {
    renderHero({
      lines: [
        product({ cardId: "a", costBasisTotalCents: 4_000, unrealizedPnlCents: 1_000 }),
        // No basis: its whole value must not be counted as profit.
        product({ cardId: "b", lineTotalCents: 90_000 }),
      ],
    });
    const gain = screen.getByText("Unrealized gain").parentElement!;
    expect(gain.textContent).toContain("+$10");
  });

  it("counts only logged purchase prices as cost basis, never a market value at add", () => {
    renderHero({
      lines: [
        product({ costBasisTotalCents: 4_000 }),
        // Unpriced: valued at add, but nothing was paid that we know of.
        product({ costBasisTotalCents: null, valueAtAddUnitCents: 9_000, valueAtAddQuantity: 1 }),
      ],
    });
    const basis = screen.getByText("Cost basis").parentElement!;
    expect(basis.textContent).toContain("$40");
    expect(basis.textContent).not.toContain("est.");
  });

  it("measures since-added against the value at add, not the cost basis", () => {
    renderHero({
      lines: [
        product({
          quantity: 1,
          unitValueCents: 12_000,
          costBasisTotalCents: 4_000,
          valueAtAddUnitCents: 10_000,
          valueAtAddQuantity: 1,
        }),
      ],
    });
    const since = screen.getByText("Since added").parentElement!;
    expect(since.textContent).toContain("20");
  });

  it("locks history for a free viewer instead of drawing an empty chart", () => {
    const { container } = renderHero({ hasHistoryAccess: false });
    expect(container.querySelector("svg.cg-cd-chart")).toBeNull();
    expect(screen.getByText(/Value history and gain\/loss tracking/i)).toBeTruthy();
  });

  it("states the change plainly, never attributing it to a product line", () => {
    renderHero();
    expect(screen.queryByText(/drove/i)).toBeNull();
  });
});

describe("formatMonths", () => {
  it("switches to years past twelve months", () => {
    expect(formatMonths(1)).toBe("1 month");
    expect(formatMonths(4)).toBe("4 months");
    expect(formatMonths(12)).toBe("1 yr");
    expect(formatMonths(15)).toBe("1 yr 3 mo");
    expect(formatMonths(24)).toBe("2 yrs");
  });
});

describe("HeldLongest", () => {
  const held = (months: number, over: Partial<PortfolioLine> = {}) =>
    product({ acquiredAt: new Date(NOW - months * MONTH_MS).toISOString(), ...over });

  it("ranks by hold time and calls out the median", () => {
    render(
      <MemoryRouter>
        <HeldLongest
          lines={[held(2, { cardId: "a" }), held(20, { cardId: "b", name: "Old Box" })]}
          nowMs={NOW}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Old Box")).toBeTruthy();
    expect(screen.getByText(/Median hold 11 months/)).toBeTruthy();
  });

  it("says hold time is unknown rather than showing undated rows as fresh", () => {
    render(
      <MemoryRouter>
        <HeldLongest lines={[product({ acquiredAt: null })]} nowMs={NOW} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/appears once a holding records/i)).toBeTruthy();
    expect(screen.queryByText(/0 months/)).toBeNull();
  });

  it("carries a read-only scope chip so the panel's scope is never ambiguous", () => {
    render(
      <MemoryRouter>
        <HeldLongest lines={[held(3)]} scopeChip="OWNED ONLY" nowMs={NOW} />
      </MemoryRouter>,
    );
    expect(screen.getByText("OWNED ONLY")).toBeTruthy();
  });
});
