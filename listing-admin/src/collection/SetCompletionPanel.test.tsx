import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { PortfolioLine } from "../usePortfolioValuation";
import SetCompletionPanel from "./SetCompletionPanel";
import type { SetCatalogEntry } from "./useCollectionInsights";

vi.mock("../useSetImages", () => ({ useSetImages: () => new Map() }));

const line = (over: Partial<PortfolioLine>): PortfolioLine =>
  ({ cardId: "c", cardSet: "S", series: null, cardNumber: null, isSealed: false, ...over }) as PortfolioLine;

function renderPanel(lines: PortfolioLine[], catalogBySet: Map<string, SetCatalogEntry[]>, mode: "base" | "art" = "base") {
  return render(
    <MemoryRouter>
      <SetCompletionPanel lines={lines} catalogBySet={catalogBySet} isLoading={false} mode={mode} onModeChange={() => {}} />
    </MemoryRouter>,
  );
}

describe("SetCompletionPanel — unnumbered checklists (option a)", () => {
  it("shows progress on an all-unnumbered set, matched by card id", () => {
    renderPanel(
      [line({ cardId: "m1", cardSet: "My First Battle" })],
      new Map([["My First Battle", [{ id: "m1", cardNumber: null }, { id: "m2", cardNumber: null }]]]),
    );
    expect(screen.getByText("My First Battle")).toBeInTheDocument();
    expect(screen.getByText(/1 of 2/)).toBeInTheDocument();
  });

  it("hides a numbered set when the only owned card is an off-checklist unnumbered energy", () => {
    renderPanel(
      [line({ cardId: "e1", cardSet: "Brilliant Stars", cardNumber: null })],
      new Map([["Brilliant Stars", [{ id: "n1", cardNumber: "1/172" }]]]),
    );
    expect(screen.queryByText("Brilliant Stars")).not.toBeInTheDocument();
  });

  it("still shows a set whose owned cards are all secrets in base mode (0%)", () => {
    renderPanel(
      [line({ cardId: "s", cardSet: "Surging Sparks", cardNumber: "238/191" })],
      new Map([["Surging Sparks", [{ id: "a", cardNumber: "001/191" }, { id: "s", cardNumber: "238/191" }]]]),
    );
    expect(screen.getByText(/0 of 1/)).toBeInTheDocument();
  });
});
