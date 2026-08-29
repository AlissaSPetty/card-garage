import { describe, expect, it } from "vitest";
import {
  allLinkedBinSamples,
  ebayItemUrlFromItemId,
  type BinObservationRow,
  type BinRow,
} from "./binListing";

/**
 * allLinkedBinSamples() must thread ebay_item_id through so MarkSoldControl
 * (rendered per-row in ActiveListingsPanel) has something to verify a sale
 * against — see market_deal_finder's bin_ebay_item_id, which reads the same
 * raw column unmodified. Coverage here pins that both the observation-derived
 * path and the bin-row fallback path carry it, and that a missing id survives
 * as null (MarkSoldControl renders nothing for those, same as today).
 */

describe("ebayItemUrlFromItemId", () => {
  it("extracts the legacy numeric id from a composite Browse id", () => {
    expect(ebayItemUrlFromItemId("v1|198456289321|0")).toBe(
      "https://www.ebay.com/itm/198456289321",
    );
  });
});

describe("allLinkedBinSamples ebay_item_id threading", () => {
  it("carries ebay_item_id from observation rows", () => {
    const observations: BinObservationRow[] = [
      {
        card_type: "Holo",
        price_cents: 1500,
        ebay_item_id: "v1|111|0",
        observed_at: "2026-08-01T00:00:00Z",
        rss_title: "Charizard Holo",
      },
    ];
    const samples = allLinkedBinSamples(["Holo"], observations, {});
    expect(samples).toHaveLength(1);
    expect(samples[0].ebay_item_id).toBe("v1|111|0");
    expect(samples[0].finish).toBe("Holo");
  });

  it("drops an observation row with no item id and no listing_url entirely", () => {
    // BinObservationRow has no listing_url field — a row's href is derived
    // ONLY from ebay_item_id (see ebayListingHref/the comment on
    // ebayItemUrlFromItemId), so a null item id means no href, and a sample
    // with no href can't be shown at all.
    const observations: BinObservationRow[] = [
      {
        card_type: "Normal",
        price_cents: 500,
        ebay_item_id: null,
        observed_at: "2026-08-01T00:00:00Z",
        rss_title: null,
      },
    ];
    expect(allLinkedBinSamples(["Normal"], observations, {})).toHaveLength(0);
  });

  it("carries ebay_item_id from the bin-row fallback path (no observations)", () => {
    const binByFinish: Record<string, BinRow> = {
      "Reverse Holo": {
        id: "bin-1",
        card_type: "Reverse Holo",
        average_price_cents: 900,
        updated_at: "2026-08-01T00:00:00Z",
        listing_url: "https://www.ebay.com/itm/222",
        price_cents_history: [800, 900],
        ebay_item_id: "v1|222|0",
        rss_title: "Pikachu RH",
      },
    };
    const samples = allLinkedBinSamples(["Reverse Holo"], [], binByFinish);
    expect(samples).toHaveLength(1);
    expect(samples[0].ebay_item_id).toBe("v1|222|0");
    expect(samples[0].price_cents).toBe(900);
  });

  it("returns null ebay_item_id when the bin row has none", () => {
    const binByFinish: Record<string, BinRow> = {
      Normal: {
        id: "bin-2",
        card_type: "Normal",
        average_price_cents: 300,
        updated_at: "2026-08-01T00:00:00Z",
        listing_url: "https://www.ebay.com/itm/333",
        price_cents_history: [300],
        ebay_item_id: null,
        rss_title: null,
      },
    };
    const samples = allLinkedBinSamples(["Normal"], [], binByFinish);
    expect(samples).toHaveLength(1);
    expect(samples[0].ebay_item_id).toBeNull();
  });
});
