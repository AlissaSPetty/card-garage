import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import DealCard, { DEAL_DISCOVERY_TOOLTIP } from "./DealCard";
import type { DealRow } from "./useDealFinder";

/**
 * DealCard's Mark-sold state machine. The mutation + sign-in prompt hooks are
 * mocked so these cases pin the component's branching (sign-in gate, optimistic
 * flip, verified / unverified / error rendering), not Supabase wiring.
 */

const markMutate = vi.fn();
const markReset = vi.fn();
const promptOpen = vi.fn();

const markState = vi.hoisted(() => ({
  data: undefined as unknown,
  isError: false,
  error: null as Error | null,
}));

vi.mock("./useMarkSold", () => ({
  useMarkSold: () => ({
    mutate: markMutate,
    reset: markReset,
    data: markState.data,
    isError: markState.isError,
    error: markState.error,
  }),
}));

vi.mock("./SignInPrompt", () => ({
  useSignInPrompt: () => ({ open: promptOpen, close: vi.fn(), element: null }),
}));

const DEAL: DealRow = {
  pokemon_card_image_id: "card-1",
  card_type: "Holo",
  name: "Charizard",
  card_set: "Base Set",
  card_number: "4/102",
  series: "Base",
  rarity: "Rare Holo",
  image_url: null,
  tcgplayer_price_cents: 20000,
  bin_price_cents: 10000,
  bin_listing_url: "https://www.ebay.com/itm/123",
  bin_ebay_item_id: "v1|123|0",
  bin_updated_at: new Date().toISOString(),
  sold_avg_cents: 18000,
  sold_sample_size: 5,
  sold_source: "observed",
  sold_checked_at: new Date().toISOString(),
  savings_cents: 8000,
  discount_pct: 44,
  bin_condition: "Ungraded",
  tcg_market_cents: 15000,
  // As market_deal_finder computes them: vs the lower anchor (TCG $150).
  headline_discount_pct: 33,
  headline_savings_cents: 5000,
};

const SESSION = { user: { id: "user-1" } } as unknown as Session;

function renderCard(deal: DealRow, session: Session | null, showPercent = false) {
  return render(
    <MemoryRouter>
      <ul>
        <DealCard deal={deal} session={session} showPercent={showPercent} />
      </ul>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  markMutate.mockReset();
  markReset.mockReset();
  promptOpen.mockReset();
  markState.data = undefined;
  markState.isError = false;
  markState.error = null;
});

describe("DealCard condition", () => {
  it("renders the eBay-reported condition when present", () => {
    renderCard(DEAL, SESSION);
    expect(screen.getByText("Ungraded")).toBeInTheDocument();
  });

  it("renders a muted fallback when condition is not listed", () => {
    renderCard({ ...DEAL, bin_condition: null }, SESSION);
    expect(screen.getByText("Condition not listed")).toBeInTheDocument();
  });
});

describe("DealCard verify-listing caution", () => {
  const CAUTION = "Check this one";

  it.each([60, 61, 85])("shows at a %i%% headline discount", (pct) => {
    renderCard({ ...DEAL, headline_discount_pct: pct }, SESSION);
    expect(screen.getByText(CAUTION)).toBeInTheDocument();
  });

  it.each([0, 33, 59])("is hidden at a %i%% headline discount", (pct) => {
    renderCard({ ...DEAL, headline_discount_pct: pct }, SESSION);
    expect(screen.queryByText(CAUTION)).not.toBeInTheDocument();
  });

  it("keys on the headline discount, not the comp-based discount_pct", () => {
    renderCard({ ...DEAL, discount_pct: 70, headline_discount_pct: 40 }, SESSION);
    expect(screen.queryByText(CAUTION)).not.toBeInTheDocument();
  });

  it("is shown for signed-out visitors too", () => {
    renderCard({ ...DEAL, headline_discount_pct: 65 }, null);
    expect(screen.getByText(CAUTION)).toBeInTheDocument();
  });
});

describe("DealCard price anchors", () => {
  // DEAL: sold_avg_cents 18000, tcg_market_cents 15000. TCGplayer is the lower
  // anchor, so it is the one named, and the saving is against it.
  const line = () => screen.getByText(/^Asking price\./);

  it("names exactly one baseline: TCGplayer when it is the lower one", () => {
    renderCard(DEAL, SESSION);
    expect(line()).toHaveTextContent("Asking price. TCGplayer has it at $150.00.");
    expect(screen.queryByText(/sells for|\$180\.00|Recent sales/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Save \$50\.00$/)).toBeInTheDocument();
  });

  it.each([
    ["there is no TCGplayer price", null],
    ["the TCGplayer price is zero", 0],
  ])("uses the sold figure when %s", (_why, tcg) => {
    renderCard({ ...DEAL, tcg_market_cents: tcg, headline_discount_pct: 44, headline_savings_cents: 8000 }, SESSION);
    expect(line()).toHaveTextContent("Asking price. Usually sells for $180.00.");
    expect(screen.getByText(/^Save \$80\.00$/)).toBeInTheDocument();
    expect(screen.queryByText(/TCGplayer|\$0\.00/)).not.toBeInTheDocument();
  });

  it.each([15000, 18000])("uses the sold figure when it is not above TCGplayer (%i)", (tcg) => {
    renderCard({ ...DEAL, sold_avg_cents: 15000, tcg_market_cents: tcg }, SESSION);
    expect(line()).toHaveTextContent("Asking price. Usually sells for $150.00.");
    expect(screen.queryByText(/TCGplayer/)).not.toBeInTheDocument();
  });

  it("shows % off only when asked (the list sorted by % off), from the view's headline columns", () => {
    const deal = { ...DEAL, discount_pct: 44, savings_cents: 8000, headline_discount_pct: 37, headline_savings_cents: 5555 };
    const { unmount } = renderCard(deal, SESSION);
    expect(screen.getByText(/^Save \$55\.55/).textContent).not.toContain("%");
    unmount();
    renderCard(deal, SESSION, true);
    expect(screen.getByText(/^Save \$55\.55/)).toHaveTextContent("Save $55.55 (37%)");
  });

  it.each(["observed", "pokemonpricetracker", "pricecharting", null])(
    "leaves sources to the card page (%s)",
    (source) => {
      renderCard({ ...DEAL, tcg_market_cents: null, sold_source: source as string }, SESSION);
      expect(screen.queryByText(/Observed|Est\.|PriceCharting|Legacy|recent sale/)).not.toBeInTheDocument();
    },
  );

  it("drops the card number from the end of the name", () => {
    renderCard({ ...DEAL, name: "Charizard - 4/102" }, SESSION);
    expect(screen.getByRole("link", { name: "Charizard" })).toBeInTheDocument();
  });
});

describe("DealCard mark-sold", () => {
  it("renders both the eBay link and a Mark sold button", () => {
    renderCard(DEAL, SESSION);
    expect(screen.getByText("View on eBay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark sold" })).toBeInTheDocument();
  });

  it("hides Mark sold when there is no eBay item id", () => {
    renderCard({ ...DEAL, bin_ebay_item_id: null }, SESSION);
    expect(screen.queryByRole("button", { name: "Mark sold" })).not.toBeInTheDocument();
    expect(screen.getByText("View on eBay")).toBeInTheDocument();
  });

  it("opens the sign-in prompt (and does not mutate) when logged out", async () => {
    renderCard(DEAL, null);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(promptOpen).toHaveBeenCalledTimes(1);
    expect(markMutate).not.toHaveBeenCalled();
  });

  it("mutates with the deal payload and flips to optimistic state when logged in", async () => {
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(markMutate).toHaveBeenCalledWith({
      pokemon_card_image_id: "card-1",
      card_type: "Holo",
      ebay_item_id: "v1|123|0",
      bin_price_cents: 10000,
    });
    expect(screen.getByText("Marking sold…")).toBeInTheDocument();
  });

  it("shows the verified state when the listing was confirmed ended", async () => {
    markState.data = { verified: true, sold: true, alreadyRecorded: false };
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    // getItem proves the listing ENDED, not that it sold — the label says so.
    expect(screen.getByText("Listing ended")).toBeInTheDocument();
    expect(screen.getByText(/recorded as a sale/i)).toBeInTheDocument();
  });

  it("shows the unverified state when the listing is still live", async () => {
    markState.data = { verified: false, sold: false, availableQuantity: 2 };
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(screen.getByText("Marked sold")).toBeInTheDocument();
    expect(screen.getByText(/couldn’t confirm it ended/)).toBeInTheDocument();
  });

  it("shows an error with a retry that resets", async () => {
    markState.isError = true;
    markState.error = new Error("boom");
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(screen.getByText("Couldn’t mark it sold")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(markReset).toHaveBeenCalledTimes(1);
  });
});

/** UTC YYYY-MM-DD for `days` days before today — the day math priceDiscovery uses. */
function releasedDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

describe("DealCard price-discovery chip (price-discovery PR 7)", () => {
  it("labels a card in its discovery window with the day and the settling tooltip", () => {
    renderCard({ ...DEAL, set_release_date: releasedDaysAgo(10) }, null);
    const chip = screen.getByText("Price discovery · day 10");
    expect(chip).toHaveAttribute("title", DEAL_DISCOVERY_TOOLTIP);
  });

  it("shows no chip for a settled card, a card with no release date, or no field at all", () => {
    const { unmount } = renderCard({ ...DEAL, set_release_date: releasedDaysAgo(100) }, null);
    expect(screen.queryByText(/Price discovery/)).toBeNull();
    unmount();
    const r2 = renderCard({ ...DEAL, set_release_date: null }, null);
    expect(screen.queryByText(/Price discovery/)).toBeNull();
    r2.unmount();
    renderCard(DEAL, null);
    expect(screen.queryByText(/Price discovery/)).toBeNull();
  });

  it("uses the 45-day sealed window (blank card_number + no rarity) vs the 60-day singles window", () => {
    const { unmount } = renderCard(
      { ...DEAL, card_number: null, rarity: null, set_release_date: releasedDaysAgo(50) },
      null,
    );
    expect(screen.queryByText(/Price discovery/)).toBeNull();
    unmount();
    renderCard({ ...DEAL, set_release_date: releasedDaysAgo(50) }, null);
    expect(screen.getByText("Price discovery · day 50")).toBeInTheDocument();
  });

  it("treats an unnumbered card WITH a rarity as a single (60-day window), not sealed", () => {
    // 20261116000000: a Jumbo promo / Victory Medal has no card_number but is a card.
    renderCard({ ...DEAL, card_number: null, rarity: "Promo", set_release_date: releasedDaysAgo(50) }, null);
    expect(screen.getByText("Price discovery · day 50")).toBeInTheDocument();
  });
});
