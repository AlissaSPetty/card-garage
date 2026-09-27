import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AlertsTable from "./AlertsTable";
import type { AlertChip, AlertDeal, AlertRow } from "./alertsModel";

// Stub MarkSoldControl so these cases pin AlertsTable's wiring (does a row with
// a live deal render the control, fed the deal's item id + BIN price?) without
// pulling the mutation/sign-in hooks or Supabase.
const markSoldProps = vi.fn();
vi.mock("../MarkSoldControl", () => ({
  default: (props: Record<string, unknown>) => {
    markSoldProps(props);
    return <button type="button">Mark sold [{String(props.ebayItemId)}]</button>;
  },
}));

/**
 * A Hot-24-entry alert has no create path anywhere in the app, so its chip must
 * not offer a remove ✕ — deleting it would strand the user with an alert they
 * cannot recreate. Sold-threshold chips stay removable.
 */

function chip(over: Partial<AlertChip> & { id: string; side: AlertChip["side"] }): AlertChip {
  return {
    glyph: over.side === "hot" ? "★" : over.side === "up" ? "↑" : "↓",
    word: over.side === "hot" ? "HOT 24" : over.side === "up" ? "ABOVE" : "BELOW",
    thresholdCents: over.side === "hot" ? null : 10000,
    finishLabel: null,
    fired: false,
    lastTriggeredAt: null,
    cardType: "Normal",
    ...over,
  };
}

function row(chips: AlertChip[], over: Partial<AlertRow> = {}): AlertRow {
  return {
    cardId: "c1",
    name: "Charizard",
    subtitle: "125/197 · Base",
    imageUrl: null,
    isSealed: false,
    currentPriceCents: 21200,
    deltaCents: null,
    sampleSize: 8,
    source: "pokemonpricetracker",
    tcgBaselineCents: 20000,
    primaryFinish: "Normal",
    chips,
    seriesValues: [],
    hasUp: chips.some((c) => c.side === "up"),
    hasDown: chips.some((c) => c.side === "down"),
    lastTriggeredAt: null,
    ...over,
  };
}

type Extras = {
  dealByCard?: ReadonlyMap<string, AlertDeal>;
  watchedIds?: ReadonlySet<string>;
  onToggleWatch?: (cardId: string, watched: boolean) => void;
};

function renderTable(
  chips: AlertChip[],
  onRequestRemove = vi.fn(),
  rowOver: Partial<AlertRow> = {},
  extras: Extras = {},
) {
  const noop = { isPending: false } as never;
  render(
    <MemoryRouter>
      <AlertsTable
        title="Single cards"
        countMeta="1 CARD · 1 ALERT"
        rows={[row(chips, rowOver)]}
        createAlert={noop}
        deleteAlert={noop}
        costBasisByKey={new Map()}
        atCap={false}
        onRequestRemove={onRequestRemove}
        dealByCard={extras.dealByCard}
        session={extras.dealByCard ? ({ user: { id: "u1" } } as never) : null}
        watchedIds={extras.watchedIds}
        onToggleWatch={extras.onToggleWatch}
      />
    </MemoryRouter>,
  );
  return onRequestRemove;
}

describe("AlertsTable — Hot 24 chip is not removable", () => {
  it("renders no remove button for a hot chip", () => {
    renderTable([chip({ id: "h1", side: "hot" })]);
    expect(screen.getByText(/HOT 24/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove alert" })).toBeNull();
  });

  it("keeps the remove button for sold-threshold chips alongside a hot chip", () => {
    renderTable([chip({ id: "u1", side: "up" }), chip({ id: "h1", side: "hot" })]);
    // Exactly one remove button — the ABOVE chip's — not the hot chip's.
    expect(screen.getAllByRole("button", { name: "Remove alert" })).toHaveLength(1);
  });
});

describe("AlertsTable — Price now shows the 24h % move", () => {
  it("renders the % beside the dollar delta", () => {
    // TCG 20700, delta +700 → prior TCG 20000 → +3.5%. The denominator is the
    // TCG price because `deltaCents` is a TCGplayer move; "Price now" may be a
    // sold comp sitting on a different basis entirely.
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      currentPriceCents: 21200,
      tcgBaselineCents: 20700,
      deltaCents: 700,
    });
    expect(screen.getByText(/\+\$7 · \+3\.5%/)).toBeInTheDocument();
  });

  it("measures the % against TCG, not a sold 'Price now' on another basis", () => {
    // Lugia 149/147: Price now is a $2,166 sold comp while TCG fell
    // $4,500 → $1,400. The honest move is -68.9% of the prior TCG price;
    // dividing by the sold value printed -58.9%.
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      currentPriceCents: 216623,
      tcgBaselineCents: 140000,
      deltaCents: -310000,
    });
    expect(screen.getByText(/68\.9%/)).toBeInTheDocument();
  });

  it("omits the delta row (arrow + %) when there is no move", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      currentPriceCents: 21200,
      deltaCents: null,
    });
    // No delta arrow at all when deltaCents is null (the chip's own "% away"
    // meta is unrelated and may still appear).
    expect(screen.queryByText(/[▲▼]/)).toBeNull();
  });
});

describe("AlertsTable — Price now badges the sold-comp source", () => {
  it("labels a PokemonPriceTracker value 'Est.' so it can't read as a firm sold price", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      source: "pokemonpricetracker",
      sampleSize: 8,
    });
    expect(screen.getByText("Est.")).toBeInTheDocument();
  });

  it("labels a browse_estimate value 'Asking' — never shown as sold", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      source: "browse_estimate",
      sampleSize: 6,
    });
    expect(screen.getByText("Asking")).toBeInTheDocument();
  });

  it("shows no source badge when the value is the plain TCG price (no sold sample)", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {
      source: null,
      sampleSize: null,
    });
    expect(screen.queryByText("Est.")).toBeNull();
    expect(screen.queryByText("Asking")).toBeNull();
  });
});

describe("AlertsTable — Mark sold appears only when the card has a live deal", () => {
  const deal: AlertDeal = {
    cardId: "c1",
    cardType: "Holo",
    ebayItemId: "v1|999|0",
    binPriceCents: 4200,
    discountPct: 40,
  };

  it("renders no Mark sold button without a matching deal", () => {
    markSoldProps.mockClear();
    renderTable([chip({ id: "u1", side: "up" })]);
    expect(screen.queryByText(/Mark sold/)).toBeNull();
  });

  it("renders Mark sold fed the deal's item id + BIN price when the card is a deal", () => {
    markSoldProps.mockClear();
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {}, { dealByCard: new Map([["c1", deal]]) });
    expect(screen.getByText("Mark sold [v1|999|0]")).toBeInTheDocument();
    expect(markSoldProps).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "inline",
        cardId: "c1",
        cardType: "Holo",
        ebayItemId: "v1|999|0",
        binPriceCents: 4200,
      }),
    );
  });

  it("shows no Mark sold when the deal is for a different card", () => {
    markSoldProps.mockClear();
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {}, { dealByCard: new Map([["other", deal]]) });
    expect(screen.queryByText(/Mark sold/)).toBeNull();
  });
});

describe("AlertsTable — favorite star (watchlist toggle)", () => {
  it("shows no star when onToggleWatch is omitted", () => {
    renderTable([chip({ id: "u1", side: "up" })]);
    expect(screen.queryByRole("button", { name: /favorites/ })).toBeNull();
  });

  it("renders an inactive 'Add to favorites' star for an unwatched card", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {}, { onToggleWatch: vi.fn() });
    const star = screen.getByRole("button", { name: "Add to favorites" });
    expect(star).toHaveAttribute("aria-pressed", "false");
  });

  it("renders an active 'Remove from favorites' star for a watched card", () => {
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {}, {
      watchedIds: new Set(["c1"]),
      onToggleWatch: vi.fn(),
    });
    const star = screen.getByRole("button", { name: "Remove from favorites" });
    expect(star).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles with the card id + current watched state on click", async () => {
    const onToggleWatch = vi.fn();
    renderTable([chip({ id: "u1", side: "up" })], vi.fn(), {}, {
      watchedIds: new Set(["c1"]),
      onToggleWatch,
    });
    await userEvent.click(screen.getByRole("button", { name: "Remove from favorites" }));
    expect(onToggleWatch).toHaveBeenCalledWith("c1", true);
  });
});
