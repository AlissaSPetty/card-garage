import { describe, expect, it, vi } from "vitest";

const calls: Record<string, unknown[]> = {};
const rows = [
  // newest first, as the query orders them
  { card_type: "Holo", price_cents: 300, observed_at: "2026-11-12T18:00:00Z" },
  { card_type: "Normal", price_cents: 800, observed_at: "2026-11-08T18:00:00Z" },
  { card_type: "Holo", price_cents: 1000, observed_at: "2026-11-06T18:00:00Z" },
  { card_type: "Normal", price_cents: 1200, observed_at: "2026-10-30T18:00:00Z" }, // presale
];

vi.mock("./supabaseClient", () => {
  const builder: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["select", "eq", "lt", "order"]) {
    builder[m] = (...a: unknown[]) => {
      (calls[m] ??= []).push(a);
      return builder;
    };
  }
  builder.limit = (...a: unknown[]) => {
    (calls.limit ??= []).push(a);
    return Promise.resolve({ data: rows, error: null });
  };
  return { supabase: { from: (t: string) => ((calls.from ??= []).push([t]), builder) } };
});

import { fetchReleaseReferenceByFinish, releaseMovementQueryKey } from "./useReleaseMovement";

describe("fetchReleaseReferenceByFinish", () => {
  it("reads the TCG series before the end of launch week and returns a reference per finish", async () => {
    const out = await fetchReleaseReferenceByFinish("card-1", "2026-11-06", Date.parse("2026-11-30T12:00:00Z"));
    expect(calls.from).toEqual([["card_price_history"]]);
    expect(calls.eq).toEqual([
      ["card_id", "card-1"],
      ["series", "tcgplayer"],
    ]);
    expect(calls.lt).toEqual([["observed_at", "2026-11-14T00:00:00Z"]]);
    expect(calls.order).toEqual([["observed_at", { ascending: false }]]);
    expect(calls.limit).toEqual([[200]]);
    // Holo: d0..d5 = 1000, d6,d7 = 300 → median 1000
    // Normal: d0,d1 = 1200 (presale carried), d2..d7 = 800 → median 800
    expect(out).toEqual({ Holo: 1000, Normal: 800 });
  });

  it("keys the query on the card id", () => {
    expect(releaseMovementQueryKey("card-1")).toEqual(["release-movement", "card-1"]);
  });
});
