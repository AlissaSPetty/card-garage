import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SetCompletionBox, { type SetCompletionBoxProps } from "./SetCompletionBox";

/**
 * The set logo is an ENRICHMENT, not the label: the set name is printed below
 * it either way, so a set with no TCGdex image must render no <img> at all
 * rather than a broken one. Absence is the normal case (68 of ~217 sets).
 */

let setImages = new Map<string, { logoUrl?: string; symbolUrl?: string }>();
vi.mock("./useSetImages", () => ({
  useSetImages: () => setImages,
}));

function props(over: Partial<SetCompletionBoxProps> = {}): SetCompletionBoxProps {
  return {
    stats: { total: 102, owned: 17, chips: [] },
    series: "Base",
    card_set: "Base Set",
    historyAllowed: false,
    top3Rows: [],
    top3Label: "Most valuable",
    ...over,
  };
}

function harness(p: SetCompletionBoxProps) {
  return (
    <MemoryRouter>
      <SetCompletionBox {...p} />
    </MemoryRouter>
  );
}

beforeEach(() => {
  setImages = new Map();
});

describe("SetCompletionBox", () => {
  it("shows the set logo when one resolved", () => {
    setImages = new Map([["Base Set", { logoUrl: "https://img/base1-logo.webp" }]]);
    render(harness(props()));
    // Named by the set, unlike the decorative tile symbols: this one stands
    // at the head of the panel with no adjacent set-name text of its own.
    const logo = screen.getByRole("img", { name: "Base Set" });
    expect(logo).toHaveAttribute("src", "https://img/base1-logo.webp");
    expect(logo).toHaveClass("cd-set-logo");
  });

  it("renders no img when the set has no logo", () => {
    const { container } = render(harness(props()));
    expect(container.querySelector("img.cd-set-logo")).toBeNull();
    // The heading and the set name still carry the panel on their own.
    expect(screen.getByText("Set Completion")).toBeInTheDocument();
    expect(screen.getByText(/Base Set/)).toBeInTheDocument();
  });

  it("renders no logo when the set resolved only a symbol", () => {
    setImages = new Map([["Base Set", { symbolUrl: "https://img/base1-symbol.webp" }]]);
    const { container } = render(harness(props()));
    expect(container.querySelector("img.cd-set-logo")).toBeNull();
  });

  it("keeps the owned/total fraction beside the heading", () => {
    setImages = new Map([["Base Set", { logoUrl: "https://img/base1-logo.webp" }]]);
    render(harness(props()));
    expect(screen.getByText("17/102")).toBeInTheDocument();
  });
});
