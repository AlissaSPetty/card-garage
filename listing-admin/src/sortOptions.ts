import type { CardSortOption, SealedSortOption } from "./pokemonDashboardGridFetch";
import type { SortDir, SortOption } from "./ui";

/** Sort chips ("Price ↓") on one side, the stored sort values ("price_high") on the other. */
export type SortKey = "number" | "price" | "name" | "move" | "release";

const VALUES = {
  number: { asc: "card_number_asc", desc: "card_number_desc" },
  price: { asc: "price_low", desc: "price_high" },
  name: { asc: "name_asc", desc: "name_desc" },
  move: { asc: "move_low", desc: "move_high" },
  release: { asc: "release_old", desc: "release_new" },
} as const satisfies Record<SortKey, Record<SortDir, CardSortOption>>;

export const SORTS = {
  number: { value: "number", label: "Card #" },
  price: { value: "price", label: "Price", defaultDir: "desc" },
  name: { value: "name", label: "Name" },
  move: { value: "move", label: "Biggest change", defaultDir: "desc" },
  release: { value: "release", label: "Release", defaultDir: "desc" },
} as const satisfies Record<SortKey, SortOption<SortKey>>;

export function toSortValue(key: SortKey, dir: SortDir): CardSortOption {
  return VALUES[key][dir];
}

export function fromSortValue(
  value: string | null,
  allowed: readonly SortKey[],
  fallback: { key: SortKey; dir: SortDir },
): { key: SortKey; dir: SortDir } {
  for (const key of allowed) {
    if (VALUES[key].asc === value) return { key, dir: "asc" };
    if (VALUES[key].desc === value) return { key, dir: "desc" };
  }
  return fallback;
}

/** Boxes sort by release or price only, and both use the same words as cards. */
export function toBoxSort(key: SortKey, dir: SortDir): SealedSortOption {
  return VALUES[key === "price" ? "price" : "release"][dir];
}
