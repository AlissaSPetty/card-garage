import { describe, expect, it } from "vitest";
import {
  closestSet, isSecretCard, ownedBySet, ownedCount, pickHeroCards, rarityGroups, setTotal,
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

  it("picks the closest unfinished set", () => {
    const t = (total: number) => ({ total, numberedOnly: true, valueCents: null });
    expect(closestSet(owned, { S: t(10), T: t(2) })).toBe("T");
    expect(closestSet(owned, { S: t(10), T: t(1) })).toBe("S");
    expect(closestSet(owned, { T: t(1) })).toBe("T");
    expect(closestSet(owned, {})).toBeNull();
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

describe("pickHeroCards", () => {
  const cards = Array.from({ length: 10 }, (_, i) => ({
    id: String(i), image_url: "x", tcgplayer_price_cents: i * 100,
  }));
  it("mixes four owned with two missing, in set order", () => {
    const got = pickHeroCards(cards, (id) => Number(id) < 5).map((c) => c.id);
    expect(got).toEqual(["1", "2", "3", "4", "8", "9"]);
  });
  it("fills up from either side", () => {
    expect(pickHeroCards(cards, () => false)).toHaveLength(6);
    expect(pickHeroCards(cards, () => true)).toHaveLength(6);
    expect(pickHeroCards(cards.slice(0, 2), () => true)).toHaveLength(2);
  });
});
