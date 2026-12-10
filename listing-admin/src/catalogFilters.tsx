// Shared catalog filter/sort primitives — the sort-chip infrastructure, the
// sealed category tabs, and the RPC-row parsers used by both the dashboard's
// filter toolbar (PokemonDashboard.tsx) and the dedicated /search results page
// (SearchPage.tsx). Extracted 2026-08-09 so the two surfaces stay in lockstep
// instead of carrying divergent copies.

import type { CardSortOption, SealedSortOption } from "./pokemonDashboardGridFetch";
import { Select } from "./ui";

// ── Sort descriptors: single source of truth for the Sort chip row and the
// "· sorted by" caption. Chips derive asc/desc values + labels from here;
// the query-side column mapping lives in pokemonDashboardGridFetch.ts.
// `first` is the direction an inactive chip selects on its first click —
// descending reads as "best first" for price, but a card number is read off
// the card and wanted in printed order, so that chip opens ascending.
export type SortChip<T extends string> = {
  key: string;
  label: string;
  asc: T;
  desc: T;
  first?: "asc" | "desc";
};

// Singles only — sealed products have no collector number.
export const SINGLES_SORT_CHIPS: SortChip<CardSortOption>[] = [
  { key: "name", label: "Name", asc: "name_asc", desc: "name_desc" },
  { key: "price", label: "Price", asc: "price_low", desc: "price_high" },
  {
    key: "card_number",
    label: "Card #",
    asc: "card_number_asc",
    desc: "card_number_desc",
    first: "asc",
  },
];

// Release leads, because it is the default and the chip row reads left-to-right
// as "what this grid is doing". **No Name chip, by operator decision
// 2026-07-30:** sealed product names are long, near-identical strings that all
// begin with their set ("Surging Sparks Booster Box", "…Booster Bundle",
// "…Elite Trainer Box"), so alphabetical order is set order with the products
// of a set shuffled — it looks like a grouping and is not one. Release and
// price are the two orders a sealed buyer actually shops in. Removed from
// SealedSortOption entirely rather than just hidden, so nothing can select it.
export const SEALED_SORT_CHIPS: SortChip<SealedSortOption>[] = [
  { key: "release", label: "Release", asc: "release_old", desc: "release_new" },
  { key: "price", label: "Price", asc: "price_low", desc: "price_high" },
];

// The singles grid opens on price-descending within the newest series+set —
// its default VIEW is a narrowed one, unlike sealed's. Named so the reset
// button can tell "the default" from "the user picked this".
export const SINGLES_DEFAULT_SORT: CardSortOption = "price_high";

export function renderSortChip<T extends string>(
  chip: SortChip<T>,
  activeSort: string,
  onSelect: (value: T) => void,
) {
  const isActive = activeSort === chip.asc || activeSort === chip.desc;
  const isAsc = activeSort === chip.asc;
  const nextValue = isActive
    ? isAsc
      ? chip.desc
      : chip.asc
    : chip.first === "asc"
      ? chip.asc
      : chip.desc;
  return (
    <button
      key={chip.key}
      type="button"
      className={`db-chip${isActive ? " db-chip--active" : ""}`}
      onClick={() => onSelect(nextValue)}
    >
      {chip.label}
      {isActive ? (isAsc ? " ↑" : " ↓") : ""}
    </button>
  );
}

// ── Sealed product categories — the six the pokemon_sealed_products_browse
// view computes via sealed_product_category().
export type SealedHotCategory =
  | "single_pack"
  | "booster_bundle"
  | "elite_trainer_box"
  | "booster_box"
  | "collection_tin"
  | "retail_stores";

export const SEALED_CATEGORY_CHIPS: { key: SealedHotCategory; title: string }[] = [
  { key: "single_pack", title: "Single Packs" },
  { key: "booster_bundle", title: "Booster Bundles" },
  { key: "elite_trainer_box", title: "Elite Trainer Boxes" },
  { key: "booster_box", title: "Booster Boxes" },
  { key: "collection_tin", title: "Collection Boxes & Tins" },
  { key: "retail_stores", title: "Retail Stores" },
];

export type SealedHotTab = "all" | SealedHotCategory;

export const SEALED_CATEGORY_TABS: { key: SealedHotTab; title: string }[] = [
  { key: "all", title: "All" },
  ...SEALED_CATEGORY_CHIPS,
];

// ── RPC-row parsers for the Series/Set dropdown options ─────────────────────
type ReleaseSortRow = { name: string; t: number | null };

/** Parses list_distinct_sealed_series() rows into {series,label}, newest-first. */
export function seriesFilterRowsFromRpc(data: unknown): { series: string; label: string }[] {
  if (data == null || !Array.isArray(data)) return [];
  const rows: { series: string; label: string; t: number | null }[] = [];
  for (const item of data) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      const seriesRaw = o.series;
      const displayRaw = o.display_name;
      const dRaw = o.sort_newest;
      if (typeof seriesRaw !== "string" || !seriesRaw.trim()) continue;
      const series = seriesRaw.trim();
      const label =
        typeof displayRaw === "string" && displayRaw.trim()
          ? displayRaw.trim()
          : series;
      let t: number | null = null;
      if (dRaw != null && dRaw !== "") {
        const time = new Date(String(dRaw)).getTime();
        t = Number.isNaN(time) ? null : time;
      }
      rows.push({ series, label, t });
    }
  }
  rows.sort((a, b) => {
    if (a.t == null && b.t == null) return a.series.localeCompare(b.series);
    if (a.t == null) return 1;
    if (b.t == null) return -1;
    if (b.t !== a.t) return b.t - a.t;
    return a.series.localeCompare(b.series);
  });
  return rows.map(({ series, label }) => ({ series, label }));
}

/** Parses list_distinct_sealed_card_sets() rows — set names, newest release first (RPC pre-sorted; order preserved). */
export function sealedSetNamesFromRpc(data: unknown): string[] {
  if (data == null || !Array.isArray(data)) return [];
  const names: string[] = [];
  for (const item of data) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const raw = (item as Record<string, unknown>).card_set;
      if (typeof raw === "string" && raw.trim()) names.push(raw.trim());
    }
  }
  return names;
}

export function pickNewestReleasedName(
  data: unknown,
  nameKey: "series" | "card_set",
): string | null {
  if (data == null || !Array.isArray(data)) return null;
  const now = Date.now();
  let best: { name: string; t: number } | null = null;
  for (const item of data) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const n = o[nameKey];
    const dRaw = o.sort_newest;
    if (typeof n !== "string" || !n.trim()) continue;
    if (dRaw == null || dRaw === "") continue;
    const t = new Date(String(dRaw)).getTime();
    if (Number.isNaN(t) || t > now) continue;
    if (best === null || t > best.t) best = { name: n.trim(), t };
  }
  return best?.name ?? null;
}

export function filterOptionsByReleaseDate(
  data: unknown,
  nameKey: "series" | "card_set",
): string[] {
  if (data == null || !Array.isArray(data)) return [];
  const rows: ReleaseSortRow[] = [];
  for (const item of data) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      const n = o[nameKey];
      const dRaw = o.sort_newest;
      if (typeof n !== "string" || !n.trim()) continue;
      let t: number | null = null;
      if (dRaw != null && dRaw !== "") {
        const time = new Date(String(dRaw)).getTime();
        t = Number.isNaN(time) ? null : time;
      }
      rows.push({ name: n.trim(), t });
    } else if (typeof item === "string" && item.trim()) {
      rows.push({ name: item.trim(), t: null });
    }
  }
  rows.sort((a, b) => {
    if (a.t == null && b.t == null) return a.name.localeCompare(b.name);
    if (a.t == null) return 1;
    if (b.t == null) return -1;
    if (b.t !== a.t) return b.t - a.t;
    return a.name.localeCompare(b.name);
  });
  return rows.map((r) => r.name);
}

// ── Rarity filter (fuzzy search phase 5) ────────────────────────────────────
// Shared so the dashboard toolbar and /search cannot diverge, same reason
// every other primitive in this file is here.
//
// SINGLES ONLY — never rendered in sealed mode. Sealed rows carry blank /
// "Code Card" / "Promo" rarity (`list_pokemon_card_rarities()` excludes them
// by construction), so a sealed rarity filter would be empty or misleading.
//
// A native <Select> over a CLOSED set of 28 catalog values. Multi-select was
// considered and dropped: the filter state is `string[]` because SEARCH
// ROUTING legitimately produces several values at once ("illustration rare" ->
// Illustration Rare + Special Illustration Rare), not because a person needs
// to tick boxes. One shape, two producers — see PokemonCardFilters.

export type CardRarityChoice = { rarity: string; cardCount: number };

export function RarityFilterField({
  options,
  value,
  onChange,
  loading = false,
}: {
  options: readonly CardRarityChoice[];
  /** The full filter value. More than one entry means search routed it. */
  value: readonly string[];
  /** Emits [] for "Any", else exactly one picked value. */
  onChange: (next: string[]) => void;
  loading?: boolean;
}) {
  // A routed multi-value selection has no single <option> to show. Rather than
  // silently render as "Any" — which would contradict the grid AND the rescue
  // notice sitting right above it — the select falls back to a disabled
  // summary option that says what is actually being filtered on.
  const routed = value.length > 1;
  const selectValue = routed ? "__routed__" : (value[0] ?? "");
  return (
    <div className="db-filter-field">
      <div className="db-filter-label">Rarity</div>
      <Select
        value={selectValue}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        aria-label="Rarity"
      >
        {routed && (
          <option value="__routed__" disabled>
            {value.join(", ")}
          </option>
        )}
        <option value="">{loading && options.length === 0 ? "Loading…" : "Any rarity"}</option>
        {options.map((o) => (
          <option key={o.rarity} value={o.rarity}>
            {o.rarity} ({o.cardCount.toLocaleString()})
          </option>
        ))}
      </Select>
    </div>
  );
}
