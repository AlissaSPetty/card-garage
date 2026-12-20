/**
 * sold-listing-identity rule fixes to listingMismatchReason():
 *   1. VARIANT_SETS row for "ME: 30th Celebration Classic Collection" (reprints
 *      that carry the original's name + number — only a set word separates them).
 *   2. Narrow Psychic Energy (Wave Foil, Deck Exclusives) false-reject fix:
 *      an UNNUMBERED variant-set card whose title carries every one of the
 *      catalog name's parenthetical qualifiers skips the set-word requirement.
 *
 * Fixture: real titles from the 2026-12-06 live sample (getItem titles of
 * observed qty_delta sales; Browse titles of browse_estimate re-searches).
 */
import { readFileSync } from "fs";
import { join } from "path";
import { isSingleCard } from "../../supabase/functions/_shared/listing/catalog_kind";
import {
  catalogIsVariant,
  listingMismatchReason,
} from "../../supabase/functions/_shared/listing/deal_listing_identity";

type Case = {
  name: string;
  card_set: string;
  card_number: string | null;
  rarity?: string | null;
  title: string;
  reason_before?: string | null;
};
const FX: { classicCollection: Case[]; psychicEnergy: Case[] } = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/soldListingIdentityCases.json"), "utf8"),
);

const judge = (c: Case) =>
  listingMismatchReason({
    title: c.title,
    cardName: c.name,
    cardSet: c.card_set,
    cardNumber: c.card_number,
    rarity: c.rarity ?? null,
    // Same sealed test the ingest uses (isSealedProduct = !isSingleCard). The
    // fixture carries no rarity, so its unnumbered rows read as sealed — the
    // judgments it was labelled under.
    isSealed: !isSingleCard(c),
  });

/** The 7 sampled titles that name the ORIGINAL set, not Classic Collection. */
const ORIGINAL_SET_RX = /SM Base|Fusion Strike|BREAKpoint|Dragons Exalted|Primal Clash/i;

describe("Classic Collection VARIANT_SETS row", () => {
  const cc = FX.classicCollection;

  it("fixture is the 30 sampled CC titles: 23 genuine, 7 original-set", () => {
    expect(cc).toHaveLength(30);
    expect(cc.filter((c) => ORIGINAL_SET_RX.test(c.title))).toHaveLength(7);
  });

  it("all 23 genuine Classic Collection titles pass", () => {
    const genuine = cc.filter((c) => !ORIGINAL_SET_RX.test(c.title));
    expect(genuine).toHaveLength(23);
    for (const c of genuine) expect([c.title, judge(c)]).toEqual([c.title, null]);
  });

  it("all 7 original-set titles fail (variant_missing)", () => {
    for (const c of cc.filter((c) => ORIGINAL_SET_RX.test(c.title))) {
      expect([c.title, judge(c)]).toEqual([c.title, "variant_missing"]);
    }
  });

  it("CC cards are now catalog variants, so a 'Stamp' title is not variant_extra", () => {
    expect(catalogIsVariant("N (Supporter)", "ME: 30th Celebration Classic Collection")).toBe(true);
    const n = cc.find((c) => /Pikachu Stamp/.test(c.title))!;
    expect(judge(n)).toBeNull();
  });
});

describe("Psychic Energy (Wave Foil) unnumbered-qualifier fix", () => {
  const wave = FX.psychicEnergy.filter((c) => c.name.includes("(Wave Foil)"));

  it("titles carrying both qualifiers pass without 'Deck Exclusives'", () => {
    for (const t of [
      "Psychic Energy (2017 Unnumbered) (Wave Foil) Reverse Holofoil [PR - 2017]",
      "Psychic Energy (2017 Unnumbered) (Wave Foil) Common, Reverse Holo",
      "Pokemon Psychic Energy - 2017 Unnumbered - Wave Foil - Reverse Holo - LP",
      "Psychic Energy 2017 Unnumbered Wave Foil Reverse Holo Sun Moon Pokemon Mint MJ",
      "Psychic Energy (2017 Unnumbered) (Wave Foil)   LP",
    ]) {
      const c = wave.find((w) => w.title === t)!;
      expect(c).toBeDefined();
      expect(c.reason_before).toBe("variant_missing");
      expect([t, judge(c)]).toEqual([t, null]);
    }
  });

  it("titles missing a qualifier, or a different energy, still fail", () => {
    for (const t of [
      "Nintendo Pokemon TCG Psychic Energy Basic Energy 119/123 HS Unleashed English",
      "Pokemon TCG Psychic Energy Basic Energy (2017) Regular Finish English",
      "Pokemon Basic Psychic Energy CSVL2C 136/052",
      // "Unnumbered" absent — the fix requires every qualifier.
      "Pokémon TCG Psychic Energy 2017 Wavy Reverse Holo Wave Foil NM/M",
    ]) {
      const c = wave.find((w) => w.title === t)!;
      expect(c).toBeDefined();
      expect([t, judge(c)]).toEqual([t, "variant_missing"]);
    }
  });

  it("other reasons still win (played)", () => {
    const c = wave.find((w) => /Deck Exclusives DMG/.test(w.title))!;
    expect(judge(c)).toBe("played");
  });

  it("every sampled Psychic Energy title is unchanged except variant_missing → null", () => {
    for (const c of FX.psychicEnergy) {
      const now = judge(c);
      if (now !== c.reason_before) {
        expect([c.title, c.reason_before, now]).toEqual([c.title, "variant_missing", null]);
      }
    }
  });

  it("is narrow: numbered cards and year-only qualifiers keep the set-word requirement", () => {
    // Deck Exclusives qualifier naming the ORIGINAL set.
    expect(
      listingMismatchReason({
        title: "Dark Tyranitar 20/109 EX Team Rocket Returns Holo",
        cardName: "Dark Tyranitar - 20/109 (EX Team Rocket Returns)",
        cardSet: "Deck Exclusives",
        cardNumber: "20/109",
        isSealed: false,
      }),
    ).toBe("variant_missing");
    // Classic Collection reprint whose qualifier the original also carries.
    expect(
      listingMismatchReason({
        title: "Gengar Prime 94/102 HGSS Triumphant Holo",
        cardName: "Gengar (Prime)",
        cardSet: "ME: 30th Celebration Classic Collection",
        cardNumber: "94/102",
        isSealed: false,
      }),
    ).toBe("variant_missing");
    // Non-blank but digit-free number: a numbered printing, no skip.
    expect(
      listingMismatchReason({
        title: "Psychic Energy 2017 Unnumbered Wave Foil Reverse Holo",
        cardName: "Psychic Energy (2017 Unnumbered) (Wave Foil)",
        cardSet: "Deck Exclusives",
        cardNumber: "P/E",
        isSealed: false,
      }),
    ).toBe("variant_missing");
    // Year-only qualifier.
    expect(
      listingMismatchReason({
        title: "Psychic Energy 2005 EX Emerald",
        cardName: "Psychic Energy (2005)",
        cardSet: "Deck Exclusives",
        cardNumber: null,
        isSealed: true,
      }),
    ).toBe("variant_missing");
  });
});
