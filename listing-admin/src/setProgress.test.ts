import { describe, expect, it } from "vitest";
import {
  isSecretCard, ownedBySet, ownedCount, rarityGroups, setTotal,
} from "./setProgress";

const card = (id: string, set: string, number: string | null = "1/10", rarity: string | null = "Rare") => ({
  id, card_set: set, card_number: number, rarity, name: id,
});

describe("set totals", () => {
  it("counts and prices the checklist only", () => {
    const rows = [
      { ...card("a", "S"), tcgplayer_price_cents: 100 },
      { ...card("b", "S", "2/10"), tcgplayer_price_cents: null },
      { ...card("energy", "S", null), tcgplayer_price_cents: 500 },
      { ...card("box", "S", null, null), tcgplayer_price_cents: 9000 },
    ];
    expect(setTotal(rows)).toEqual({ total: 2, numberedOnly: true, valueCents: 100 });
  });

  it("has no value when nothing has a price", () => {
    expect(setTotal([{ ...card("a", "S"), tcgplayer_price_cents: null }]).valueCents).toBeNull();
  });
});

describe("progress", () => {
  const owned = ownedBySet([
    card("a", "S"), card("a", "S"), card("energy", "S", null), card("box", "S", null, null), card("x", "T"),
  ]);

  it("counts each card once, boxes apart, and leaves extras out of numbered sets", () => {
    expect(owned.get("S")!.boxes.size).toBe(1);
    expect(ownedCount(owned.get("S"), { total: 10, numberedOnly: true, valueCents: null })).toBe(1);
    expect(ownedCount(owned.get("S"), { total: 10, numberedOnly: false, valueCents: null })).toBe(2);
    expect(ownedCount(undefined, { total: 10, numberedOnly: true, valueCents: null })).toBe(0);
  });
});

describe("one set", () => {
  it("knows secret cards", () => {
    expect(isSecretCard("138/103")).toBe(true);
    expect(isSecretCard("103/103")).toBe(false);
    expect(isSecretCard("TG01/TG30")).toBe(false);
    expect(isSecretCard("092")).toBe(false);
    expect(isSecretCard(null)).toBe(false);
  });

  it("groups every card by rarity", () => {
    const cards = [card("a", "S"), card("b", "S", "2", "Common"), card("c", "S", "3", "Pikachu Rare")];
    const groups = rarityGroups(cards, (id) => id === "a");
    expect(groups).toEqual([
      { label: "Rares", owned: 1, total: 1 },
      { label: "Commons and uncommons", owned: 0, total: 1 },
      { label: "Everything else", owned: 0, total: 1 },
    ]);
  });
});
