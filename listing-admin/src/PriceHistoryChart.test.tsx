import { describe, expect, it } from "vitest";
import { buildDailySeries, type SnapshotRow } from "./PriceHistoryChart";

// Shape mirrors real tcgplayer_price_snapshots rows: change-only, multiple
// finishes per ingest, multi-day gaps where prices were stable.
const rows: SnapshotRow[] = [
  { sub_type_name: "Holofoil", market_price_cents: 34, ingested_at: "2026-04-29T18:24:08.625Z" },
  { sub_type_name: "Reverse Holofoil", market_price_cents: 18, ingested_at: "2026-04-29T18:24:08.625Z" },
  { sub_type_name: "Normal", market_price_cents: 15, ingested_at: "2026-04-29T18:24:08.625Z" },
  { sub_type_name: "Holofoil", market_price_cents: 31, ingested_at: "2026-05-09T20:49:29.897Z" },
  { sub_type_name: "Normal", market_price_cents: 17, ingested_at: "2026-05-09T20:49:29.897Z" },
  { sub_type_name: "Reverse Holofoil", market_price_cents: 21, ingested_at: "2026-05-09T20:49:29.897Z" },
];

function dayKeyLocal(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

describe("buildDailySeries", () => {
  it("maps tcgcsv subtypes to display finishes and converts cents to dollars", () => {
    const { points, finishes } = buildDailySeries(rows);
    expect(finishes).toEqual(["Normal", "Holo", "Reverse Holo"]);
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
      const next = points[i].day;
      const [py, pm, pd] = prev.split("-").map(Number);
      const expected = new Date(py, pm - 1, pd);
      expected.setDate(expected.getDate() + 1);
      expect(next).toBe(dayKeyLocal(expected.toISOString()));
    }
    expect(points[points.length - 1].day).toBe(dayKeyLocal(new Date().toISOString()));
  });

  it("keeps the last value when a finish has multiple rows the same day", () => {
    // Build timestamps from local time so both rows land on the same local
    // day regardless of the machine's timezone (UTC literals straddle
    // midnight in some offsets).
    const sameDay: SnapshotRow[] = [
      { sub_type_name: "Normal", market_price_cents: 100, ingested_at: new Date(2026, 5, 9, 9, 0).toISOString() },
      { sub_type_name: "Normal", market_price_cents: 120, ingested_at: new Date(2026, 5, 9, 13, 0).toISOString() },
    ];
    const { points } = buildDailySeries(sameDay);
    expect(points[0].Normal).toBe(1.2);
  });

  it("skips null prices and unknown subtypes, returns empty for no usable rows", () => {
    const junk: SnapshotRow[] = [
      { sub_type_name: "Normal", market_price_cents: null, ingested_at: "2026-06-09T01:00:00Z" },
      { sub_type_name: "1st Edition Holofoil", market_price_cents: 500, ingested_at: "2026-06-09T01:00:00Z" },
    ];
    const { points, finishes } = buildDailySeries(junk);
    expect(points).toEqual([]);
    expect(finishes).toEqual([]);
  });
});
