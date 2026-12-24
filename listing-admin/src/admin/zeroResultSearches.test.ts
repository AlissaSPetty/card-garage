import { describe, expect, it } from "vitest";
import { visibleZeroResults, type ZeroResultSearch } from "./zeroResultSearches";

const row = (text: string, over: Partial<ZeroResultSearch> = {}): ZeroResultSearch => ({
  query_sample: text,
  query_normalized: text.toLowerCase(),
  parse_split_a_number: false,
  catalog_mode: "singles",
  hits: 1,
  last_seen_at: "2026-12-22T12:00:00Z",
  ...over,
});
const texts = (rows: ZeroResultSearch[]) => visibleZeroResults(rows).map((r) => r.query_sample);

describe("visibleZeroResults", () => {
  it("lists only the longest of a typed-through search, without merging hits (AC-3.4)", () => {
    const rows = [row("First par", { hits: 9 }), row("First part", { hits: 5 }), row("First partner", { hits: 2 })];
    expect(visibleZeroResults(rows)).toEqual([rows[2]]);
  });

  it("compares within one mode, and never hides a row because of itself", () => {
    expect(texts([row("First par", { catalog_mode: "sealed" }), row("First partner"), row("partner")])).toHaveLength(3);
  });

  it("hides a prefix of a row that ranks below the first 50", () => {
    const many = Array.from({ length: 60 }, (_, i) => row(`q${i}z`, { hits: 100 }));
    expect(texts([row("mewt", { hits: 500 }), ...many, row("mewtwo zz")])).not.toContain("mewt");
  });

  it("puts the most repeated first, then the most recent", () => {
    expect(texts([row("old", { last_seen_at: "2026-12-20T00:00:00Z" }), row("new"), row("many", { hits: 3 })])).toEqual(["many", "new", "old"]);
  });
});
