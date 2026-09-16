import { describe, expect, it } from "vitest";
import {
  buildDailySeries,
  windowSeriesByDays,
  type ChartPoint,
  type PriceHistoryRow,
} from "./PriceHistoryChart";

// Shape mirrors real card_price_history rows (the unified contract view):
// change-only, canonical finish vocabulary, multiple finishes per ingest,
// multi-day gaps where prices were stable.
const rows: PriceHistoryRow[] = [
  { card_type: "Holo", series: "tcgplayer", price_cents: 34, observed_at: "2026-04-29T18:24:08.625Z", source: null },
  { card_type: "Reverse Holo", series: "tcgplayer", price_cents: 18, observed_at: "2026-04-29T18:24:08.625Z", source: null },
  { card_type: "Normal", series: "tcgplayer", price_cents: 15, observed_at: "2026-04-29T18:24:08.625Z", source: null },
  { card_type: "Holo", series: "tcgplayer", price_cents: 31, observed_at: "2026-05-09T20:49:29.897Z", source: null },
  { card_type: "Normal", series: "tcgplayer", price_cents: 17, observed_at: "2026-05-09T20:49:29.897Z", source: null },
  { card_type: "Reverse Holo", series: "tcgplayer", price_cents: 21, observed_at: "2026-05-09T20:49:29.897Z", source: null },
];

function dayKeyLocal(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

describe("buildDailySeries", () => {
  it("builds per-finish lines and converts cents to dollars", () => {
    const { points, finishes, soldFinishes } = buildDailySeries(rows);
    expect(finishes).toEqual(["Normal", "Holo", "Reverse Holo"]);
    expect(soldFinishes).toEqual([]);
    const first = points[0];
    expect(first.day).toBe(dayKeyLocal("2026-04-29T18:24:08.625Z"));
    expect(first.Normal).toBe(0.15);
    expect(first.Holo).toBe(0.34);
    expect(first["Reverse Holo"]).toBe(0.18);
  });

  it("forward-fills unchanged days and applies new values on the change day", () => {
    const { points } = buildDailySeries(rows);
    const changeDay = dayKeyLocal("2026-05-09T20:49:29.897Z");
    const byDay = new Map(points.map((p) => [p.day, p]));
    // day before the change still carries the 4/29 values
    const changeIdx = points.findIndex((p) => p.day === changeDay);
    expect(changeIdx).toBeGreaterThan(0);
    const dayBefore = points[changeIdx - 1];
    expect(dayBefore.Holo).toBe(0.34);
    expect(dayBefore.Normal).toBe(0.15);
    // the change day picks up the new values
    const onChange = byDay.get(changeDay)!;
    expect(onChange.Holo).toBe(0.31);
    expect(onChange.Normal).toBe(0.17);
    expect(onChange["Reverse Holo"]).toBe(0.21);
    // and they persist through to today (last point)
    const last = points[points.length - 1];
    expect(last.Holo).toBe(0.31);
  });

  it("produces one contiguous point per day from first snapshot to today", () => {
    const { points } = buildDailySeries(rows);
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1].day;
      const [py, pm, pd] = prev.split("-").map(Number);
      const expected = new Date(py, pm - 1, pd);
      expected.setDate(expected.getDate() + 1);
      expect(points[i].day).toBe(dayKeyLocal(expected.toISOString()));
    }
    expect(points[points.length - 1].day).toBe(dayKeyLocal(new Date().toISOString()));
  });

  it("keeps the last value when a finish has multiple rows the same day", () => {
    // Build timestamps from local time so both rows land on the same local
    // day regardless of the machine's timezone (UTC literals straddle
    // midnight in some offsets).
    const sameDay: PriceHistoryRow[] = [
      { card_type: "Normal", series: "tcgplayer", price_cents: 100, observed_at: new Date(2026, 5, 9, 9, 0).toISOString(), source: null },
      { card_type: "Normal", series: "tcgplayer", price_cents: 120, observed_at: new Date(2026, 5, 9, 13, 0).toISOString(), source: null },
    ];
    const { points } = buildDailySeries(sameDay);
    expect(points[0].Normal).toBe(1.2);
  });

  it("renders ebay_sold rows as separate dashed-series keys per finish", () => {
    // Sold prices are kept within 20% of that day's TCG price (0.15 on
    // 5/1, 0.17 from 5/9 on) so neither lands in the sold-vs-TCG guard.
    const mixed: PriceHistoryRow[] = [
      ...rows,
      { card_type: "Normal", series: "ebay_sold", price_cents: 17, observed_at: "2026-05-01T12:00:00.000Z", source: "observed" },
      { card_type: "Normal", series: "ebay_sold", price_cents: 19, observed_at: "2026-05-10T12:00:00.000Z", source: "observed" },
    ];
    const { points, finishes, soldFinishes } = buildDailySeries(mixed);
    expect(finishes).toEqual(["Normal", "Holo", "Reverse Holo"]);
    expect(soldFinishes).toEqual(["Normal"]);
    const soldStart = points.find((p) => p.day === dayKeyLocal("2026-05-01T12:00:00.000Z"))!;
    expect(soldStart["Normal (sold)"]).toBe(0.17);
    // sold line forward-fills alongside the tcgplayer line
    const last = points[points.length - 1];
    expect(last["Normal (sold)"]).toBe(0.19);
    expect(last.Normal).toBe(0.17);
  });

  it("skips grade-less graded_sold rows, null prices, and unknown finishes", () => {
    const junk: PriceHistoryRow[] = [
      { card_type: "Normal", series: "tcgplayer", price_cents: null, observed_at: "2026-06-09T01:00:00Z", source: null },
      { card_type: "1st Edition Holofoil", series: "tcgplayer", price_cents: 500, observed_at: "2026-06-09T01:00:00Z", source: null },
      // graded_sold with no grade label carries no line identity — skipped
      { card_type: "Normal", series: "graded_sold", price_cents: 900, observed_at: "2026-06-09T01:00:00Z", source: null },
    ];
    const { points, finishes, soldFinishes, grades } = buildDailySeries(junk);
    expect(points).toEqual([]);
    expect(finishes).toEqual([]);
    expect(soldFinishes).toEqual([]);
    expect(grades).toEqual([]);
  });

  it("keys graded rows by grade label, not finish", () => {
    const graded: PriceHistoryRow[] = [
      ...rows,
      // card_type on graded rows is the primary-finish placeholder ('Holo'
      // here) — the line must key off grade regardless.
      { card_type: "Holo", series: "graded_sold", price_cents: 62150, observed_at: "2026-05-02T00:00:00.000Z", source: "pokemonpricetracker_history", grade: "PSA 10", sample_size: 2 },
      { card_type: "Holo", series: "graded_sold", price_cents: 65000, observed_at: "2026-05-08T00:00:00.000Z", source: "pokemonpricetracker_history", grade: "PSA 10", sample_size: 1 },
    ];
    const { points, grades, finishes } = buildDailySeries(graded);
    expect(grades).toEqual(["PSA 10"]);
    expect(finishes).toEqual(["Normal", "Holo", "Reverse Holo"]); // unchanged
    const start = points.find((p) => p.day === dayKeyLocal("2026-05-02T00:00:00.000Z"))!;
    expect(start["PSA 10"]).toBe(621.5);
    // graded lines forward-fill like every other series
    const last = points[points.length - 1];
    expect(last["PSA 10"]).toBe(650);
    // no finish-keyed contamination from the graded rows
    expect(start["Holo (sold)"]).toBeUndefined();
  });

  it("ranks grades by summed sample_size descending (top-N default selection)", () => {
    const graded: PriceHistoryRow[] = [
      { card_type: "Normal", series: "graded_sold", price_cents: 100, observed_at: "2026-05-02T00:00:00.000Z", source: null, grade: "PSA 9", sample_size: 10 },
      { card_type: "Normal", series: "graded_sold", price_cents: 200, observed_at: "2026-05-02T00:00:00.000Z", source: null, grade: "PSA 10", sample_size: 3 },
      { card_type: "Normal", series: "graded_sold", price_cents: 200, observed_at: "2026-05-03T00:00:00.000Z", source: null, grade: "PSA 10", sample_size: 4 },
      { card_type: "Normal", series: "graded_sold", price_cents: 50, observed_at: "2026-05-02T00:00:00.000Z", source: null, grade: "CGC 8.5", sample_size: 1 },
    ];
    const { grades } = buildDailySeries(graded);
    expect(grades).toEqual(["PSA 9", "PSA 10", "CGC 8.5"]);
  });

  it("defaults missing sample_size to 1 when ranking grades", () => {
    const graded: PriceHistoryRow[] = [
      { card_type: "Normal", series: "graded_sold", price_cents: 100, observed_at: "2026-05-02T00:00:00.000Z", source: null, grade: "BGS 9" },
      { card_type: "Normal", series: "graded_sold", price_cents: 100, observed_at: "2026-05-02T00:00:00.000Z", source: null, grade: "PSA 8", sample_size: 2 },
    ];
    const { grades } = buildDailySeries(graded);
    expect(grades).toEqual(["PSA 8", "BGS 9"]);
  });

  it("sets the __source companion field only on real (non-forward-filled) sold days", () => {
    // PPT anchors the first day (so the PPT-start-date trim doesn't hide it),
    // an observed sale corroborates a later day — prices stay within 20% of
    // that day's TCG price so the sold-vs-TCG guard doesn't hide either.
    const mixed: PriceHistoryRow[] = [
      ...rows,
      { card_type: "Normal", series: "ebay_sold", price_cents: 17, observed_at: "2026-05-01T12:00:00.000Z", source: "pokemonpricetracker_history" },
      { card_type: "Normal", series: "ebay_sold", price_cents: 19, observed_at: "2026-05-10T12:00:00.000Z", source: "observed" },
    ];
    const { points } = buildDailySeries(mixed);
    const soldStart = points.find((p) => p.day === dayKeyLocal("2026-05-01T12:00:00.000Z"))!;
    expect(soldStart["Normal (sold)__source"]).toBe("pokemonpricetracker_history");
    // the very next day is forward-filled — no real row landed, so no companion field
    const [y, m, d] = soldStart.day.split("-").map(Number);
    const nextDay = new Date(y, m - 1, d + 1);
    const nextDayKey = dayKeyLocal(nextDay.toISOString());
    const forwardFilled = points.find((p) => p.day === nextDayKey)!;
    expect(forwardFilled["Normal (sold)"]).toBe(0.17);
    expect(forwardFilled["Normal (sold)__source"]).toBeUndefined();
    // the second real row's day gets its own source
    const secondReal = points.find((p) => p.day === dayKeyLocal("2026-05-10T12:00:00.000Z"))!;
    expect(secondReal["Normal (sold)__source"]).toBe("observed");
  });

  it("hides sold points more than 20% above that day's TCG price", () => {
    // TCG Normal is 0.15 through 5/8, then 0.17 from 5/9. A sold value more
    // than 20% above the day's TCG price is a likely-bad comp and should be
    // hidden (not forward-filled either — lastValue advances but the guard
    // re-evaluates per day).
    const mixed: PriceHistoryRow[] = [
      ...rows,
      // 0.19 is within 20% of 0.15 (max 0.18)? No — 0.19 > 0.18, so this is
      // flagged and hidden.
      { card_type: "Normal", series: "ebay_sold", price_cents: 19, observed_at: "2026-05-01T12:00:00.000Z", source: "observed" },
      // 0.20 is within 20% of 0.17 (max 0.204) — stays visible.
      { card_type: "Normal", series: "ebay_sold", price_cents: 20, observed_at: "2026-05-10T12:00:00.000Z", source: "observed" },
    ];
    const { points, soldFinishes } = buildDailySeries(mixed);
    expect(soldFinishes).toEqual(["Normal"]);
    const flaggedDay = points.find((p) => p.day === dayKeyLocal("2026-05-01T12:00:00.000Z"))!;
    expect(flaggedDay["Normal (sold)"]).toBeUndefined();
    const okDay = points.find((p) => p.day === dayKeyLocal("2026-05-10T12:00:00.000Z"))!;
    expect(okDay["Normal (sold)"]).toBe(0.2);
  });

  it("doesn't start the sold line before PokemonPriceTracker's first sold value for that finish", () => {
    const mixed: PriceHistoryRow[] = [
      ...rows,
      // Early observed-only sale, well before PPT ever covers this card.
      { card_type: "Normal", series: "ebay_sold", price_cents: 16, observed_at: "2026-04-30T12:00:00.000Z", source: "observed" },
      // PPT's first sold value for this finish.
      { card_type: "Normal", series: "ebay_sold", price_cents: 17, observed_at: "2026-05-09T12:00:00.000Z", source: "pokemonpricetracker" },
    ];
    const { points } = buildDailySeries(mixed);
    const beforePpt = points.find((p) => p.day === dayKeyLocal("2026-05-01T12:00:00.000Z"))!;
    expect(beforePpt["Normal (sold)"]).toBeUndefined();
    const onPpt = points.find((p) => p.day === dayKeyLocal("2026-05-09T12:00:00.000Z"))!;
    expect(onPpt["Normal (sold)"]).toBe(0.17);
    const last = points[points.length - 1];
    expect(last["Normal (sold)"]).toBe(0.17);
  });

  it("never trims the sold line when the finish has no PokemonPriceTracker value at all", () => {
    const mixed: PriceHistoryRow[] = [
      ...rows,
      { card_type: "Normal", series: "ebay_sold", price_cents: 16, observed_at: "2026-04-30T12:00:00.000Z", source: "observed" },
    ];
    const { points } = buildDailySeries(mixed);
    const soldStart = points.find((p) => p.day === dayKeyLocal("2026-04-30T12:00:00.000Z"))!;
    expect(soldStart["Normal (sold)"]).toBe(0.16);
  });
});

describe("windowSeriesByDays", () => {
  // 10 contiguous days, 2026-01-01 … 2026-01-10, value = index.
  const points: ChartPoint[] = Array.from({ length: 10 }, (_, i) => ({
    day: `2026-01-${String(i + 1).padStart(2, "0")}`,
    Normal: i,
  }));

  it("keeps the full series for the 'all' range (Regression Guard)", () => {
    expect(windowSeriesByDays(points, "all")).toHaveLength(10);
    expect(windowSeriesByDays(points, "all")).toBe(points);
  });

  it("returns the last N days for a fixed window", () => {
    // 7-day window ends on 01-10, so cutoff is 01-04 inclusive → 7 points.
    const win = windowSeriesByDays(points, 7);
    expect(win).toHaveLength(7);
    expect(win[0].day).toBe("2026-01-04");
    expect(win[win.length - 1].day).toBe("2026-01-10");
  });

  it("returns everything when the series is shorter than the window", () => {
    expect(windowSeriesByDays(points, 30)).toHaveLength(10);
    expect(windowSeriesByDays(points, 180)).toHaveLength(10);
  });

  it("handles an empty series", () => {
    expect(windowSeriesByDays([], 30)).toEqual([]);
  });
});
