import { describe, expect, it } from "vitest";
import {
  BULK_OUTLIER_REVIEW_CAP,
  EMPTY_OUTLIER_FILTERS,
  applyOutlierFilters,
  bulkActionStates,
  bulkPreview,
  bulkResultSummary,
  countBySource,
  outlierFiltersNarrow,
  selectAllMatching,
  type FilterableQuery,
} from "./outlierReview";
import { outlierRow } from "./outlierReview.testFixtures";

class RecordingQuery implements FilterableQuery<RecordingQuery> {
  calls: string[] = [];
  eq(c: string, v: unknown) { this.calls.push(`eq ${c} ${String(v)}`); return this; }
  is(c: string, v: null | boolean) { this.calls.push(`is ${c} ${String(v)}`); return this; }
  not(c: string, o: string, v: unknown) { this.calls.push(`not ${c} ${o} ${String(v)}`); return this; }
}

describe("outlierFiltersNarrow", () => {
  it("is false for the empty filter and for a review-state toggle alone", () => {
    expect(outlierFiltersNarrow(EMPTY_OUTLIER_FILTERS)).toBe(false);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, review: "unreviewed" })).toBe(false);
  });
  it("is true for source, side, a flag or a set", () => {
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, source: "pokemonpricetracker" })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, side: "high" })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, pcFlags: ["low_confidence"] })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, cardSet: "Base Set" })).toBe(true);
  });
});

describe("applyOutlierFilters", () => {
  it("adds nothing for the empty filter", () => {
    expect(applyOutlierFilters(new RecordingQuery(), EMPTY_OUTLIER_FILTERS).calls).toEqual([]);
  });
  it("maps every filter onto a server-side predicate", () => {
    const q = applyOutlierFilters(new RecordingQuery(), {
      source: "pricecharting",
      side: "low",
      pcFlags: ["card_number_mismatch", "low_confidence"],
      cardSet: "Base Set",
      review: "unreviewed",
    });
    expect(q.calls).toEqual([
      "eq source pricecharting",
      "eq side low",
      "is pc_card_number_mismatch true",
      "is pc_low_confidence true",
      "eq card_set Base Set",
      "is review_verdict null",
    ]);
  });
  it("reviewed = verdict not null", () => {
    expect(applyOutlierFilters(new RecordingQuery(), { ...EMPTY_OUTLIER_FILTERS, review: "reviewed" }).calls).toEqual([
      "not review_verdict is null",
    ]);
  });
});

describe("selectAllMatching", () => {
  it("selects every fetched row and flags truncation when the server matched more than the cap", () => {
    const rows = Array.from({ length: BULK_OUTLIER_REVIEW_CAP }, (_, i) => outlierRow(i, "pricecharting"));
    const r = selectAllMatching(rows, 350);
    expect(r.keys.size).toBe(BULK_OUTLIER_REVIEW_CAP);
    expect(r.truncated).toBe(true);
  });
  it("never exceeds the cap even if more rows are passed", () => {
    const rows = Array.from({ length: 250 }, (_, i) => outlierRow(i, "pricecharting"));
    expect(selectAllMatching(rows, 250).keys.size).toBe(BULK_OUTLIER_REVIEW_CAP);
  });
  it("is not truncated when everything fits", () => {
    const rows = [outlierRow(1, "observed"), outlierRow(2, "observed")];
    expect(selectAllMatching(rows, 2)).toMatchObject({ truncated: false });
  });
});

describe("bulkActionStates", () => {
  const pc = [outlierRow(1, "pricecharting"), outlierRow(2, "pricecharting")];
  const mixed = [...pc, outlierRow(3, "pokemonpricetracker")];
  const filtered = { ...EMPTY_OUTLIER_FILTERS, source: "pricecharting" };

  it("disables everything with no selection", () => {
    const s = bulkActionStates([], filtered);
    expect(s.wrong_match.enabled || s.confirmed_correct.enabled || s.bad_data.enabled).toBe(false);
  });
  it("enables wrong match only when every selected row is PriceCharting", () => {
    expect(bulkActionStates(pc, filtered).wrong_match.enabled).toBe(true);
    const m = bulkActionStates(mixed, filtered).wrong_match;
    expect(m.enabled).toBe(false);
    expect(m.reason).toMatch(/every selected row is PriceCharting/);
  });
  it("disables looks right without a narrowing filter, even with rows selected", () => {
    const s = bulkActionStates(mixed, { ...EMPTY_OUTLIER_FILTERS, review: "unreviewed" });
    expect(s.confirmed_correct.enabled).toBe(false);
    expect(s.confirmed_correct.reason).toMatch(/filter/);
    expect(s.bad_data.enabled).toBe(true);
    expect(bulkActionStates(mixed, { ...EMPTY_OUTLIER_FILTERS, side: "high" }).confirmed_correct.enabled).toBe(true);
  });
  it("disables everything over the cap", () => {
    const many = Array.from({ length: BULK_OUTLIER_REVIEW_CAP + 1 }, (_, i) => outlierRow(i, "pricecharting"));
    expect(bulkActionStates(many, filtered).bad_data.enabled).toBe(false);
  });
});

describe("bulkPreview", () => {
  it("states the wrong-match counts", () => {
    const rows = Array.from({ length: 37 }, (_, i) => outlierRow(i, "pricecharting"));
    expect(bulkPreview("wrong_match", rows).headline).toBe(
      "Mark 37 as wrong match (PriceCharting): negative-cache 37 mappings, delete 37 comps and their PriceCharting snapshots.",
    );
  });
  it("breaks verdict counts down by source", () => {
    const rows = [
      outlierRow(1, "pokemonpricetracker"),
      outlierRow(2, "pokemonpricetracker"),
      outlierRow(3, "browse_estimate"),
    ];
    expect(bulkPreview("confirmed_correct", rows).headline).toBe("Mark 3 as looks right (PPT 2, Browse estimate 1).");
    expect(countBySource(rows)).toEqual([
      { source: "pokemonpricetracker", n: 2 },
      { source: "browse_estimate", n: 1 },
    ]);
  });
  it("warns that bad data does not stick for PriceCharting rows", () => {
    const p = bulkPreview("bad_data", [outlierRow(1, "pricecharting"), outlierRow(2, "observed")]);
    expect(p.headline).toBe("Mark 2 as bad data (Observed 1, PriceCharting 1): delete 2 comps and their same-source snapshots.");
    expect(p.notes.join(" ")).toMatch(/1 PriceCharting row: bad data alone does not stick/);
  });
});

describe("bulkResultSummary", () => {
  it("reports wrong-match counts and skips", () => {
    expect(
      bulkResultSummary("wrong_match", {
        processed: 2,
        mappings_negative_cached: 2,
        comps_deleted: 2,
        snapshots_deleted: 5,
        skipped: { no_comp: 1, not_pricecharting: 0 },
      }),
    ).toBe("Wrong match: 2 processed — 2 mappings negative-cached, 2 comps and 5 snapshots deleted; skipped 1 no comp.");
  });
  it("reports verdict counts", () => {
    expect(bulkResultSummary("confirmed_correct", { requested: 3, processed: 3, skipped: { no_comp: 0 } })).toBe(
      "Looks right: 3 of 3 processed.",
    );
  });
});
