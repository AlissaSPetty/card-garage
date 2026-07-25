import { describe, expect, it } from "vitest";
import { isBackfilledValueAtAdd, lotBasisUnitCents, valueAtAddNote } from "./lotValueAtAdd";

describe("isBackfilledValueAtAdd", () => {
  it("is false when the value was measured on the acquired date", () => {
    expect(
      isBackfilledValueAtAdd({
        acquired_at: "2026-07-25",
        market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
      }),
    ).toBe(false);
  });

  it("is true when the value was measured after the acquired date (migration backfill)", () => {
    expect(
      isBackfilledValueAtAdd({
        acquired_at: "2026-03-02",
        market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
      }),
    ).toBe(true);
  });

  it("is false when nothing was captured", () => {
    expect(
      isBackfilledValueAtAdd({ acquired_at: "2026-03-02", market_value_at_add_captured_at: null }),
    ).toBe(false);
  });
});

describe("lotBasisUnitCents", () => {
  it("prefers the logged purchase price", () => {
    expect(lotBasisUnitCents({ price_cents: 300, market_value_at_add_cents: 900 })).toBe(300);
  });

  it("falls back to the captured market value", () => {
    expect(lotBasisUnitCents({ price_cents: null, market_value_at_add_cents: 900 })).toBe(900);
  });

  it("is null when neither exists", () => {
    expect(lotBasisUnitCents({ price_cents: null, market_value_at_add_cents: null })).toBeNull();
  });

  it("keeps a legitimate $0.00 purchase price rather than falling through", () => {
    expect(lotBasisUnitCents({ price_cents: 0, market_value_at_add_cents: 900 })).toBe(0);
  });
});

describe("valueAtAddNote", () => {
  const base = {
    price_cents: null,
    acquired_at: "2026-07-25",
    market_value_at_add_cents: 1250,
    market_value_at_add_source: "blend" as const,
    market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
  };

  it("is empty when nothing was captured", () => {
    expect(valueAtAddNote({ ...base, market_value_at_add_cents: null })).toBe("");
  });

  it("never claims the estimate is a purchase price", () => {
    const note = valueAtAddNote(base);
    expect(note).toContain("$12.50");
    expect(note).toContain("Market value when you added this copy");
    expect(note).toContain("estimated cost basis");
  });

  it("says so when the value was backfilled onto an older lot", () => {
    const note = valueAtAddNote({ ...base, acquired_at: "2026-01-04" });
    expect(note).toContain("not on your acquired date");
  });

  it("distinguishes a graded comp from a raw-price fallback", () => {
    expect(valueAtAddNote({ ...base, market_value_at_add_source: "graded" })).toContain(
      "sold comps for this grade",
    );
    expect(valueAtAddNote({ ...base, market_value_at_add_source: "raw_estimate" })).toContain(
      "no sold comps",
    );
  });
});
