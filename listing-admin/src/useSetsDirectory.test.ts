import { describe, expect, it, vi } from "vitest";
import { buildDirectory } from "./useSetsDirectory";
import type { SeriesGroup } from "./seriesGroups";

vi.mock("./supabaseClient", () => ({ supabase: {} }));

const GROUPS = [
  { groupKey: "me", displayName: "Mega Evolution", tier: "main", seriesValues: ["ME"] },
] as unknown as SeriesGroup[];
const row = (card_set: string, sort_newest: string | null, series: string | null = "ME") => ({ card_set, sort_newest, series });

describe("buildDirectory", () => {
  it("lists each set once, newest first, undated last", () => {
    const sets = buildDirectory(
      {
        withCards: [row("ME01: Old", "2025-01-01"), row("No Date", null)],
        withBoxes: [row("ME01: Old", "2026-12-29", null), row("Boxes Only", "2026-01-01", null)],
        announced: [row("ME09: Next", "2027-02-06")],
      },
      GROUPS,
    );
    expect(sets.map((s) => s.cardSet)).toEqual(["ME09: Next", "Boxes Only", "ME01: Old", "No Date"]);
  });

  it("keeps the cards' date when a box carries a rolling one", () => {
    const [set] = buildDirectory(
      { withCards: [row("ME01: Old", "2025-01-01")], withBoxes: [row("ME01: Old", "2026-12-29", null)], announced: [] },
      GROUPS,
    );
    expect(set).toMatchObject({ releaseDate: "2025-01-01", hasCards: true, seriesName: "Mega Evolution", kind: "main" });
  });
});
