import { readFileSync } from "fs";
import { join } from "path";
import {
  parseBrowseItemQty,
  qtyDeltaSaleAttribution,
  qtyPollListingMismatch,
} from "../../supabase/functions/_shared/listing/browse_item_qty";

describe("parseBrowseItemQty", () => {
  it("extracts sold/available quantities and price from a getItem response", () => {
    const result = parseBrowseItemQty({
      itemId: "v1|123456789|0",
      price: { value: "4.99", currency: "USD" },
      estimatedAvailabilities: [{
        estimatedSoldQuantity: 37,
        estimatedAvailableQuantity: 12,
        availabilityThresholdType: "MORE_THAN",
      }],
    });
    expect(result).toEqual({ soldQuantity: 37, availableQuantity: 12, priceCents: 499, title: null });
  });

  it("returns nulls when estimatedAvailabilities is absent", () => {
    const result = parseBrowseItemQty({ itemId: "v1|1|0", price: { value: "10.00" } });
    expect(result).toEqual({ soldQuantity: null, availableQuantity: null, priceCents: 1000, title: null });
  });

  it("returns all nulls for malformed bodies", () => {
    expect(parseBrowseItemQty(null)).toEqual({
      soldQuantity: null,
      availableQuantity: null,
      priceCents: null,
      title: null,
    });
    expect(parseBrowseItemQty("<html>")).toEqual({
      soldQuantity: null,
      availableQuantity: null,
      priceCents: null,
      title: null,
    });
  });

  it("rejects negative or non-numeric quantities and out-of-range prices", () => {
    const result = parseBrowseItemQty({
      price: { value: "-5" },
      estimatedAvailabilities: [{ estimatedSoldQuantity: -1, estimatedAvailableQuantity: "abc" }],
    });
    expect(result).toEqual({ soldQuantity: null, availableQuantity: null, priceCents: null, title: null });
  });

  it("accepts zero sold quantity (new listing baseline)", () => {
    const result = parseBrowseItemQty({
      estimatedAvailabilities: [{ estimatedSoldQuantity: 0 }],
    });
    expect(result.soldQuantity).toBe(0);
  });
});

describe("qtyDeltaSaleAttribution", () => {
  it("attributes at current price with confidence 1.0 when price is unchanged", () => {
    expect(qtyDeltaSaleAttribution(8999, 8999)).toEqual({
      priceCents: 8999,
      confidence: 1.0,
    });
  });

  it("keeps legacy behavior (current price, confidence 1.0) when no previous price exists", () => {
    expect(qtyDeltaSaleAttribution(null, 8999)).toEqual({
      priceCents: 8999,
      confidence: 1.0,
    });
  });

  it("attributes at the midpoint with confidence 0.85 for small drift (<= 10%)", () => {
    // 9000 -> 9500: drift 500/9500 ≈ 5.3%
    expect(qtyDeltaSaleAttribution(9000, 9500)).toEqual({
      priceCents: 9250,
      confidence: 0.85,
    });
  });

  it("attributes at the midpoint with confidence 0.70 for large drift (> 10%)", () => {
    // 10000 -> 7000: drift 3000/10000 = 30% — launch-week repricing
    expect(qtyDeltaSaleAttribution(10000, 7000)).toEqual({
      priceCents: 8500,
      confidence: 0.70,
    });
  });

  it("treats upward and downward drift symmetrically", () => {
    const down = qtyDeltaSaleAttribution(10000, 7000);
    const up = qtyDeltaSaleAttribution(7000, 10000);
    expect(down.priceCents).toBe(up.priceCents);
    expect(down.confidence).toBe(up.confidence);
  });

  it("rounds the midpoint to whole cents", () => {
    // 101 -> 102 midpoint 101.5 → 102
    expect(qtyDeltaSaleAttribution(101, 102).priceCents).toBe(102);
  });
});

describe("getItem title + qtyPollListingMismatch (sold-listing-identity)", () => {
  it("parses the title (trimmed); blank / non-string → null", () => {
    expect(parseBrowseItemQty({ title: "  Gengar ex 090/128  " }).title).toBe("Gengar ex 090/128");
    expect(parseBrowseItemQty({ title: "   " }).title).toBeNull();
    expect(parseBrowseItemQty({ title: 42 }).title).toBeNull();
  });

  it("flags a wrong card, passes the right one; unknown title or card → null (never drops)", () => {
    const card = { name: "Gengar ex", card_set: "SV07: Stellar Crown", card_number: "090/128" };
    expect(qtyPollListingMismatch("Gengar EX 34/119 Phantom Forces", card)).toBe("number_mismatch");
    expect(qtyPollListingMismatch("Gengar ex 090/128 Stellar Crown NM", card)).toBeNull();
    expect(qtyPollListingMismatch(null, card)).toBeNull();
    expect(qtyPollListingMismatch("Gengar EX 34/119", null)).toBeNull();
  });

  it("blank card_number + no rarity judges as sealed (isSealedProduct = !isSingleCard)", () => {
    const sealed = { name: "Pitch Black Half Booster Box", card_set: "ME05: Pitch Black", card_number: null };
    // "36x packs"-style multiples are fine for sealed; a lot is not. (A Half
    // Booster Box is 18 packs — not sized as a 36-pack Booster Box.)
    expect(qtyPollListingMismatch("Pitch Black Half Booster Box - 18 Packs- New & Sealed", sealed)).toBeNull();
    expect(qtyPollListingMismatch("Pitch Black Half Booster Box lot of 3", sealed)).toBe("lot");
  });

  it("passes the card's rarity through (sealed-unit-identity: unit rules are tight-sealed only)", () => {
    const title = "Pokemon Delta Reign Booster Box Case 6 boxes sealed";
    const box = { name: "Delta Reign Booster Box", card_set: "ME06: Delta Reign", card_number: null };
    expect(qtyPollListingMismatch(title, { ...box, rarity: null })).toBe("unit_mismatch");
    // Numberless single (rarity set): no unit rules.
    expect(qtyPollListingMismatch(title, { ...box, rarity: "Promo" })).toBeNull();
  });

  it("reproduces the judged live sample of observed qty_delta titles (bar the step-1 rule fixes)", () => {
    type Obs = {
      name: string; card_set: string; card_number: string | null; rarity: string | null;
      title: string | null; reason: string | null; status: number;
    };
    const rows: Obs[] = JSON.parse(
      readFileSync(join(__dirname, "../fixtures/observedQtyDeltaTitles.json"), "utf8"),
    ).rows;
    expect(rows.length).toBeGreaterThan(100);
    // sealed-unit-identity: tight-sealed titles the unit rule re-judges.
    const UNIT_RESCORED: Record<string, string> = {
      "Pokemon 30th Celebration Tech Sticker Collection SEALED CASE - ME5.5": "unit_mismatch",
      "Pokemon Perfect Order  BUILD AND BATTLE DISPLAY BOX Factory Sealed": "unit_mismatch",
      "Factory Sealed Pokémon 30th Anniversary Celebration Mini Tins Display 10 Pack": "unit_mismatch",
      "Pokémon TCG, 30th Anniversary Celebration Sylveon ex Box - FACTORY SEALED": "unit_mismatch",
      "Pokémon 30th Celebration Tech Sticker Collection + Booster Bundle": "unit_mismatch",
      "Pokemon TCG Build and Battle Box x 3  Phantasmal Flames, Mega Base & Perfect Ord": "unit_mismatch",
    };
    // "Booster Display Box" is the official booster-box name → still passes.
    const delta = rows.find((r) => r.title === "Pokémon TCG: Mega Evolution—Delta Reign Booster Display Box")!;
    expect(delta.name).toBe("Delta Reign Booster Box");
    expect(qtyPollListingMismatch(delta.title, delta)).toBeNull();
    let changed = 0;
    let unitChanged = 0;
    for (const r of rows) {
      const now = qtyPollListingMismatch(r.title, r);
      if (r.card_set === "ME: 30th Celebration Classic Collection" && now !== r.reason) {
        changed++;
        continue; // the Classic Collection row (step 1) intentionally re-judges these
      }
      if (r.title != null && r.title in UNIT_RESCORED) {
        expect(r.reason).toBeNull();
        expect([r.title, now]).toEqual([r.title, UNIT_RESCORED[r.title]]);
        unitChanged++;
        continue;
      }
      expect([r.title, now]).toEqual([r.title, r.reason]);
    }
    // 7 original-set titles → variant_missing (2 of them were "played") + the N stamp title → null.
    expect(changed).toBe(8);
    expect(unitChanged).toBe(Object.keys(UNIT_RESCORED).length);
  });
});
