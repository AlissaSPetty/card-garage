import { describe, expect, it } from "vitest";
import { ebaySoldSearchQuery, ebaySoldSearchUrl } from "./ebaySoldSearchUrl";

describe("ebaySoldSearchQuery", () => {
  it("builds '{name} {number}' for singles", () => {
    expect(
      ebaySoldSearchQuery({ name: "Meowth ex", card_set: "Perfect Order", card_number: "121/190" }),
    ).toBe("Meowth ex 121/190");
  });

  it("strips an embedded card number from the name", () => {
    expect(
      ebaySoldSearchQuery({ name: "Pikachu ex - 276/217", card_set: null, card_number: "276/217" }),
    ).toBe("Pikachu ex 276/217");
  });

  it("uses name only for sealed products (blank card number)", () => {
    expect(
      ebaySoldSearchQuery({ name: "Surging Sparks Booster Box", card_set: null, card_number: "  " }),
    ).toBe("Surging Sparks Booster Box");
  });

  it("strips bracketed qualifiers from sealed product names", () => {
    expect(
      ebaySoldSearchQuery({
        name: "Base Set Booster Box [Revised Unlimited Edition]",
        card_set: null,
        card_number: null,
      }),
    ).toBe("Base Set Booster Box");
  });

  it("returns null without a name", () => {
    expect(ebaySoldSearchQuery({ name: "  ", card_set: null, card_number: "12/99" })).toBeNull();
    expect(ebaySoldSearchQuery({ name: null, card_set: null, card_number: null })).toBeNull();
  });
});

describe("ebaySoldSearchUrl", () => {
  it("targets sold+completed listings in the singles category", () => {
    const url = ebaySoldSearchUrl({ name: "Meowth ex", card_set: null, card_number: "121/190" });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin + parsed.pathname).toBe("https://www.ebay.com/sch/i.html");
    expect(parsed.searchParams.get("_nkw")).toBe("Meowth ex 121/190 pokemon");
    expect(parsed.searchParams.get("LH_Sold")).toBe("1");
    expect(parsed.searchParams.get("LH_Complete")).toBe("1");
    expect(parsed.searchParams.get("_sacat")).toBe("183454");
  });

  it("omits the singles category for sealed products", () => {
    const url = ebaySoldSearchUrl({ name: "Surging Sparks Booster Box", card_set: null, card_number: null });
    const parsed = new URL(url!);
    expect(parsed.searchParams.get("_nkw")).toBe("Surging Sparks Booster Box pokemon");
    expect(parsed.searchParams.get("_sacat")).toBeNull();
  });

  it("returns null when no query can be built", () => {
    expect(ebaySoldSearchUrl({ name: null, card_set: null, card_number: null })).toBeNull();
  });
});
