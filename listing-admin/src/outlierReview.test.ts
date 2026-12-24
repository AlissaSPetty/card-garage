import { describe, expect, it } from "vitest";
import {
  BULK_OUTLIER_REVIEW_CAP,
  BAD_DATA_PC_REASON,
  EMPTY_OUTLIER_FILTERS,
  applyOutlierFilters,
  bulkActionStates,
  bulkPreview,
  bulkResultSummary,
  countBySource,
  HIDE_CONDITION_GAP_OR,
  HIDE_LAUNCH_WEEK_OR,
  outlierFiltersNarrow,
  outlierPhaseChip,
  outlierRowInLaunchWeek,
  outlierRowIsConditionGap,
  rowRejectAction,
  rowWrongMatchResult,
  selectAllMatching,
  visibleOutlierRows,
  type FilterableQuery,
} from "./outlierReview";
import { outlierRow } from "./outlierReview.testFixtures";

class RecordingQuery implements FilterableQuery<RecordingQuery> {
  calls: string[] = [];
  eq(c: string, v: unknown) { this.calls.push(`eq ${c} ${String(v)}`); return this; }
  is(c: string, v: null | boolean) { this.calls.push(`is ${c} ${String(v)}`); return this; }
  not(c: string, o: string, v: unknown) { this.calls.push(`not ${c} ${o} ${String(v)}`); return this; }
  or(f: string) { this.calls.push(`or ${f}`); return this; }
}

describe("outlierFiltersNarrow", () => {
  it("is false for the empty filter and for a review-state toggle alone", () => {
    expect(outlierFiltersNarrow(EMPTY_OUTLIER_FILTERS)).toBe(false);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, review: "unreviewed" })).toBe(false);
    // Neither is the launch-week toggle, in either position.
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, hideLaunchWeek: false })).toBe(false);
    // Nor the condition-gap toggle.
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, hideConditionGap: false })).toBe(false);
  });
  it("is true for source, side, a flag or a set", () => {
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, source: "pokemonpricetracker" })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, side: "high" })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, pcFlags: ["low_confidence"] })).toBe(true);
    expect(outlierFiltersNarrow({ ...EMPTY_OUTLIER_FILTERS, cardSet: "Base Set" })).toBe(true);
  });
});

describe("applyOutlierFilters", () => {
  it("the default filter hides launch week (price-discovery PR 6) and condition gaps (20261109000000), keeping NULL rows", () => {
    expect(EMPTY_OUTLIER_FILTERS.hideLaunchWeek).toBe(true);
    expect(EMPTY_OUTLIER_FILTERS.hideConditionGap).toBe(true);
    expect(applyOutlierFilters(new RecordingQuery(), EMPTY_OUTLIER_FILTERS).calls).toEqual([
      "or price_discovery_phase.is.null,price_discovery_phase.not.in.(presale,launch_week)",
      "or likely_cause.is.null,likely_cause.neq.condition_gap",
    ]);
    expect(HIDE_LAUNCH_WEEK_OR).toContain("price_discovery_phase.is.null");
    expect(HIDE_CONDITION_GAP_OR).toContain("likely_cause.is.null");
  });
  it("adds nothing with launch week and condition gaps shown and nothing else set", () => {
    expect(
      applyOutlierFilters(new RecordingQuery(), {
        ...EMPTY_OUTLIER_FILTERS,
        hideLaunchWeek: false,
        hideConditionGap: false,
      }).calls,
    ).toEqual([]);
  });
  it("maps every filter onto a server-side predicate", () => {
    const q = applyOutlierFilters(new RecordingQuery(), {
      source: "pricecharting",
      side: "low",
      pcFlags: ["card_number_mismatch", "low_confidence"],
      cardSet: "Base Set",
      review: "unreviewed",
      hideLaunchWeek: true,
      hideConditionGap: true,
    });
    expect(q.calls).toEqual([
      "eq source pricecharting",
      "eq side low",
      "is pc_card_number_mismatch true",
      "is pc_low_confidence true",
      "eq card_set Base Set",
      "is review_verdict null",
      `or ${HIDE_LAUNCH_WEEK_OR}`,
      `or ${HIDE_CONDITION_GAP_OR}`,
    ]);
  });
  it("reviewed = verdict not null", () => {
    expect(
      applyOutlierFilters(new RecordingQuery(), { ...EMPTY_OUTLIER_FILTERS, review: "reviewed", hideLaunchWeek: false, hideConditionGap: false }).calls,
    ).toEqual(["not review_verdict is null"]);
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
  const ppt = [outlierRow(3, "pokemonpricetracker")];
  const mixed = [...pc, ...ppt];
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
    const s = bulkActionStates(ppt, { ...EMPTY_OUTLIER_FILTERS, review: "unreviewed" });
    expect(s.confirmed_correct.enabled).toBe(false);
    expect(s.confirmed_correct.reason).toMatch(/filter/);
    expect(s.bad_data.enabled).toBe(true);
    expect(bulkActionStates(ppt, { ...EMPTY_OUTLIER_FILTERS, side: "high" }).confirmed_correct.enabled).toBe(true);
  });
  it("refuses bad data while any selected row is PriceCharting (BR-3.7)", () => {
    expect(bulkActionStates(mixed, filtered).bad_data).toEqual({ enabled: false, reason: BAD_DATA_PC_REASON });
    expect(bulkActionStates([], filtered).bad_data.reason).toBe("Select rows first");
  });
  it("disables everything over the cap", () => {
    const many = Array.from({ length: BULK_OUTLIER_REVIEW_CAP + 1 }, (_, i) => outlierRow(i, "pricecharting"));
    expect(bulkActionStates(many, filtered).bad_data).toEqual({ enabled: false, reason: "At most 200 rows per action" });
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
  it("warns that bad data does not stick for launch-week PriceCharting rows, the only ones it gets", () => {
    const lw = (i: number) => outlierRow(i, "pricecharting", { price_discovery_phase: "launch_week" });
    const p = bulkPreview("bad_data", [lw(1), outlierRow(2, "observed")]);
    expect(p.headline).toBe("Mark 2 as bad data (Observed 1, PriceCharting 1): delete 2 comps and their same-source snapshots.");
    expect(p.notes).toEqual([
      "1 PriceCharting row in presale or launch week: the same price can come back. Wrong match works from day 8.",
    ]);
    expect(bulkPreview("bad_data", [lw(1), lw(2)]).notes[0]).toMatch(/^2 PriceCharting rows in presale/);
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

describe("launch week (price-discovery PR 6)", () => {
  const lw = outlierRow(1, "pricecharting", { price_discovery_phase: "launch_week", price_discovery_day: 3 });
  const pre = outlierRow(2, "pricecharting", { price_discovery_phase: "presale", price_discovery_day: -2 });
  const disc = outlierRow(3, "pricecharting", { price_discovery_phase: "discovery", price_discovery_day: 20 });
  const settled = outlierRow(4, "pricecharting", { price_discovery_phase: "settled", price_discovery_day: 400 });
  const undated = outlierRow(5, "pricecharting");

  it("presale and launch_week are launch week; discovery, settled and NULL are not", () => {
    expect([lw, pre, disc, settled, undated].map(outlierRowInLaunchWeek)).toEqual([true, true, false, false, false]);
  });

  it("phase chip: Presale / Launch week · day N / Discovery · day N, none for settled or undated", () => {
    expect(outlierPhaseChip(pre)).toMatchObject({ label: "Presale", launchWeek: true });
    expect(outlierPhaseChip(lw)).toMatchObject({ label: "Launch week · day 3", launchWeek: true });
    expect(outlierPhaseChip(disc)).toMatchObject({ label: "Discovery · day 20", launchWeek: false });
    expect(outlierPhaseChip(settled)).toBeNull();
    expect(outlierPhaseChip(undated)).toBeNull();
  });

  it("visibleOutlierRows hides launch week only while the filter is on", () => {
    const rows = [lw, pre, disc, settled, undated];
    expect(visibleOutlierRows(rows, EMPTY_OUTLIER_FILTERS)).toEqual([disc, settled, undated]);
    expect(visibleOutlierRows(rows, { ...EMPTY_OUTLIER_FILTERS, hideLaunchWeek: false })).toEqual(rows);
    // Select-all over the visible rows therefore never picks a launch-week row.
    const keys = selectAllMatching(visibleOutlierRows(rows, EMPTY_OUTLIER_FILTERS), 3).keys;
    expect(keys.size).toBe(3);
    expect([...keys].some((k) => k.startsWith("card-pricecharting-1::") || k.startsWith("card-pricecharting-2::"))).toBe(false);
  });

  it("disables wrong match when any selected row is in launch week, and bad data when any is not", () => {
    expect(bulkActionStates([disc, undated], EMPTY_OUTLIER_FILTERS).wrong_match.enabled).toBe(true);
    const s = bulkActionStates([disc, lw], EMPTY_OUTLIER_FILTERS);
    expect(s.wrong_match.enabled).toBe(false);
    expect(s.wrong_match.reason).toMatch(/launch-week/);
    expect(bulkActionStates([pre], EMPTY_OUTLIER_FILTERS).wrong_match.enabled).toBe(false);
    expect(s.bad_data).toEqual({ enabled: false, reason: BAD_DATA_PC_REASON });
    // Wrong match is refused for these, so bad data is the only way (operator decision 6.2).
    expect(bulkActionStates([lw, pre], EMPTY_OUTLIER_FILTERS).bad_data.enabled).toBe(true);
    expect(bulkActionStates([undated], EMPTY_OUTLIER_FILTERS).bad_data.enabled).toBe(false);
  });

  it("rowRejectAction: wrong match for PriceCharting outside launch week, else bad data (BR-3.6)", () => {
    expect([lw, pre, disc, settled, undated].map(rowRejectAction)).toEqual([
      "bad_data", "bad_data", "wrong_match", "wrong_match", "wrong_match",
    ]);
    for (const source of ["browse_estimate", "observed", "pokemonpricetracker", "legacy"]) {
      expect(rowRejectAction(outlierRow(9, source))).toBe("bad_data");
    }
  });

  it("rowWrongMatchResult says what happened to one row", () => {
    expect(rowWrongMatchResult("Pikachu", { processed: 1, skipped: { no_comp: 0 } })).toEqual({
      saved: true, text: "Wrong match saved for Pikachu.",
    });
    const skipped = (why: string) =>
      rowWrongMatchResult("Pikachu", { processed: 0, skipped: { no_comp: 0, not_pricecharting: 0, launch_week: 0, [why]: 1 } });
    expect(skipped("launch_week")).toEqual({ saved: false, text: "Not changed: the card is in presale or launch week." });
    expect(skipped("no_comp").text).toBe("Not changed: this price is already gone.");
    expect(skipped("not_pricecharting").text).toBe("Not changed: this price no longer comes from PriceCharting.");
    expect(rowWrongMatchResult("Pikachu", {}).saved).toBe(false);
  });

  it("summarises a launch_week skip from the RPC", () => {
    expect(
      bulkResultSummary("wrong_match", {
        processed: 1,
        mappings_negative_cached: 1,
        comps_deleted: 1,
        snapshots_deleted: 2,
        skipped: { no_comp: 0, not_pricecharting: 0, launch_week: 2 },
      }),
    ).toBe("Wrong match: 1 processed — 1 mappings negative-cached, 1 comps and 2 snapshots deleted; skipped 2 launch week.");
  });
});

describe("condition gap (20261109000000)", () => {
  const gap = outlierRow(1, "pricecharting", { likely_cause: "condition_gap" });
  const unknown = outlierRow(2, "pricecharting");
  const lw = outlierRow(3, "pricecharting", { price_discovery_phase: "launch_week", price_discovery_day: 2 });

  it("only likely_cause = condition_gap is a condition gap", () => {
    expect([gap, unknown, lw].map(outlierRowIsConditionGap)).toEqual([true, false, false]);
  });

  it("visibleOutlierRows hides condition gaps only while that filter is on, independently of launch week", () => {
    const rows = [gap, unknown, lw];
    expect(visibleOutlierRows(rows, EMPTY_OUTLIER_FILTERS)).toEqual([unknown]);
    expect(visibleOutlierRows(rows, { ...EMPTY_OUTLIER_FILTERS, hideConditionGap: false })).toEqual([gap, unknown]);
    expect(visibleOutlierRows(rows, { ...EMPTY_OUTLIER_FILTERS, hideLaunchWeek: false })).toEqual([unknown, lw]);
    // Select-all over the default view never picks a condition-gap row.
    expect([...selectAllMatching(visibleOutlierRows(rows, EMPTY_OUTLIER_FILTERS), 1).keys]).toEqual([
      "card-pricecharting-2::Holo",
    ]);
  });

  it("bulk actions treat a shown condition-gap row like any other PriceCharting row", () => {
    const s = bulkActionStates([gap, unknown], { ...EMPTY_OUTLIER_FILTERS, hideConditionGap: false });
    expect(s.wrong_match.enabled).toBe(true);
    expect(s.bad_data.enabled).toBe(false);
  });
});
