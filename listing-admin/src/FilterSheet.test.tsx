import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FilterSheet, NO_FILTERS, type CatalogFilters } from "./FilterSheet";

const SETS = [
  { cardSet: "SV01: One", seriesKey: "sv" },
  { cardSet: "ME01: Two", seriesKey: "me" },
];
const GROUPS = [
  { groupKey: "me", displayName: "Mega Evolution", tier: "main" as const, sortNewest: null, seriesValues: ["ME"] },
  { groupKey: "sv", displayName: "Scarlet & Violet", tier: "main" as const, sortNewest: null, seriesValues: ["SV"] },
];

function Harness({ count = 3, start = NO_FILTERS }: { count?: number | null; start?: CatalogFilters }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <FilterSheet
        open
        onClose={() => {}}
        value={value}
        onChange={setValue}
        sections={["show", "boxType", "series", "cardSet", "rarity", "owned", "trend"]}
        options={{ series: GROUPS as never, sets: SETS, rarities: [{ rarity: "Rare", cardCount: 1 }] }}
        count={count}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}
const value = () => JSON.parse(screen.getByTestId("value").textContent!) as CatalogFilters;

describe("FilterSheet", () => {
  it("swaps card-only filters for box types", () => {
    render(<Harness />);
    expect(screen.getByRole("group", { name: "Rarity" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Type" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Boxes" }));
    expect(screen.queryByRole("group", { name: "Rarity" })).toBeNull();
    expect(screen.getByRole("group", { name: "Type" })).toBeInTheDocument();
  });

  it("narrows the set list to the series and drops a set from another one", () => {
    render(<Harness start={{ ...NO_FILTERS, cardSet: "ME01: Two" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Scarlet & Violet" }));
    expect(value()).toMatchObject({ series: "sv", cardSet: "" });
    expect(screen.queryByRole("option", { name: "Two" })).toBeNull();
    expect(screen.getByRole("option", { name: "One" })).toBeInTheDocument();
  });

  it("clears everything but what is being shown", () => {
    render(<Harness start={{ ...NO_FILTERS, show: "cards", rarity: ["Rare"], owned: "have" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(value()).toEqual({ ...NO_FILTERS, show: "cards" });
  });

  it.each([
    [3, "Show 3 results"],
    [1, "Show 1 result"],
    [0, "No results match"],
    [null, "Show results"],
    [34000, "Show results"],
  ])("with %s matches the button says %s", (count, label) => {
    render(<Harness count={count} />);
    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });
});
