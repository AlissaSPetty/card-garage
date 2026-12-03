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

const SEALED_CARDS: TopSetCard[] = [
  // Sealed products slot `category` into `cardNumber` for display (see
  // HomePage.tsx's useLatestSealedFeature) — this one has a category.
  { id: "s1", name: "Booster Box", imageUrl: null, cardNumber: "Booster Box", priceCents: 8000, finishes: ["Normal"] },
  // `sealed_product_category()` returns null for the "Other" bucket, so a
  // real sealed row can carry a null cardNumber with no category to show.
  { id: "s2", name: "Mystery Box", imageUrl: null, cardNumber: null, priceCents: 2000, finishes: ["Normal"] },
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

describe("LatestSetCarousel — card-number badge (sealed products have no card_number)", () => {
  it("renders the badge when cardNumber is present (singles, and sealed with a category)", () => {
    renderCarousel("u1");
    expect(screen.getByText("1/10")).toBeInTheDocument();
    expect(screen.getByText("2/10")).toBeInTheDocument();
  });

  it("omits the badge entirely for a sealed item with no category (no blank/dash badge)", () => {
    render(
      <MemoryRouter>
        <LatestSetCarousel cards={SEALED_CARDS} setLabel="Surging Sparks" userId="u1" />
      </MemoryRouter>,
    );
    // Category-backed sealed row still shows its badge text.
    const badges = document.querySelectorAll(".cg-home-lsc-number");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent("Booster Box");
    // No stray "—" placeholder for the uncategorized sealed row.
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });
});

describe("LatestSetCarousel — price-discovery badge", () => {
  const recent = () => new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

  function renderWith(cards: TopSetCard[]) {
    render(
      <MemoryRouter>
        <LatestSetCarousel cards={cards} setLabel="Mega Evolution" userId="u1" />
      </MemoryRouter>,
    );
  }

  it("flags a single from a set released inside the window", () => {
    // This carousel features the NEWEST set by construction, so its prices are
    // launch-window prices — the case the "Asking" basis badge cannot see.
    // Narrow tiles show the short "Day N" label.
    renderWith([{ ...CARDS[0]!, setReleaseDate: recent() }]);
    expect(screen.getByText("Day 3")).toBeInTheDocument();
  });

  it("does not flag a settled set", () => {
    renderWith([{ ...CARDS[0]!, setReleaseDate: "1999-01-09" }]);
    expect(screen.queryByText(/^Day \d+$/)).toBeNull();
    expect(screen.queryByText("Presale")).toBeNull();
  });

  it("flags SEALED too, on the 45-day window (no longer exempt)", () => {
    // Re-measured 2026-12-01 at 1.5–1.8x at day 0 — the 1.01x figure that
    // used to exempt sealed was n=1, measured inside the price freeze.
    renderWith([{ ...SEALED_CARDS[0]!, setReleaseDate: recent(), isSealed: true }]);
    expect(screen.getByText("Day 3")).toBeInTheDocument();
  });

  it("shows both the price-discovery chip and 'Asking' when a launch price is an asking listing", () => {
    // Data-audit PR 3: the #2 tile was a single asking listing reading only
    // "New release" (now the price-discovery chip).
    renderWith([{ ...CARDS[0]!, setReleaseDate: recent(), priceBasis: "low" }]);
    expect(screen.getByText("Day 3")).toBeInTheDocument();
    expect(screen.getByText("Asking")).toBeInTheDocument();
  });

  it("keeps the price-discovery chip on a market-backed launch price", () => {
    renderWith([{ ...CARDS[0]!, setReleaseDate: recent(), priceBasis: "market" }]);
    expect(screen.getByText("Day 3")).toBeInTheDocument();
    expect(screen.queryByText("Asking")).toBeNull();
  });
});
