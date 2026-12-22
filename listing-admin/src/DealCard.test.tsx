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

function renderCard(deal: DealRow, session: Session | null) {
  return render(
    <MemoryRouter>
      <ul>
        <DealCard deal={deal} session={session} />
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

  it("renders a muted fallback when condition is not stated", () => {
    renderCard({ ...DEAL, bin_condition: null }, SESSION);
    expect(screen.getByText("Condition not stated")).toBeInTheDocument();
  });
});

describe("DealCard verify-listing caution", () => {
  const CAUTION = "Verify listing — unusually low";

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
  // DEAL: sold_avg_cents 18000, tcg_market_cents 15000 — TCGplayer is the
  // lower anchor, so it's the headline and the comp becomes the footnote.
  // 1 - 10000/15000 = 33.3% -> 33%; savings vs. the headline = $50.00.
  it("uses TCGplayer as the headline (lower anchor) with the comp as a footnote, and the badge/savings match it", () => {
    renderCard(DEAL, SESSION);
    expect(screen.getByText(/^\$150\.00$/)).toBeInTheDocument();
    expect(screen.getByText("−33%")).toBeInTheDocument();
    expect(screen.getByText(/^Sold comp\s+\$180\.00$/)).toBeInTheDocument();
    expect(screen.getByText(/^Saves \$50\.00/)).toBeInTheDocument();
  });

  // With no TCGplayer price for the finish, the comp is the only anchor and
  // behaves exactly as before: headline, badge and savings all vs. the comp,
  // and no footnote.
  it("uses the comp as the headline with no footnote when the finish has no TCGplayer price", () => {
    renderCard(
      { ...DEAL, tcg_market_cents: null, headline_discount_pct: 44, headline_savings_cents: 8000 },
      SESSION,
    );
    expect(screen.getByText(/^\$180\.00$/)).toBeInTheDocument();
    expect(screen.getByText("−44%")).toBeInTheDocument();
    expect(screen.getByText(/^Saves \$80\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/TCGplayer/)).not.toBeInTheDocument();
  });

  it("treats a zero TCGplayer baseline as absent, not as $0", () => {
    renderCard(
      { ...DEAL, tcg_market_cents: 0, headline_discount_pct: 44, headline_savings_cents: 8000 },
      SESSION,
    );
    expect(screen.getByText(/^\$180\.00$/)).toBeInTheDocument();
    expect(screen.queryByText(/TCGplayer/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
  });

  // sold_avg_cents === tcg_market_cents: the comp wins the tie and the
  // TCGplayer figure still shows as a footnote (real corroborating data).
  it("prefers the comp as headline on a tie, showing TCGplayer as a footnote", () => {
    renderCard(
      { ...DEAL, sold_avg_cents: 15000, tcg_market_cents: 15000, discount_pct: 33, savings_cents: 5000 },
      SESSION,
    );
    expect(screen.getByText(/^\$150\.00$/)).toBeInTheDocument();
    expect(screen.getByText(/^TCGplayer market\s+\$150\.00$/)).toBeInTheDocument();
    expect(screen.getByText("−33%")).toBeInTheDocument();
  });

  // sold_avg_cents lower than tcg_market_cents: comp stays the headline (as
  // in the base DEAL fixture's inverse) and TCGplayer is the footnote.
  it("uses the comp as the headline with TCGplayer as a footnote when the comp is the lower anchor", () => {
    renderCard(
      { ...DEAL, sold_avg_cents: 15000, tcg_market_cents: 18000, discount_pct: 33, savings_cents: 5000 },
      SESSION,
    );
    expect(screen.getByText(/^\$150\.00$/)).toBeInTheDocument();
    expect(screen.getByText(/^TCGplayer market\s+\$180\.00$/)).toBeInTheDocument();
    expect(screen.getByText("−33%")).toBeInTheDocument();
  });

  // The struck-through headline price carries a small badge naming its source
  // in place of a text label; the footnote stays plain text with no badge.
  it("badges the struck-through headline price with its source (TCGplayer)", () => {
    renderCard(DEAL, SESSION);
    expect(screen.getByText(/^\$150\.00$/).parentElement!).toHaveTextContent("TCGplayer");
    expect(screen.getByText(/^Sold comp\s+\$180\.00$/)).toBeInTheDocument();
    expect(screen.queryByText("Observed")).not.toBeInTheDocument();
  });

  it("badges the struck-through headline price with the comp's sold source when the comp is lower", () => {
    renderCard(
      { ...DEAL, sold_avg_cents: 15000, tcg_market_cents: 18000, discount_pct: 33, savings_cents: 5000 },
      SESSION,
    );
    expect(screen.getByText(/^\$150\.00$/).parentElement!).toHaveTextContent("Observed");
    expect(screen.getByText(/^TCGplayer market\s+\$180\.00$/)).toBeInTheDocument();
  });

  // The badge and "Saves" are the view's headline columns verbatim — the same
  // numbers the min-discount filter reads — never the comp-based discount_pct
  // and never recomputed client-side.
  it("renders headline_discount_pct / headline_savings_cents from the view, not the comp-based columns", () => {
    renderCard(
      { ...DEAL, discount_pct: 44, savings_cents: 8000, headline_discount_pct: 37, headline_savings_cents: 5555 },
      SESSION,
    );
    expect(screen.getByText("−37%")).toBeInTheDocument();
    expect(screen.getByText(/^Saves \$55\.55/)).toBeInTheDocument();
    expect(screen.queryByText("−44%")).not.toBeInTheDocument();
  });
});

describe("DealCard mark-sold", () => {
  it("renders both the eBay link and a Mark sold button", () => {
    renderCard(DEAL, SESSION);
    expect(screen.getByText("View on eBay →")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark sold" })).toBeInTheDocument();
  });

  it("hides Mark sold when there is no eBay item id", () => {
    renderCard({ ...DEAL, bin_ebay_item_id: null }, SESSION);
    expect(screen.queryByRole("button", { name: "Mark sold" })).not.toBeInTheDocument();
    expect(screen.getByText("View on eBay →")).toBeInTheDocument();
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
    expect(screen.getByText("✓ Listing ended")).toBeInTheDocument();
    expect(screen.getByText(/recorded as a sale/i)).toBeInTheDocument();
  });

  it("shows the unverified state when the listing is still live", async () => {
    markState.data = { verified: false, sold: false, availableQuantity: 2 };
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(screen.getByText("Marked sold")).toBeInTheDocument();
    expect(screen.getByText(/couldn't verify it ended/)).toBeInTheDocument();
  });

  it("shows an error with a retry that resets", async () => {
    markState.isError = true;
    markState.error = new Error("boom");
    renderCard(DEAL, SESSION);
    await userEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    expect(screen.getByText("✕ Couldn't mark sold")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(markReset).toHaveBeenCalledTimes(1);
  });
});

describe("DealCard sold-source badge", () => {
  // The comp's source badge rides on the struck-through headline price, so
  // these fixtures drop the TCGplayer price to make the comp the headline.
  it("renders the Observed badge for an observed comp", () => {
    renderCard({ ...DEAL, tcg_market_cents: null, sold_source: "observed" }, SESSION);
    expect(screen.getByText("Observed")).toBeInTheDocument();
  });

  it("renders the Est. badge for a PokemonPriceTracker comp", () => {
    renderCard({ ...DEAL, tcg_market_cents: null, sold_source: "pokemonpricetracker" }, SESSION);
    expect(screen.getByText("Est.")).toBeInTheDocument();
  });

  it("renders the PriceCharting badge, with no sale-count clause, for a PriceCharting comp", () => {
    renderCard({ ...DEAL, tcg_market_cents: null, sold_source: "pricecharting", sold_sample_size: null }, SESSION);
    expect(screen.getByText("PriceCharting")).toBeInTheDocument();
    expect(screen.queryByText(/comp from/)).not.toBeInTheDocument();
  });

  // market_deal_finder gates on is_real_sold_source, so a null/legacy source
  // should never reach a deal card. Assert the "always real-sold" assumption is
  // enforced client-side too: no "Legacy" badge if that gate ever slips.
  it("renders NO badge for a null sold_source (never a Legacy badge)", () => {
    renderCard({ ...DEAL, tcg_market_cents: null, sold_source: null as unknown as string }, SESSION);
    expect(screen.queryByText("Legacy")).not.toBeInTheDocument();
    // The surrounding copy still renders around the absent badge.
    expect(screen.getByText(/comp from 5 sales/)).toBeInTheDocument();
    expect(screen.getByText(/listing seen/)).toBeInTheDocument();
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
