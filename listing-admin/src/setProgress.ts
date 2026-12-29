import { hasCardNumber, isSingleCard, setChecklistRows, type CatalogKindRow } from "./catalogKind";

/** "What does one of every card cost?" and "how far along am I?", as pure functions. */

export type OwnedRow = CatalogKindRow & { id: string; card_set: string | null };

export type OwnedInSet = {
  /** Every different card owned from the set. */
  cards: ReadonlySet<string>;
  /** The numbered ones: what counts in a set that has numbered cards. */
  numbered: ReadonlySet<string>;
  boxes: ReadonlySet<string>;
};

export function ownedBySet(rows: readonly OwnedRow[]): Map<string, OwnedInSet> {
  const out = new Map<string, { cards: Set<string>; numbered: Set<string>; boxes: Set<string> }>();
  for (const row of rows) {
    if (!row.card_set) continue;
    let entry = out.get(row.card_set);
    if (!entry) out.set(row.card_set, (entry = { cards: new Set(), numbered: new Set(), boxes: new Set() }));
    if (!isSingleCard(row)) entry.boxes.add(row.id);
    else {
      entry.cards.add(row.id);
      if (hasCardNumber(row)) entry.numbered.add(row.id);
    }
  }
  return out;
}

/** One set's checklist: its size, and the price of one of every card (null when none has a price). */
export type SetTotal = { total: number; numberedOnly: boolean; valueCents: number | null };

type PricedRow = CatalogKindRow & { tcgplayer_price_cents: number | null };

export function setTotal(rows: readonly PricedRow[]): SetTotal {
  const list = setChecklistRows(rows);
  const priced = list.filter((r) => r.tcgplayer_price_cents != null);
  return {
    total: list.length,
    numberedOnly: list.some(hasCardNumber),
    valueCents: priced.length ? priced.reduce((sum, r) => sum + r.tcgplayer_price_cents!, 0) : null,
  };
}

/** Same rule for both halves of "42 of 120": an unnumbered extra never counts in a numbered set. */
export function ownedCount(owned: OwnedInSet | undefined, total: SetTotal): number {
  if (!owned) return 0;
  return (total.numberedOnly ? owned.numbered : owned.cards).size;
}

/** Numbered past the printed set size: "138/103". */
export function isSecretCard(cardNumber: string | null | undefined): boolean {
  const m = /^\D*(\d+)\D*\/\D*(\d+)/.exec(cardNumber ?? "");
  return m != null && Number(m[1]) > Number(m[2]);
}

export type RarityGroup = { label: string; owned: number; total: number };

const RARITY_GROUPS: { label: string; rarities: ReadonlySet<string> }[] = [
  {
    label: "Illustration and special rares",
    rarities: new Set(["Special Illustration Rare", "Illustration Rare", "Hyper Rare"]),
  },
  { label: "Ultra rares", rarities: new Set(["Ultra Rare", "Double Rare", "Shiny Ultra Rare"]) },
  {
    label: "Rares",
    rarities: new Set([
      "Rare", "Holo Rare", "Secret Rare", "Shiny Holo Rare", "Shiny Rare", "ACE SPEC Rare",
      "Amazing Rare", "Rainbow Rare", "Rare BREAK", "Rare Ace", "Radiant Rare", "Prism Rare",
      "Classic Collection",
    ]),
  },
  { label: "Commons and uncommons", rarities: new Set(["Common", "Uncommon"]) },
];

/** The groups add up to the whole set: anything unusual lands in "Everything else". */
export function rarityGroups(
  cards: readonly { id: string; rarity: string | null }[],
  has: (id: string) => boolean,
): RarityGroup[] {
  const groups = RARITY_GROUPS.map((g) => ({ label: g.label, owned: 0, total: 0 }));
  const other: RarityGroup = { label: "Everything else", owned: 0, total: 0 };
  for (const c of cards) {
    const i = RARITY_GROUPS.findIndex((g) => c.rarity != null && g.rarities.has(c.rarity));
    const group = i < 0 ? other : groups[i];
    group.total += 1;
    if (has(c.id)) group.owned += 1;
  }
  return [...groups, other].filter((g) => g.total > 0);
}
