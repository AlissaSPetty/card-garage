import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PortfolioHero from "./PortfolioHero";
import WhereValueSits from "./WhereValueSits";
import type { ValuePoint } from "./collectionMetrics";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * The rendered chart and donut geometry.
 *
 * `collectionMetrics.test.ts` covers the pure maths, but nothing asserted what
 * actually lands in the DOM — and a hand-rolled SVG fails in ways the pure
 * tests can't see: a `d` attribute containing `NaN` renders as an empty box
 * with no error, and a conic gradient that stops short of 100% leaves a wedge
 * of bare background that reads as a missing category.
 */

function point(over: Partial<ValuePoint> = {}): ValuePoint {
  return { date: "2026-07-01", totalCents: 100_000, rawCents: 80_000, gradedCents: 20_000, ...over };
}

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
    valueAtAddUnitCents: null,
    valueAtAddQuantity: 0,
    gradingCompany: null,
    grade: null,
    ...over,
  } as PortfolioLine;
}

const series = (n: number): ValuePoint[] =>
  Array.from({ length: n }, (_, i) =>
    point({
      date: `2026-05-${String((i % 28) + 1).padStart(2, "0")}`,
      totalCents: 100_000 + i * 1_000,
      rawCents: 80_000 + i * 800,
      gradedCents: 20_000 + i * 200,
    }),
  );

function renderHero(history: ValuePoint[], over: Partial<Parameters<typeof PortfolioHero>[0]> = {}) {
  // MemoryRouter: the free-tier lock renders an upgrade <Link>.
  return render(
    <MemoryRouter>
      <PortfolioHero
        currentValueCents={150_000}
        lines={[line()]}
        history={history}
        historyLoading={false}
        hasHistoryAccess
        range="ALL"
        onRangeChange={() => {}}
        {...over}
      />
    </MemoryRouter>,
  );
}

const pathData = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("path")).map((p) => p.getAttribute("d") ?? "");

describe("PortfolioHero chart geometry", () => {
  it("draws finite path data for both the total and raw series", () => {
    const { container } = renderHero(series(30));
    const paths = pathData(container).filter((d) => d.length > 0);

    expect(paths.length).toBeGreaterThanOrEqual(2);
    for (const d of paths) {
      // The failure mode this exists for: `NaN`/`Infinity` in a `d` renders a
      // blank chart with no console error and no test failure anywhere else.
      expect(d).not.toMatch(/NaN|Infinity|undefined/);
      const numbers = d.match(/-?\d+(\.\d+)?/g) ?? [];
      expect(numbers.length).toBeGreaterThan(0);
      for (const n of numbers) expect(Number.isFinite(Number(n))).toBe(true);
    }
  });

  it("survives a flat series, where the naive max/min scale divides by zero", () => {
    const flat = Array.from({ length: 5 }, (_, i) =>
      point({ date: `2026-05-0${i + 1}`, totalCents: 50_000, rawCents: 50_000, gradedCents: 0 }),
    );
    const { container } = renderHero(flat);
    for (const d of pathData(container)) expect(d).not.toMatch(/NaN|Infinity/);
  });

  it("survives an all-zero series without producing NaN", () => {
    const zeros = Array.from({ length: 4 }, (_, i) =>
      point({ date: `2026-05-0${i + 1}`, totalCents: 0, rawCents: 0, gradedCents: 0 }),
    );
    const { container } = renderHero(zeros, { currentValueCents: 0 });
    for (const d of pathData(container)) expect(d).not.toMatch(/NaN|Infinity/);
  });

  it("degrades to a not-enough-history state rather than a broken axis", () => {
    const { container } = renderHero([point()]);
    // One point can't make a line; whatever renders, it must not be a
    // malformed path.
    for (const d of pathData(container)) expect(d).not.toMatch(/NaN|Infinity/);
    expect(container.textContent).toBeTruthy();
  });

  it("renders no chart at all for a free account (history is paid)", () => {
    const { container } = renderHero([], { hasHistoryAccess: false });
    expect(pathData(container).filter(Boolean)).toHaveLength(0);
  });
});

describe("WhereValueSits donut", () => {
  function renderDonut(lines: PortfolioLine[], totalValueCents: number) {
    return render(
      <WhereValueSits
        lines={lines}
        totalValueCents={totalValueCents}
        grouping="series"
        onGroupingChange={() => {}}
      />,
    );
  }

  it("closes the ring at exactly 100% so no bare wedge shows through", () => {
    const lines = [
      line({ cardId: "a", series: "Base", lineTotalCents: 33_333 }),
      line({ cardId: "b", series: "Neo", lineTotalCents: 33_333 }),
      line({ cardId: "c", series: "EX", lineTotalCents: 33_334 }),
    ];
    const { container } = renderDonut(lines, 100_000);

    const donut = container.querySelector(".cg-cd-donut") as HTMLElement;
    const gradient = donut.style.background;
    expect(gradient).toContain("conic-gradient");
    // Thirds don't divide evenly — the last stop is pinned rather than summed.
    const stops = gradient.match(/(\d+\.\d+)%/g)!.map((s) => parseFloat(s));
    expect(stops[0]).toBe(0);
    expect(stops.at(-1)).toBe(100);
  });

  it("starts at 0% and never goes backwards", () => {
    const lines = Array.from({ length: 8 }, (_, i) =>
      line({ cardId: `c${i}`, series: `S${i}`, lineTotalCents: (i + 1) * 1_000 }),
    );
    const { container } = renderDonut(lines, 36_000);

    const gradient = (container.querySelector(".cg-cd-donut") as HTMLElement).style.background;
    const stops = gradient.match(/(\d+\.\d+)%/g)!.map((s) => parseFloat(s));
    for (let i = 1; i < stops.length; i += 1) {
      expect(stops[i]!).toBeGreaterThanOrEqual(stops[i - 1]!);
    }
    expect(stops.at(-1)).toBe(100);
  });

  it("labels the ring for screen readers rather than relying on colour", () => {
    const { container } = renderDonut([line({ series: "Base", lineTotalCents: 100_000 })], 100_000);
    const donut = container.querySelector(".cg-cd-donut")!;
    expect(donut.getAttribute("role")).toBe("img");
    expect(donut.getAttribute("aria-label")).toBeTruthy();
  });

  it("shows an empty note instead of an empty ring with nothing to plot", () => {
    renderDonut([], 0);
    expect(screen.getByText(/nothing to break down/i)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Price-discovery PR 2 (A.5): launch markers, range footnote, launch-week caption
// ---------------------------------------------------------------------------

import { markerSpan } from "./ValueChart";

/** Contiguous daily series `from`..`from + n − 1`. */
function dailySeries(from: string, n: number): ValuePoint[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) =>
    point({ date: new Date(start + i * 86_400_000).toISOString().slice(0, 10) }),
  );
}

describe("PortfolioHero — price-discovery launch marking", () => {
  const me06 = (over: Partial<PortfolioLine> = {}) =>
    line({ cardSet: "ME06: Delta Reign", setReleaseDate: "2026-11-06", lineTotalCents: 150_000, ...over });

  it("shades a held new set's launch week and discovery window on the value chart", () => {
    const { container } = renderHero(dailySeries("2026-10-20", 30), { lines: [me06()] });
    const rects = container.querySelectorAll("rect.cg-cd-chart-launch");
    expect(rects).toHaveLength(2);
    expect(container.querySelector("rect.cg-cd-chart-launch--launch title")?.textContent).toBe(
      "ME06: Delta Reign launch week — prices were in price discovery.",
    );
    expect(screen.getByText("Launch week")).toBeInTheDocument();
  });

  it("draws no markers for a set under 5% of the total", () => {
    const { container } = renderHero(dailySeries("2026-10-20", 30), {
      lines: [me06({ lineTotalCents: 1_000 })],
    });
    expect(container.querySelectorAll("rect.cg-cd-chart-launch")).toHaveLength(0);
  });

  it("footnotes a range that starts during a held set's launch week", () => {
    renderHero(dailySeries("2026-11-08", 10), { lines: [me06()] });
    expect(screen.getByText("Range starts during ME06: Delta Reign's launch week.")).toBeInTheDocument();
  });

  it("captions launch-week holdings left out of Net today", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-10T12:00:00Z"));
    try {
      renderHero(dailySeries("2026-10-20", 20), { lines: [me06({ deltaCents: null })] });
      expect(screen.getByText("1 holding in launch week isn't counted in today's change.")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("markerSpan", () => {
  const pts = dailySeries("2026-11-01", 11); // 11 points over width 100 → step 10
  it("spans the plotted points inside the band, padded half a step", () => {
    expect(markerSpan(pts, { x1: "2026-11-03", x2: "2026-11-05" }, 100)).toEqual({ x: 15, w: 30 });
  });
  it("is null when no plotted point falls inside (gap or out of range)", () => {
    expect(markerSpan(pts, { x1: "2026-12-01", x2: "2026-12-05" }, 100)).toBeNull();
    const gappy = [pts[0]!, pts[10]!];
    expect(markerSpan(gappy, { x1: "2026-11-03", x2: "2026-11-05" }, 100)).toBeNull();
  });
});
