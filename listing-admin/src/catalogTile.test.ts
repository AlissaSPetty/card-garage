import { describe, expect, it } from "vitest";
import {
  retailStoreLabel,
  stripSetCodePrefix,
  formatCardNumberDisplay,
  stripTrailingCardNumber,
  fmtTcgplayerDelta,
  tcgplayerDeltaToneClass,
  isCardOwned,
  cardOwnedTotal,
  ordinal,
  fmtCents,
  compKey,
  tcgcsvPricesForFinish,
  tcgPrimaryCents,
  parseTcgFinishPrices,
} from "./catalogTile";

describe("catalogTile formatters", () => {
  it("retailStoreLabel matches the SQL retailer checks", () => {
    expect(retailStoreLabel("Costco Booster Box")).toBe("Costco");
    expect(retailStoreLabel("Sams Club Bundle")).toBe("Sam's Club");
    expect(retailStoreLabel("Sam's Club Bundle")).toBe("Sam's Club");
    expect(retailStoreLabel("Target Exclusive ETB")).toBe("Target");
    expect(retailStoreLabel("Regular Booster Box")).toBeNull();
    expect(retailStoreLabel(null)).toBeNull();
  });

  it("stripSetCodePrefix drops a leading set code", () => {
    expect(stripSetCodePrefix("ME05: Phantasmal Flames")).toBe("Phantasmal Flames");
    expect(stripSetCodePrefix("Base Set")).toBe("Base Set");
  });

  it("formatCardNumberDisplay normalizes slashes", () => {
    expect(formatCardNumberDisplay("025 / 165")).toBe("025/165");
    expect(formatCardNumberDisplay("TG12")).toBe("TG12");
    expect(formatCardNumberDisplay(null)).toBe("—");
    expect(formatCardNumberDisplay("  ")).toBe("—");
  });

  it("stripTrailingCardNumber removes the trailing number, else no-op", () => {
    expect(stripTrailingCardNumber("Charizard - 025/165", "025/165")).toBe("Charizard");
    expect(stripTrailingCardNumber("Charizard", "025/165")).toBe("Charizard");
    expect(stripTrailingCardNumber("Charizard", null)).toBe("Charizard");
  });

  it("fmtTcgplayerDelta signs the value", () => {
    expect(fmtTcgplayerDelta(150)).toBe("+$1.50");
    expect(fmtTcgplayerDelta(-150)).toBe("$-1.50");
    expect(fmtTcgplayerDelta(null)).toBe("—");
  });

  it("tcgplayerDeltaToneClass picks the tone", () => {
    expect(tcgplayerDeltaToneClass(1)).toBe("tcgplayer-delta-up");
    expect(tcgplayerDeltaToneClass(-1)).toBe("tcgplayer-delta-down");
    expect(tcgplayerDeltaToneClass(0)).toBe("tcgplayer-delta-flat");
    expect(tcgplayerDeltaToneClass(null)).toBe("tcgplayer-delta-na");
  });

  it("isCardOwned / cardOwnedTotal read the qty map", () => {
    const qty = { "c1::Normal": 2, "c1::Holo": 1, "c2::Normal": 0 };
    expect(isCardOwned("c1", qty)).toBe(true);
    expect(isCardOwned("c2", qty)).toBe(false);
    expect(isCardOwned("c1", undefined)).toBe(false);
    expect(cardOwnedTotal("c1", ["Normal", "Holo"], qty)).toBe(3);
    expect(cardOwnedTotal("c2", ["Normal"], qty)).toBe(0);
  });

  it("ordinal handles the teen exceptions", () => {
    expect(ordinal(1)).toBe("1st");
    expect(ordinal(2)).toBe("2nd");
    expect(ordinal(3)).toBe("3rd");
    expect(ordinal(11)).toBe("11th");
    expect(ordinal(12)).toBe("12th");
    expect(ordinal(21)).toBe("21st");
  });

  it("fmtCents and compKey", () => {
    expect(fmtCents(1050)).toBe("$10.50");
    expect(fmtCents(null)).toBe("—");
    expect(compKey("abc", "Normal")).toBe("abc::Normal");
  });

  it("tcgcsvPricesForFinish resolves finish aliases and tcgPrimaryCents falls back", () => {
    const raw = {
      Holofoil: { market_cents: 500, low_cents: 400, high_cents: null, direct_cents: null },
    };
    const d = tcgcsvPricesForFinish(raw, "Holo");
    expect(d?.market_cents).toBe(500);
    expect(tcgcsvPricesForFinish(raw, "Normal")).toBeNull();
    expect(tcgPrimaryCents(d)).toBe(500);
    expect(tcgPrimaryCents({ market_cents: null, low_cents: 400, high_cents: null, direct_cents: null })).toBe(400);
    expect(tcgPrimaryCents(null)).toBeNull();
  });

  it("parseTcgFinishPrices tolerates junk", () => {
    expect(parseTcgFinishPrices(null)).toBeNull();
    expect(parseTcgFinishPrices("x")).toBeNull();
    expect(parseTcgFinishPrices({ market_cents: 1, low_cents: "no", high_cents: 3, direct_cents: null })).toEqual({
      market_cents: 1,
      low_cents: null,
      high_cents: 3,
      direct_cents: null,
    });
  });
});
