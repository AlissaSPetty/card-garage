import { describe, expect, it } from "vitest";
import {
  gradedDisplayPriceCents,
  gradeSortValue,
  sortGradedSummaries,
  type GradedSummaryRow,
} from "./gradedSummaries";

function row(partial: Partial<GradedSummaryRow>): GradedSummaryRow {
  return {
    grading_company: "PSA",
    grade: "10",
    sale_count: 1,
    average_price_cents: null,
    median_price_cents: null,
    min_price_cents: null,
    max_price_cents: null,
    smart_price_cents: null,
    smart_price_confidence: null,
    market_trend: null,
    updated_at: "2026-07-09T00:00:00Z",
    ...partial,
  };
}

describe("gradeSortValue", () => {
  it("sorts higher grades first within a company", () => {
    expect(gradeSortValue("PSA", "10")).toBeLessThan(gradeSortValue("PSA", "9.5"));
    expect(gradeSortValue("PSA", "9.5")).toBeLessThan(gradeSortValue("PSA", "9"));
  });

  it("groups companies PSA → CGC → BGS → SGC → unknown", () => {
    expect(gradeSortValue("PSA", "1")).toBeLessThan(gradeSortValue("CGC", "10"));
    expect(gradeSortValue("CGC", "1")).toBeLessThan(gradeSortValue("BGS", "10"));
    expect(gradeSortValue("BGS", "1")).toBeLessThan(gradeSortValue("SGC", "10"));
    expect(gradeSortValue("SGC", "1")).toBeLessThan(gradeSortValue("BCCG", "10"));
  });

  it("is case-insensitive on company", () => {
    expect(gradeSortValue("psa", "10")).toBe(gradeSortValue("PSA", "10"));
  });
});

describe("sortGradedSummaries", () => {
  it("orders rows by company group then grade descending", () => {
    const sorted = sortGradedSummaries([
      row({ grading_company: "CGC", grade: "8.5" }),
      row({ grading_company: "PSA", grade: "9" }),
      row({ grading_company: "PSA", grade: "10" }),
      row({ grading_company: "BGS", grade: "9" }),
    ]);
    expect(sorted.map((r) => `${r.grading_company} ${r.grade}`)).toEqual([
      "PSA 10",
      "PSA 9",
      "CGC 8.5",
      "BGS 9",
    ]);
  });

  it("does not mutate its input", () => {
    const input = [row({ grade: "9" }), row({ grade: "10" })];
    sortGradedSummaries(input);
    expect(input.map((r) => r.grade)).toEqual(["9", "10"]);
  });
});

describe("gradedDisplayPriceCents", () => {
  it("prefers smart price, then median, then average", () => {
    expect(gradedDisplayPriceCents(row({
      smart_price_cents: 64000,
      median_price_cents: 46840,
      average_price_cents: 47093,
    }))).toBe(64000);
    expect(gradedDisplayPriceCents(row({
      median_price_cents: 46840,
      average_price_cents: 47093,
    }))).toBe(46840);
    expect(gradedDisplayPriceCents(row({ average_price_cents: 47093 }))).toBe(47093);
    expect(gradedDisplayPriceCents(row({}))).toBeNull();
  });
});
