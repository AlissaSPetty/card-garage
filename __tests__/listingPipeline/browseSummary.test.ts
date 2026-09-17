import { parseBrowseItemSummaries } from "../../supabase/functions/_shared/listing/browse_summary";

/**
 * eBay's Browse item_summary/search returns a `condition` display string per
 * listing ("Ungraded", "Graded", "Used", …). The BIN ingest used to drop it;
 * these cases pin that parseBrowseItemSummaries now carries it onto
 * BrowseBinListing so /deals can surface the seller-stated condition (issue #41).
 */
describe("parseBrowseItemSummaries condition", () => {
  const base = {
    itemId: "v1|123|0",
    itemWebUrl: "https://www.ebay.com/itm/123",
    price: { value: "12.50", currency: "USD" },
  };

  it("captures the eBay condition string", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base, condition: "Ungraded" }],
    });
    expect(item.condition).toBe("Ungraded");
    expect(item.priceCents).toBe(1250);
  });

  it("trims surrounding whitespace", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base, condition: "  Like New  " }],
    });
    expect(item.condition).toBe("Like New");
  });

  it("is null when eBay omits condition", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base }],
    });
    expect(item.condition).toBeNull();
  });

  it("is null for a blank or non-string condition", () => {
    const [blank] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base, condition: "   " }],
    });
    expect(blank.condition).toBeNull();

    const [nonString] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base, condition: 3 }],
    });
    expect(nonString.condition).toBeNull();
  });

  it("caps an absurdly long condition string", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{ ...base, condition: "x".repeat(200) }],
    });
    expect(item.condition).toHaveLength(40);
  });
});
