import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import ActiveListingsPanel, { type ActiveListingsPanelProps } from "./ActiveListingsPanel";
import type { BinObservationRow, BinRow } from "./binListing";

/**
 * Item #1 of POST_LAUNCH_TODO ("Make Mark sold visible"): the Active eBay
 * Listings panel on card detail must offer the same Mark sold affordance the
 * deal card and alerts table already have, per BIN row. These cases pin that
 * it renders per row, is gated on session the same way MarkSoldControl always
 * has been, and disappears when a row has no eBay item id to verify against.
 */

const markMutate = vi.fn();
const promptOpen = vi.fn();

vi.mock("./useMarkSold", () => ({
  useMarkSold: () => ({
    mutate: markMutate,
    reset: vi.fn(),
    data: undefined,
    isError: false,
    error: null,
  }),
}));

vi.mock("./SignInPrompt", () => ({
  useSignInPrompt: () => ({ open: promptOpen, close: vi.fn(), element: null }),
}));

const SESSION = { user: { id: "user-1" } } as unknown as Session;

const OBSERVATIONS: BinObservationRow[] = [
  {
    card_type: "Holo",
    price_cents: 1500,
    ebay_item_id: "v1|111|0",
    observed_at: "2026-08-01T00:00:00Z",
    rss_title: "Charizard Holo",
  },
];

// A row reached only through the bin-row fallback path (no observations for
// this finish): it has a listing_url to link but no eBay item id, which is
// the one real-world way a shown listing can lack something to verify a sale
// against (an observation row with no item id has no href at all and is
// dropped before it ever reaches the panel — see binListing.test.ts).
const NORMAL_BIN_FALLBACK: BinRow = {
  id: "bin-normal",
  card_type: "Normal",
  average_price_cents: 500,
  updated_at: "2026-08-01T00:00:00Z",
  listing_url: "https://www.ebay.com/itm/222",
  price_cents_history: [500],
  ebay_item_id: null,
  rss_title: "Charizard Normal",
};

function baseProps(overrides: Partial<ActiveListingsPanelProps> = {}): ActiveListingsPanelProps {
  return {
    binLoading: false,
    binShowSkeleton: false,
    binShowOverlay: false,
    binError: null,
    fetchedMeta: { fetchedAt: "2026-08-29T00:00:00Z", cached: false },
    cachedNotice: null,
    sessionUserId: "user-1",
    session: SESSION,
    signInHref: "/auth?next=%2Fcard%2Fcard-1",
    cardId: "card-1",
    activeFinishes: ["Normal", "Holo"],
    binObservations: OBSERVATIONS,
    binByFinish: { Normal: NORMAL_BIN_FALLBACK },
    onRetry: vi.fn(),
    ...overrides,
  };
}

function renderPanel(overrides: Partial<ActiveListingsPanelProps> = {}) {
  return render(
    <MemoryRouter>
      <ActiveListingsPanel {...baseProps(overrides)} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  markMutate.mockReset();
  promptOpen.mockReset();
});

describe("ActiveListingsPanel Mark sold", () => {
  it("renders a Mark sold button beside View on eBay for a row with an item id", () => {
    renderPanel();
    // Only the Holo row has an item id; the Normal row has none.
    expect(screen.getAllByText("View on eBay →")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Mark sold" })).toHaveLength(1);
  });

  it("hides Mark sold for a row with no eBay item id", () => {
    renderPanel({ activeFinishes: ["Normal"] });
    expect(screen.getByText("View on eBay →")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark sold" })).not.toBeInTheDocument();
  });

  it("mutates with the row's card id, finish, item id and price when logged in", async () => {
    renderPanel({ activeFinishes: ["Holo"] });
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(markMutate).toHaveBeenCalledWith({
      pokemon_card_image_id: "card-1",
      card_type: "Holo",
      ebay_item_id: "v1|111|0",
      bin_price_cents: 1500,
    });
  });

  it("opens the sign-in prompt (and does not mutate) when logged out", async () => {
    renderPanel({ activeFinishes: ["Holo"], session: null, sessionUserId: undefined });
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(promptOpen).toHaveBeenCalledTimes(1);
    expect(markMutate).not.toHaveBeenCalled();
  });
});
