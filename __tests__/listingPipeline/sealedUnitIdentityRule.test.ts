/**
 * listingMismatchReason() — sealed-unit-identity reasons `accessory` and
 * `unit_mismatch` (TIGHT-sealed only), their ordering, the lot exemption, and
 * the regression guarantee that numberless singles and code cards keep exactly
 * the pre-change behaviour.
 */
import { readFileSync } from "fs";
import { join } from "path";
import {
  listingMismatchReason,
  type ListingIdentityInput,
} from "../../supabase/functions/_shared/listing/deal_listing_identity";

const tight = (title: string, cardName: string, cardSet = "Misc"): ListingIdentityInput => ({
  title,
  cardName,
  cardSet,
  cardNumber: "",
  rarity: null,
  isSealed: true,
});

describe("unit_mismatch — v2 accept sets", () => {
  it.each([
    // single → {single}
    ["Lost Origin Booster Box", "Pokemon Lost Origin Booster Box Factory Sealed", null],
    ["Lost Origin Booster Box", "Pokemon Lost Origin Booster Box Case 6 boxes", "unit_mismatch"],
    ["Lost Origin Booster Box", "Lost Origin Booster Box x2 sealed", "unit_mismatch"],
    // Known multi miss (low multi recall; plan D2): no count next to the unit.
    ["Lost Origin Booster Box", "2x Lost Origin Booster Boxes sealed", null],
    // case → {case, display_case}
    ["Lost Origin Booster Box Case", "Lost Origin Booster Box Case Factory Sealed", null],
    ["Lost Origin Booster Box Case", "Lost Origin Booster Box Display Case sealed", null],
    ["Lost Origin Booster Box Case", "Pokemon Lost Origin Booster Box Factory Sealed", "unit_mismatch"],
    // display → {display, display_case, multi}
    ["Crown Zenith Mini Tin Display", "Crown Zenith Mini Tin Display Box 10 Tins Sealed", null],
    ["Crown Zenith Mini Tin Display", "Crown Zenith Mini Tin Display Case sealed", null],
    ["Crown Zenith Mini Tin Display", "Crown Zenith 10x Mini Tins sealed", null],
    ["Crown Zenith Mini Tin Display", "Crown Zenith Mini Tin sealed", "unit_mismatch"],
    // display catalog: a display_case title WITH a case quantity is a case → rejected.
    ["151 Mini Tin Display", "151 Mini Tin Display Case of 4 Displays sealed", "unit_mismatch"],
    ["151 Mini Tin Display", "151 MINI TIN DISPLAY - MASTER CASE - 40 TINS SEALED", "unit_mismatch"],
    // set_of_n → {multi}
    ["Paldean Fates Tins [Set of 3]", "Paldean Fates Tin Iron Treads sealed", "unit_mismatch"],
    ["Paldean Fates Tins [Set of 3]", "Paldean Fates Tins all 3 tins sealed", null],
    // retail_multi → {single, multi}
    ["Costco Galar Pals Mini Tins 5-Pack", "Costco Galar Pals Mini Tins 5 pack sealed", null],
    ["Costco Galar Pals Mini Tins 5-Pack", "Galar Pals mini tin display sealed", "unit_mismatch"],
  ])("%s ← %s → %s", (cardName, title, reason) => {
    expect(listingMismatchReason(tight(title, cardName))).toBe(reason);
  });

  it("Booster Bundle Case also accepts a 'display' title", () => {
    expect(
      listingMismatchReason(tight("Pitch Black Booster Bundle Display 25 bundles sealed", "Pitch Black Booster Bundle Case")),
    ).toBeNull();
    expect(
      listingMismatchReason(tight("Pitch Black Booster Box Display sealed", "Pitch Black Booster Box Case")),
    ).toBe("unit_mismatch");
  });

  it("v5: 24 packs under a 144-pack Sleeved Booster Case is unit_mismatch; 144 passes", () => {
    const sbc = "Temporal Forces Sleeved Booster Case";
    expect(
      listingMismatchReason(tight("Pokemon Scarlet & Violet Temporal Forces Sleeved Booster Packs x24 Sealed Case", sbc)),
    ).toBe("unit_mismatch");
    expect(listingMismatchReason(tight("144 Temporal Forces Sleeved Booster Pack Case", sbc))).toBeNull();
  });
});

describe("accessory", () => {
  it.each([
    "EMPTY Lost Origin Booster Box no packs",
    "Protector for Lost Origin Booster Box",
    "Acrylic case for Lost Origin Booster Box",
    "Magnetic Acrylic Lost Origin Booster Box Case",
    "3D printed Lost Origin booster box display stand",
    "Lost Origin booster box case fits 6 boxes",
  ])("%s", (title) => {
    expect(listingMismatchReason(tight(title, "Lost Origin Booster Box Case"))).toBe("accessory");
  });
});

describe("ordering graded → language → accessory → fake → lot → unit_mismatch", () => {
  const box = "Lost Origin Booster Box";
  it("graded beats accessory", () => {
    expect(listingMismatchReason(tight("PSA graded empty Lost Origin booster box", box))).toBe("graded");
  });
  it("language beats accessory", () => {
    expect(listingMismatchReason(tight("Japanese Lost Abyss booster box EMPTY", box))).toBe("language");
  });
  it("accessory beats fake", () => {
    expect(listingMismatchReason(tight("Custom EMPTY Lost Origin booster box", box))).toBe("accessory");
  });
  it("fake beats lot and unit_mismatch", () => {
    expect(listingMismatchReason(tight("Custom lot Lost Origin booster box case", box))).toBe("fake");
  });
  it("lot beats unit_mismatch", () => {
    expect(listingMismatchReason(tight("Lot of 2 Lost Origin booster boxes", box))).toBe("lot");
  });
  it("unit_mismatch beats played", () => {
    expect(listingMismatchReason(tight("Lost Origin booster box case damaged", box))).toBe("unit_mismatch");
  });
});

describe("lot exemption", () => {
  it("CASE product + case title: quantity words are the product", () => {
    expect(
      listingMismatchReason(
        tight("Pokemon Lost Origin 6 Box Booster Box LOT X6 FULL CASE Factory Sealed", "Lost Origin Booster Box Case"),
      ),
    ).toBeNull();
  });
  it("SET_OF_N product + multi title", () => {
    expect(
      listingMismatchReason(tight("Paldean Fates Tins set of 3 all arts sealed", "Paldean Fates Tins [Set of 3]")),
    ).toBeNull();
  });
  it("no exemption for a single-unit product or a non-agreeing title", () => {
    expect(listingMismatchReason(tight("Lot of 3 Lost Origin booster boxes", "Lost Origin Booster Box"))).toBe("lot");
    expect(
      listingMismatchReason(tight("Lost Origin booster box lot single", "Lost Origin Booster Box Case")),
    ).toBe("lot");
  });
});

describe("numberless singles and code cards keep EXACTLY today's behaviour", () => {
  type Case = [kind: string, title: string, cardName: string, cardSet: string, rarity: string | null, reason: string | null];
  const CASES: Case[] = JSON.parse(
    readFileSync(join(__dirname, "../fixtures/numberlessSealedRegression.json"), "utf8"),
  ).cases;

  it("covers 844 frozen inputs (numberless singles + code cards by name and by rarity)", () => {
    expect(CASES).toHaveLength(844);
    expect(new Set(CASES.map((c) => c[0]))).toEqual(
      new Set(["numberless_single", "numberless_single_misc", "code_card", "code_card_rarity"]),
    );
  });

  it("every frozen pre-change reason is reproduced", () => {
    const diffs = CASES.filter(([, title, cardName, cardSet, rarity, reason]) =>
      listingMismatchReason({ title, cardName, cardSet, cardNumber: "", rarity, isSealed: true }) !== reason
    );
    expect(diffs).toEqual([]);
  });

  it("acrylic / magnet stay `fake` and no unit reason ever appears", () => {
    const ps = { cardName: "Psychic Energy (2017 Unnumbered) (Wave Foil)", cardSet: "Deck Exclusives", cardNumber: "" };
    expect(listingMismatchReason({ ...ps, title: "Acrylic case for booster box", rarity: "Promo", isSealed: true })).toBe(
      "fake",
    );
    for (const [, title, cardName, cardSet, rarity] of CASES) {
      const r = listingMismatchReason({ title, cardName, cardSet, cardNumber: "", rarity, isSealed: true });
      expect(r === "accessory" || r === "unit_mismatch").toBe(false);
    }
  });
});

describe("review fixes", () => {
  const SS = "Surging Sparks Booster Box";
  it("'Protective Acrylic Case' packaging passes (protective is not a protector signal)", () => {
    expect(listingMismatchReason(tight("Surging Sparks Booster Box Sealed in Protective Acrylic Case", SS))).toBeNull();
  });
  it("a w/-packaging clause after the product wins over its protector words", () => {
    expect(
      listingMismatchReason(tight("Surging Sparks Booster Box Factory Sealed w/ Magnetic Acrylic Protector Case", SS)),
    ).toBeNull();
    // A title that OPENS with the protector is still an accessory.
    expect(listingMismatchReason(tight("Magnetic Acrylic Protector Case for Surging Sparks Booster Box", SS))).toBe(
      "accessory",
    );
  });
  it("plain 'Booster Display' is the EU booster-box name; the 36-pack rule still applies", () => {
    expect(listingMismatchReason(tight("Surging Sparks Booster Display (36 Packs) Factory Sealed", SS))).toBeNull();
    expect(listingMismatchReason(tight("Surging Sparks Booster Display 10 packs", SS))).toBe("unit_mismatch");
  });
  it("case lot exemption covers quantity words only: PICK is still a lot", () => {
    expect(
      listingMismatchReason(tight("Lost Origin Booster Box Case PICK ONE BOX factory sealed", "Lost Origin Booster Box Case")),
    ).toBe("lot");
  });
  it("'<N> pcs' is the product's own count when a sealed unit is named", () => {
    expect(
      listingMismatchReason(tight("Prismatic Evolutions Booster Bundle 6 pcs sealed", "Prismatic Evolutions Booster Bundle")),
    ).toBeNull();
    // Protector multipacks stay accessories.
    expect(
      listingMismatchReason(
        tight("10pcs Pokemon Booster Bundle and Build & Battle Protector Plastic Case Display", "Sword & Shield Build & Battle Display"),
      ),
    ).toBe("accessory");
  });
});
