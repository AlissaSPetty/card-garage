import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LatestSetCarousel, type TopSetCard } from "./LatestSetCarousel";

// Isolate the carousel's quick-add wiring from Supabase/query internals.
const mutate = vi.fn();
vi.mock("./useCollectionLots", async () => {
  const actual = await vi.importActual<typeof import("./useCollectionLots")>("./useCollectionLots");
  return { ...actual, useQuickAdjustLot: () => ({ mutate }) };
});

let quantities: Record<string, number> = {};
vi.mock("./useCollection", async () => {
  const actual = await vi.importActual<typeof import("./useCollection")>("./useCollection");
  return { ...actual, useCollectionQuantities: () => ({ data: quantities }) };
});

const signInOpen = vi.fn();
vi.mock("./SignInPrompt", () => ({
  useSignInPrompt: () => ({ open: signInOpen, close: vi.fn(), element: <div>signin-prompt</div> }),
}));

vi.mock("./CardImage", () => ({ default: () => <div>card-image</div> }));
vi.mock("./useScrollSnapCarousel", () => ({
  useScrollSnapCarousel: () => ({
    viewportRef: { current: null },
    page: 0,
    pageCount: 1,
    goToPage: vi.fn(),
    onKeyDown: vi.fn(),
  }),
}));

const CARDS: TopSetCard[] = [
  { id: "c1", name: "Pikachu", imageUrl: null, cardNumber: "1/10", priceCents: 100, finishes: ["Holofoil"] },
  { id: "c2", name: "Bulbasaur", imageUrl: null, cardNumber: "2/10", priceCents: 50 },
];

function renderCarousel(userId: string | null = "u1") {
  render(
    <MemoryRouter>
      <LatestSetCarousel cards={CARDS} setLabel="Base Set" userId={userId} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  quantities = {};
});

describe("LatestSetCarousel — quick add (issue #64)", () => {
  it("adds the card's primary finish when signed in", () => {
    renderCarousel("u1");
    fireEvent.click(screen.getByRole("button", { name: /Add one Pikachu Holofoil to collection/ }));
    expect(mutate).toHaveBeenCalledWith({ cardId: "c1", cardType: "Holofoil", delta: 1 });
  });

  it("defaults to Normal when a card carries no finish data", () => {
    renderCarousel("u1");
    fireEvent.click(screen.getByRole("button", { name: /Add one Bulbasaur Normal to collection/ }));
    expect(mutate).toHaveBeenCalledWith({ cardId: "c2", cardType: "Normal", delta: 1 });
  });

  it("prompts sign-in instead of adjusting when logged out", () => {
    renderCarousel(null);
    fireEvent.click(screen.getByRole("button", { name: /Add one Pikachu Holofoil to collection/ }));
    expect(signInOpen).toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });
});
