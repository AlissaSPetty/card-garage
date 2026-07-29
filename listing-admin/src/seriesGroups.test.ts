import { describe, expect, it } from "vitest";
import {
  findSeriesGroup,
  seriesGroupsByTier,
  seriesGroupsFromRpc,
  seriesValuesForGroup,
  setLabelForGroup,
  type SeriesGroup,
} from "./seriesGroups";

const ROWS = [
  {
    group_key: "me",
    display_name: "Mega Evolution",
    tier: "main",
    sort_newest: "2026-09-16",
    series_values: ["ME", "MEE"],
  },
  {
    group_key: "burger-king-promos",
    display_name: "Burger King Promos",
    tier: "secondary",
    sort_newest: "2026-07-28",
    series_values: ["BURGER KING PROMOS"],
  },
];

describe("seriesGroupsFromRpc", () => {
  it("maps rows and preserves the RPC's order", () => {
    const groups = seriesGroupsFromRpc(ROWS);
    expect(groups.map((g) => g.groupKey)).toEqual(["me", "burger-king-promos"]);
    expect(groups[0]).toEqual({
      groupKey: "me",
      displayName: "Mega Evolution",
      tier: "main",
      sortNewest: "2026-09-16",
      seriesValues: ["ME", "MEE"],
    });
  });

  it("returns [] for a non-array payload", () => {
    expect(seriesGroupsFromRpc(null)).toEqual([]);
    expect(seriesGroupsFromRpc({ group_key: "me" })).toEqual([]);
  });

  it("skips rows with no group_key and falls back on a missing display name", () => {
    const groups = seriesGroupsFromRpc([
      { group_key: "  ", display_name: "Nope", tier: "main", series_values: [] },
      { group_key: "gg", tier: "main", series_values: ["GG"] },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.displayName).toBe("gg");
  });

  it("treats any tier that isn't 'main' as secondary", () => {
    // The RPC already resolves unmapped series to 'secondary'; this guards a
    // malformed row from landing in the Series (mainline eras) dropdown.
    const groups = seriesGroupsFromRpc([
      { group_key: "x", display_name: "X", tier: "???", series_values: ["X"] },
    ]);
    expect(groups[0]!.tier).toBe("secondary");
  });

  it("drops non-string entries from series_values", () => {
    const groups = seriesGroupsFromRpc([
      { group_key: "x", display_name: "X", tier: "main", series_values: ["A", 3, "", null] },
    ]);
    expect(groups[0]!.seriesValues).toEqual(["A"]);
  });
});

describe("group lookup", () => {
  const groups: SeriesGroup[] = seriesGroupsFromRpc(ROWS);

  it("splits by tier", () => {
    expect(seriesGroupsByTier(groups, "main").map((g) => g.groupKey)).toEqual(["me"]);
    expect(seriesGroupsByTier(groups, "secondary").map((g) => g.groupKey)).toEqual([
      "burger-king-promos",
    ]);
  });

  it("resolves a group's raw series values", () => {
    expect(seriesValuesForGroup(groups, "me")).toEqual(["ME", "MEE"]);
  });

  it("returns [] for an unknown or empty key — callers must read that as 'unresolved'", () => {
    expect(seriesValuesForGroup(groups, "nope")).toEqual([]);
    expect(seriesValuesForGroup(groups, "")).toEqual([]);
    expect(seriesValuesForGroup([], "me")).toEqual([]);
    expect(findSeriesGroup(groups, "")).toBeUndefined();
  });
});

describe("setLabelForGroup", () => {
  it("strips the repeated era prefix inside Sun & Moon and XY", () => {
    expect(setLabelForGroup("sm", "SM - Lost Thunder")).toBe("Lost Thunder");
    expect(setLabelForGroup("sm", "SM Promos")).toBe("Promos");
    expect(setLabelForGroup("xy", "XY - Flashfire")).toBe("Flashfire");
    expect(setLabelForGroup("xy", "XY Base Set")).toBe("Base Set");
  });

  it("leaves numbered set codes intact — they are navigation, not noise", () => {
    expect(setLabelForGroup("me", "ME05: Pitch Black")).toBe("ME05: Pitch Black");
    expect(setLabelForGroup("sv", "SV10: Destined Rivals")).toBe("SV10: Destined Rivals");
    expect(setLabelForGroup("base", "Fossil")).toBe("Fossil");
  });
});
