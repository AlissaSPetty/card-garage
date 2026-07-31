import { describe, expect, it } from "vitest";
import {
  acquisitionValueCents,
  isBackfilledValueAtAdd,
  sinceAddedPct,
  valueAtAddNote,
  valueAtAddSummary,
} from "./lotValueAtAdd";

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

describe("acquisitionValueCents", () => {
  const captured = {
    acquired_at: "2026-07-25",
    market_value_at_add_cents: 900,
    market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
  };

  it("returns the value when it was measured at acquisition", () => {
    expect(acquisitionValueCents(captured)).toBe(900);
  });

  it("is null when the value was recorded after the fact — it says nothing about the hold", () => {
    expect(acquisitionValueCents({ ...captured, acquired_at: "2024-01-04" })).toBeNull();
  });

  it("is null when nothing was captured", () => {
    expect(acquisitionValueCents({ ...captured, market_value_at_add_cents: null })).toBeNull();
  });
});

describe("sinceAddedPct", () => {
  it("measures today's value against the value at add", () => {
    expect(sinceAddedPct(1000, 1250)).toBeCloseTo(25);
    expect(sinceAddedPct(1000, 800)).toBeCloseTo(-20);
  });

  it("is null without both sides, and never divides by a zero-or-negative base", () => {
    expect(sinceAddedPct(null, 1250)).toBeNull();
    expect(sinceAddedPct(1000, null)).toBeNull();
    expect(sinceAddedPct(0, 1250)).toBeNull();
  });
});

describe("valueAtAddSummary", () => {
  const base = {
    price_cents: null,
    acquired_at: "2026-07-25",
    market_value_at_add_cents: 1000,
    market_value_at_add_source: "blend" as const,
    market_value_at_add_captured_at: "2026-07-25T18:04:11.000Z",
  };

  it("states the change when today's value is known", () => {
    expect(valueAtAddSummary(base, 1250)).toEqual({ text: "+25% since added", direction: "up" });
    expect(valueAtAddSummary(base, 800)).toEqual({ text: "-20% since added", direction: "down" });
  });

  it("prints the captured amount alone when today's value is unknown", () => {
    expect(valueAtAddSummary(base, null)).toEqual({
      text: "$10.00 when added",
      direction: "flat",
    });
  });

  it("claims no change for a value recorded after the copy was added", () => {
    expect(valueAtAddSummary({ ...base, acquired_at: "2024-01-04" }, 1250)).toEqual({
      text: "$10.00 when recorded",
      direction: "flat",
    });
  });

  it("is null when nothing was captured", () => {
    expect(valueAtAddSummary({ ...base, market_value_at_add_cents: null }, 1250)).toBeNull();
  });

  it("is shown for a priced lot too — what you paid is a different question", () => {
    expect(valueAtAddSummary({ ...base, price_cents: 400 }, 1250)?.text).toBe("+25% since added");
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

  it("never lets the captured value read as a purchase price", () => {
    const note = valueAtAddNote(base);
    expect(note).toContain("$12.50");
    expect(note).toContain("Market value when you added this copy");
    expect(note).toContain("Not what you paid");
    expect(note).not.toContain("cost basis");
  });

  it("explains why a value recorded after the fact yields no change figure", () => {
    const note = valueAtAddNote({ ...base, acquired_at: "2026-01-04" });
    expect(note).toContain("after this copy was added");
    expect(note).toContain("no since-added figure");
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
