import { soldSourceUnavailableReason } from "../../supabase/functions/_shared/listing/sold_source_coverage";

describe("soldSourceUnavailableReason", () => {
  it("returns null for a numbered single (all three sources may serve it)", () => {
    expect(soldSourceUnavailableReason({ card_number: "149/147", name: "Charizard ex" })).toBeNull();
    expect(soldSourceUnavailableReason({ card_number: "TG05", name: "Lugia V" })).toBeNull();
  });

  // 2026-07-25: sealed became servable — Browse serves it via
  // ebaySealedSearchQuery() and the observed leg always could.
  it("returns null for a sealed product (no card_number, but a real name)", () => {
    expect(
      soldSourceUnavailableReason({ card_number: null, name: "Prismatic Evolutions Booster Bundle" }),
    ).toBeNull();
    expect(
      soldSourceUnavailableReason({ card_number: "   ", name: "Base Set Booster Box" }),
    ).toBeNull();
  });

  it("flags a row with no searchable name — every leg needs eBay search text", () => {
    expect(soldSourceUnavailableReason({ card_number: null, name: null })).toBe("no_searchable_name");
    expect(soldSourceUnavailableReason({})).toBe("no_searchable_name");
  });

  it("treats a whitespace-only name as missing — the SQL side uses btrim()", () => {
    expect(soldSourceUnavailableReason({ name: "" })).toBe("no_searchable_name");
    expect(soldSourceUnavailableReason({ name: "   " })).toBe("no_searchable_name");
    expect(soldSourceUnavailableReason({ name: "\t\n" })).toBe("no_searchable_name");
  });

  it("does not trim away a padded but real name", () => {
    expect(soldSourceUnavailableReason({ name: " Umbreon VMAX " })).toBeNull();
  });
});
