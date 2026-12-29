import { describe, expect, it } from "vitest";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  addedLabel,
  addedPins,
  axisTicks,
  boxesPaid,
  chartSeries,
  countSentence,
  countWords,
  drivingSeries,
  easyToSell,
  holdingChange,
  keptWords,
  percentWords,
  priceCaveat,
  rangeChange,
  recentlyAdded,
  sureKey,
  sureRows,
  valueBands,
} from "./collectionView";
import { sortLines } from "./CollectionSections";
import { applyFilters } from "./EverythingPage";
import { parseMixedCsvRows } from "../csvImport/parseCollectionCsv";
import { applyImportErrors, needsHelp, pickedCard, problemWords, ready, toImportRow } from "./importRows";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-29T15:00:00Z");
const day = (n: number) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
const at = (n: number) => Date.parse(day(n));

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

const lot = (over = {}) => ({ quantity: 1, acquiredAt: day(100), createdAt: null, priceCents: null, ...over });

describe("words", () => {
  it("counts cards and boxes", () => {
    expect(countWords({ cards: 1, boxes: 0 })).toBe("1 card");
    expect(countWords({ cards: 1212, boxes: 1 })).toBe("1,212 cards, 1 box or pack");
    expect(countWords({ cards: 0, boxes: 8 })).toBe("8 boxes and packs");
    expect(countSentence({ cards: 3, boxes: 1 })).toBe("3 cards and 1 box");
    expect(percentWords(0.4)).toBe("Under 1%");
    expect(keptWords(52)).toBe("52 days");
    expect(keptWords(100)).toBe("3 months");
    expect(keptWords(800)).toBe("2 years");
  });

  it("keeps calendar days where they are", () => {
    expect(addedLabel("2026-12-29", NOW)).toBe("Today");
    expect(addedLabel("2026-12-28", NOW)).toBe("Yesterday");
    expect(addedLabel("2026-12-17", NOW)).toBe("Dec 17");
    expect(addedLabel("2025-12-17", NOW)).toBe("Dec 17, 2025");
  });
});

describe("chart", () => {
  const point = (n: number, cents: number) => ({ date: day(n), totalCents: cents, rawCents: cents, gradedCents: 0 });

  it("ends on today's live total, not on a snapshot from today", () => {
    const s = chartSeries([point(30, 100), point(0, 150)], "30D", 200, NOW);
    expect(s).toEqual([{ at: at(30), cents: 100 }, { at: at(0), cents: 200 }]);
    expect(rangeChange(s, "30D", NOW)).toEqual({ cents: 100, percent: 100, after: "in 30 days" });
  });

  it("names the first day when there is less history than the range", () => {
    const s = chartSeries([point(40, 100)], "1Y", 150, NOW);
    expect(rangeChange(s, "1Y", NOW)?.after).toBe("since Nov 19");
  });

  it("has no change without an earlier day, and no percent from zero", () => {
    expect(rangeChange(chartSeries([], "30D", 150, NOW), "30D", NOW)).toBeNull();
    expect(rangeChange(chartSeries([point(30, 0)], "30D", 150, NOW), "30D", NOW)?.percent).toBeNull();
  });

  it("covers every value with round steps, flat lines and zero included", () => {
    for (const values of [[780_100, 843_000], [500, 500], [0, 0], [1, 99_999_999]]) {
      const t = axisTicks(values);
      expect(t[0]).toBeLessThanOrEqual(Math.min(...values));
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(Math.max(...values));
      expect(t.length).toBeGreaterThan(1);
      expect(t.length).toBeLessThan(7);
    }
  });

  it("spaces out at most four pictures, inside the range only", () => {
    const lines = [2, 3, 9, 15, 21, 27, 200].map((n, i) =>
      line({ cardId: `c${i}`, imageUrl: "x", lineTotalCents: 1000 - i, lots: [lot({ acquiredAt: day(n) })] }),
    );
    const pins = addedPins(lines, at(30), at(0));
    expect(pins.map((p) => p.line.cardId)).toEqual(["c4", "c3", "c2", "c0"]);
  });
});

describe("holdingChange", () => {
  const pts = (...p: [number, number][]) => p.map(([n, cents]) => ({ at: at(n), cents }));

  it("measures each copy from the range start or the day it was added", () => {
    const c = holdingChange(
      line({ quantity: 2, lots: [lot({ acquiredAt: day(300) }), lot({ acquiredAt: day(10) })] }),
      pts([40, 90], [30, 100], [10, 150], [0, 160]),
      at(30),
    )!;
    expect(c.cents).toBe(60 + 10);
    expect(c.percent).toBeCloseTo((70 / 250) * 100);
    expect(c.since).toBeNull();
  });

  it("says when it was added if every copy is newer than the range", () => {
    const c = holdingChange(line({ lots: [lot({ acquiredAt: day(10) })] }), pts([30, 100], [10, 150], [0, 160]), at(30))!;
    expect(c.cents).toBe(10);
    expect(c.since).toEqual({ at: at(10), added: true });
  });

  it("treats copies with no date as held all along", () => {
    expect(holdingChange(line({ quantity: 3, lots: [] }), pts([30, 100], [0, 110]), at(30))!.cents).toBe(30);
  });

  it("ignores launch-week prices", () => {
    const c = holdingChange(
      line({ setReleaseDate: day(25) }),
      pts([28, 900], [25, 800], [18, 500], [16, 300], [0, 330]),
      at(30),
    )!;
    expect(c.cents).toBe(30);
    expect(c.since?.added).toBe(false);
    expect(holdingChange(line({ setReleaseDate: day(3) }), pts([3, 900], [0, 500]), at(30))).toBeNull();
  });

  it("is unknown, not zero, with nothing to compare", () => {
    expect(holdingChange(line(), [], at(30))).toBeNull();
    expect(holdingChange(line(), pts([1, 100]), at(30))).toBeNull();
  });

  it("follows the price that drives the value", () => {
    expect(drivingSeries(line())).toBe("ebay_sold");
    expect(drivingSeries(line({ soldUnitCents: 9_000 }))).toBe("tcgplayer");
    expect(drivingSeries(line({ gradingCompany: "PSA", grade: "10", valueBasis: "graded" }))).toBe("graded_sold");
    expect(drivingSeries(line({ gradingCompany: "PSA", grade: "10", valueBasis: "raw_estimate" }))).toBeNull();
    expect(drivingSeries(line({ soldUnitCents: null, tcgUnitCents: null }))).toBeNull();
  });
});

describe("what the value is made of", () => {
  it("splits by the price of one copy and adds up to the total", () => {
    const bands = valueBands([
      line({ unitValueCents: 200_000, lineTotalCents: 200_000 }),
      line({ unitValueCents: 5_000, lineTotalCents: 150_000, quantity: 30 }),
      line({ isSealed: true, unitValueCents: 120_000, lineTotalCents: 120_000 }),
    ]);
    expect(bands.map((b) => [b.key, b.cents])).toEqual([["top", 200_000], ["low", 150_000], ["box", 120_000]]);
    expect(bands.reduce((s, b) => s + b.percent, 0)).toBeCloseTo(100);
  });

  it("shows a band's change only when every holding in it has one", () => {
    const a = line({ cardId: "a", unitValueCents: 5_000 });
    const b = line({ cardId: "b", unitValueCents: 6_000 });
    const change = { cents: 10, percent: 1, since: null, values: [] };
    expect(valueBands([a, b], () => change)[0]!.changeCents).toBe(20);
    expect(valueBands([a, b], (l) => (l.cardId === "a" ? change : null))[0]!.changeCents).toBeNull();
  });

  it("never files an asking price under real sales", () => {
    const base = { soldUnitCents: null, soldTrust: null };
    expect(sureKey(line({ ...base }), NOW)).toBe("tcg");
    expect(sureKey(line({ ...base, tcgBasis: "low" }), NOW)).toBe("asking");
    expect(sureKey(line({ ...base, setReleaseDate: day(20) }), NOW)).toBe("settling");
    expect(sureKey(line({ gradingCompany: "PSA", grade: "9", valueBasis: "raw_estimate" }), NOW)).toBe("estimate");
    expect(priceCaveat(line({ ...base, tcgBasis: "low" }), NOW)).toBe("Asking price");
    expect(priceCaveat(line({ ...base, setReleaseDate: day(20) }), NOW)).toBe("Still settling");
    const rows = sureRows([line({ ...base }), line({ ...base, tcgBasis: "low" })], NOW);
    expect(rows.reduce((s, r) => s + r.cents, 0)).toBe(24_000);
  });
});

describe("shelves", () => {
  it("puts the newest copy first and leaves undated ones out", () => {
    const rows = recentlyAdded([
      line({ cardId: "old", lots: [lot({ acquiredAt: day(50) })] }),
      line({ cardId: "none", lots: [] }),
      line({ cardId: "new", lots: [lot({ acquiredAt: day(90) }), lot({ acquiredAt: day(2) })] }),
    ]);
    expect(rows.map((r) => r.line.cardId)).toEqual(["new", "old"]);
  });

  it("counts only ungraded copies, once per card", () => {
    const sales = new Map([["a", 9], ["b", 4], ["g", 20]]);
    const rows = easyToSell(
      [
        line({ cardId: "a" }),
        line({ cardId: "a", cardType: "Normal" }),
        line({ cardId: "b" }),
        line({ cardId: "g", gradingCompany: "PSA", grade: "10" }),
      ],
      sales,
      5,
    );
    expect(rows.map((r) => r.line.cardId)).toEqual(["a"]);
  });

  it("compares boxes only where a price was saved", () => {
    const box = line({
      isSealed: true,
      quantity: 3,
      unitValueCents: 20_000,
      lots: [lot({ quantity: 2, priceCents: 10_000, acquiredAt: day(20) }), lot({})],
    });
    expect(boxesPaid([box, line()], NOW)).toMatchObject({ paidCents: 20_000, worthCents: 40_000, counted: 2, owned: 3, keptDays: 20 });
    expect(boxesPaid([line({ isSealed: true, lots: [lot({})] })], NOW)).toBeNull();
  });
});

describe("everything", () => {
  const a = line({ cardId: "a", name: "Zapdos", unitValueCents: 50, lineTotalCents: 50 });
  const b = line({ cardId: "b", name: "Abra", unitValueCents: null, lineTotalCents: 0 });
  const c = line({ cardId: "c", name: "Mew", isSealed: true });
  const g = line({ cardId: "g", name: "Mew", gradingCompany: "PSA", grade: "10", cardType: "PSA 10" });
  const ids = (l: PortfolioLine[]) => l.map((x) => x.cardId);
  const all = { show: "all", type: "all", group: "set", sort: "value", dir: "desc", hideCheap: false } as const;

  it("filters, and never hides a card for having no price", () => {
    expect(ids(applyFilters([a, b, c, g], { ...all, hideCheap: true }))).toEqual(["b", "c", "g"]);
    expect(ids(applyFilters([a, b, c, g], { ...all, show: "graded" }))).toEqual(["g"]);
    expect(ids(applyFilters([a, b, c, g], { ...all, type: "boxes" }))).toEqual(["c"]);
    expect(ids(applyFilters([a, b, c, g], all, "zap"))).toEqual(["a"]);
  });

  it("keeps unknown prices last in both directions", () => {
    expect(ids(sortLines([b, a, c], "value", "desc"))).toEqual(["c", "a", "b"]);
    expect(ids(sortLines([b, a, c], "value", "asc"))).toEqual(["a", "c", "b"]);
    expect(ids(sortLines([a, b, c], "name", "asc"))).toEqual(["b", "c", "a"]);
  });
});

describe("spreadsheets", () => {
  it("asks about unclear rows and never saves a row twice", () => {
    const cand = (id: string) => ({ id, name: "X", card_set: null, card_number: null, rarity: null });
    const [first, second] = parseMixedCsvRows("name,quantity\nTin,1\nBox,2").map(toImportRow);
    const unclear = { ...first!, match: { status: "ambiguous" as const, candidates: [cand("1"), cand("2")] } };
    expect(needsHelp(unclear)).toBe(true);
    expect(ready(unclear)).toBe(false);
    const picked = { ...unclear, manualCardId: "2" };
    expect(pickedCard(picked)?.id).toBe("2");
    const other = { ...second!, match: { status: "matched" as const, card: cand("3") } };

    const batch = [picked, other];
    const after = applyImportErrors([picked, other], batch, [{ index: 1, message: "nope" }]);
    expect(after.map(ready)).toEqual([false, true]);
    expect(problemWords(after[1]!)).toBe("It didn’t save. Try again");
    // The second try sends only the failed row, so its position is now 0.
    const again = applyImportErrors(after, after.filter(ready), []);
    expect(again.map((r) => r.imported)).toEqual([true, true]);
  });
});
