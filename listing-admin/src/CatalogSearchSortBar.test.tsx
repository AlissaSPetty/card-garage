import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CatalogSearchSortBar from "./CatalogSearchSortBar";
import type { CardSortOption } from "./pokemonDashboardGridFetch";

function Harness({ initialSort = "card_number_asc" as CardSortOption }) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<CardSortOption>(initialSort);
  return (
    <div>
      <CatalogSearchSortBar
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={setSort}
      />
      <span data-testid="sort-value">{sort}</span>
    </div>
  );
}

describe("CatalogSearchSortBar", () => {
  it("renders the search input and the shared Sort chips", () => {
    render(<Harness />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Name/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Price/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Card #/ })).toBeInTheDocument();
  });

  it("echoes the omnibox parse under the input when a number is typed", () => {
    render(<Harness />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Charizard 199/165" } });
    // describeCardSearch renders a live-region status line.
    expect(screen.getByRole("status")).toHaveTextContent(/Charizard/);
    expect(screen.getByRole("status")).toHaveTextContent(/199\/165/);
  });

  it("shows no parse hint for a plain name", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Charizard" } });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("selects a sort when a chip is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /^Price/ }));
    // Price chip's first click selects descending (price_high) per SINGLES_SORT_CHIPS.
    expect(screen.getByTestId("sort-value")).toHaveTextContent("price_high");
  });
});
