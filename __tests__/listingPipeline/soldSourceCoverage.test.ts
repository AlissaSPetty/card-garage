import { soldSourceUnavailableReason } from "../../supabase/functions/_shared/listing/sold_source_coverage";

describe("soldSourceUnavailableReason", () => {
  it("returns null for a numbered single (all three sources may serve it)", () => {
    expect(soldSourceUnavailableReason({ card_number: "149/147" })).toBeNull();
    expect(soldSourceUnavailableReason({ card_number: "TG05" })).toBeNull();
  });

  it("flags a sealed product (null card_number)", () => {
    expect(soldSourceUnavailableReason({ card_number: null })).toBe(
      "sealed_no_sold_source",
    );
  });

  it("flags a missing card_number field", () => {
    expect(soldSourceUnavailableReason({})).toBe("sealed_no_sold_source");
  });

  it("flags whitespace-only card_number — the SQL side uses btrim()", () => {
    expect(soldSourceUnavailableReason({ card_number: "" })).toBe(
      "sealed_no_sold_source",
    );
    expect(soldSourceUnavailableReason({ card_number: "   " })).toBe(
      "sealed_no_sold_source",
    );
    expect(soldSourceUnavailableReason({ card_number: "\t\n" })).toBe(
      "sealed_no_sold_source",
    );
  });

  it("does not trim away a padded but real card number", () => {
    expect(soldSourceUnavailableReason({ card_number: " 25/102 " })).toBeNull();
  });
});
