import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardPricingPanel, { type PricingCardInfo, type SoldCompDisplayRow } from "./CardPricingPanel";

/**
 * Condition gap (outlier-condition-gap, 20261109000000, option c):
 *   (a) a PriceCharting sold value on a card whose set released <= 2013 gets
 *       an "any condition" note (tooltip + receipt line);
 *   (b) when that value also sits below its own finish's TCG market by the
 *       corroboration rule's low-side near / uncorroborated class, the
 *       TCGplayer card renders FIRST and the eBay Sold card second.
 */

const NOW = Date.parse("2026-12-05T12:00:00Z");

/** A 2007 Holo with a self-consistent $200 Holofoil market. */
function card(over: Partial<PricingCardInfo> = {}): PricingCardInfo {
  return {
    name: "Empoleon",
    series: "Diamond & Pearl",
    card_set: "Diamond and Pearl",
    card_number: "4/130",
    tcgplayer_price_cents: 20000,
    tcgplayer_prices_by_finish: {
      Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 50000, direct_cents: null },
    },
    set_release_date: "2007-05-23",
    ...over,
  };
}

function sold(over: Partial<SoldCompDisplayRow> = {}): SoldCompDisplayRow {
  return {
    card_type: "Holo",
    average_price_cents: 3000, // 0.15x -> uncorroborated, low side
    sample_size: null,
    updated_at: new Date(NOW - 3600_000).toISOString(),
    source: "pricecharting",
    source_confidence: null,
    last_checked_at: new Date(NOW - 3600_000).toISOString(),
    last_verified_empty_at: null,
    min_price_cents: null,
    max_price_cents: null,
    most_recent_sold_price_cents: null,
    most_recent_sold_end_at: null,
    ...over,
  };
}

function renderPanel(c: PricingCardInfo, row: SoldCompDisplayRow) {
  return render(
    <CardPricingPanel
      card={c}
      cardLoading={false}
      soldLoading={false}
      soldByFinish={{ Holo: row }}
      activeFinishes={["Holo"]}
    />,
  );
}

/** Source-card names in DOM order. */
const cardOrder = () =>
  Array.from(document.querySelectorAll(".cd-price-source-name")).map((n) => n.textContent);

describe("CardPricingPanel — condition gap (20261109000000)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("uncorroborated low-side vintage PriceCharting: any-condition note AND TCGplayer first", () => {
    renderPanel(card(), sold());
    const note = screen.getByRole("button", { name: "any condition" });
    expect(note).toBe(screen.getByTestId("cd-sold-any-condition"));
    expect(note.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(note.getAttribute("aria-describedby")!)?.textContent).toMatch(/any raw condition/);
    expect(screen.getByTestId("cd-price-tcg-first")).toBeTruthy();
    expect(cardOrder()).toEqual(["TCGplayer", "eBay Sold"]);
    expect(screen.getByTestId("cd-sold-secondary-note").textContent).toMatch(/TCGplayer shown first/);
    expect(document.querySelector(".cd-price-source-card--secondary")).toBeTruthy();
  });

  it("low-side near (0.45x of a $200 market) also puts TCGplayer first", () => {
    renderPanel(card(), sold({ average_price_cents: 9000 }));
    expect(cardOrder()).toEqual(["TCGplayer", "eBay Sold"]);
  });

  it("corroborated (0.8x): note only, eBay Sold stays first", () => {
    renderPanel(card(), sold({ average_price_cents: 16000 }));
    expect(screen.getByTestId("cd-sold-any-condition")).toBeTruthy();
    expect(screen.queryByTestId("cd-price-tcg-first")).toBeNull();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("high side (3x): note only, no swap — not a condition gap", () => {
    renderPanel(card(), sold({ average_price_cents: 60000 }));
    expect(screen.getByTestId("cd-sold-any-condition")).toBeTruthy();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("cant_tell (market above its own high): note only, no swap", () => {
    renderPanel(
      card({ tcgplayer_prices_by_finish: { Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 15000, direct_cents: null } } }),
      sold(),
    );
    expect(screen.getByTestId("cd-sold-any-condition")).toBeTruthy();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("2014+ release: neither note nor swap", () => {
    renderPanel(card({ set_release_date: "2014-02-05" }), sold());
    expect(screen.queryByTestId("cd-sold-any-condition")).toBeNull();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("2013 release still counts (the cut is inclusive)", () => {
    renderPanel(card({ set_release_date: "2013-11-08" }), sold());
    expect(screen.getByTestId("cd-sold-any-condition")).toBeTruthy();
    expect(cardOrder()).toEqual(["TCGplayer", "eBay Sold"]);
  });

  it("undated card: neither", () => {
    renderPanel(card({ set_release_date: null }), sold());
    expect(screen.queryByTestId("cd-sold-any-condition")).toBeNull();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("not PriceCharting (Browse estimate) on a vintage card: neither", () => {
    renderPanel(card(), sold({ source: "browse_estimate", sample_size: 25 }));
    expect(screen.queryByTestId("cd-sold-any-condition")).toBeNull();
    expect(cardOrder()).toEqual(["eBay Sold", "TCGplayer"]);
  });

  it("the trust receipt carries the any-condition line", () => {
    renderPanel(card(), sold({ average_price_cents: 16000 }));
    const soldCard = screen.getByText("eBay Sold").closest(".cd-price-source-card") as HTMLElement;
    fireEvent.click(within(soldCard).getByRole("button", { name: /How was this calculated/ }));
    expect(screen.getByTestId("sold-trust-receipt-any-condition").textContent).toMatch(/^Any condition: /);
  });
});

describe("AnyConditionNote accessibility (UI review 2026-12-06)", () => {
  afterEach(cleanup);

  it("is a focusable button with an always-present accessible description", () => {
    renderPanel(card(), sold({ average_price_cents: 16000 }));
    const note = screen.getByRole("button", { name: "any condition" }) as HTMLButtonElement;
    expect(note.tagName).toBe("BUTTON");
    expect(note.type).toBe("button");
    note.focus();
    expect(document.activeElement).toBe(note);
    const desc = document.getElementById(note.getAttribute("aria-describedby")!);
    expect(desc?.className).toBe("sr-only");
    expect(desc?.textContent).toMatch(/near-mint/);
    expect(note.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the explanation in a dialog popover on click (keyboard Enter / tap fire click), and toggles closed", () => {
    renderPanel(card(), sold({ average_price_cents: 16000 }));
    const note = screen.getByRole("button", { name: "any condition" });
    fireEvent.click(note);
    expect(note.getAttribute("aria-expanded")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: /any condition/i });
    expect(dialog.textContent).toMatch(/any raw condition/);
    fireEvent.click(note);
    expect(screen.queryByRole("dialog", { name: /any condition/i })).toBeNull();
  });
});
