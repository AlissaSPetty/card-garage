import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyThemeToDocument, type Theme } from "./theme";
import { collectionStepperFinishes, primaryPriceCentsForFinish, type TcgFinish } from "./tcgFinishScope";
import {
  fetchListingCatalogStatus,
  LISTING_CATALOG_STATUS_QUERY_KEY,
  type CatalogStatusRow,
} from "./listingCatalogStatus";
import {
  POKEMON_CARDS_PAGE_SIZE,
  EMPTY_POKEMON_CARD_FILTERS,
  fetchPokemonDashboardGrid,
  isUnfilteredGridQuery,
  usesSearchRelevanceOrder,
  fetchSealedDashboardGrid,
  fetchSetValueRankIds,
  SEALED_PRODUCTS_PAGE_SIZE,
  type PokemonCardImageRow,
  type PokemonCardFilters,
  type DashboardGridQueryResult,
  type CardSortOption,
  type SealedSortOption,
  type TrendFilterOption,
  type OwnedFilterOption,
} from "./pokemonDashboardGridFetch";
import { supabase, supabaseAnonKey, supabaseUrl } from "./supabaseClient";
import {
  fetchSeriesGroups,
  seriesGroupsByTier,
  seriesValuesForGroup,
  setLabelForGroup,
  type SeriesGroup,
} from "./seriesGroups";
import { takeEarlyDefaultFilters } from "./earlyDefaultFilters";
import { describeCardSearch, parseCardSearchQuery } from "./cardSearchQuery";
import { logZeroResultSearch } from "./searchTelemetry";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import CardImage from "./CardImage";
import { msrpComparison } from "./msrpComparison";
// Lazy: keeps papaparse (and the modal) out of the entry chunk — fetched on first
// "Import CSV" open, which is signed-in-only.
const CollectionCsvImportModal = lazy(() => import("./CollectionCsvImportModal"));
import {
  soldCompFlaggedForFinish,
  SOLD_COMP_FLAGGED_TITLE,
  soldSourceMeta,
  soldStaleness,
  soldTrustFor,
} from "./soldCompSource";
import SoldTrustMeter from "./SoldTrustMeter";
import { ebaySoldSearchUrl } from "./ebaySoldSearchUrl";
import { useIsOperator } from "./useIsOperator";
import { useSignInRedirect } from "./authRedirect";
import { useSignInPrompt } from "./SignInPrompt";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { tierAllowsGradedPrices } from "./tierConfig";
import { GRADED_SUMMARY_SELECT, gradedDisplayPriceCents, type GradedSummaryRow } from "./gradedSummaries";
import { combineUnitValueCents } from "./usePortfolioValuation";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";

type MarketSoldCompRow = {
  id: string;
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  sample_size: number;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
};

// Includes last_verified_empty_at so hover-prefetched rows (cache key
// ["card-detail-sold-comps", id]) carry every field CardDetailPage renders.
const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at";

const MAX_DASHBOARD_PAGES_UNFILTERED = 50;

const SET_VALUE_RANK_MIN_CENTS = 100;
const SHOW_REFRESH_CATALOG_BUTTON = false;

// Text search inputs (name / card #) debounce before the grid query fires —
// the query is `enabled`-gated until the debounced copy catches up, so a
// keystroke burst costs ONE trgm ilike query instead of one per key (each of
// which previously ran to completion server-side against ~250k rows).
const SEARCH_DEBOUNCE_MS = 300;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

// ── Sort descriptors: single source of truth for the Sort chip row and the
// "· sorted by" caption. Chips derive asc/desc values + labels from here;
// the query-side column mapping lives in pokemonDashboardGridFetch.ts.
type SortChip<T extends string> = { key: string; label: string; asc: T; desc: T };

const SHARED_SORT_CHIPS: SortChip<CardSortOption & SealedSortOption>[] = [
  { key: "name", label: "Name", asc: "name_asc", desc: "name_desc" },
  { key: "price", label: "Price", asc: "price_low", desc: "price_high" },
];

const SEALED_SORT_CHIPS: SortChip<SealedSortOption>[] = [
  ...SHARED_SORT_CHIPS,
  { key: "release", label: "Release", asc: "release_old", desc: "release_new" },
];

// Sealed products are shopped newest-first (a just-released set is the thing
// buyers/sellers care about), so the sealed grid defaults to release date
// descending rather than name. Also the cheapest sealed sort: release_new
// matches the sealed indexes' (set_release_date DESC NULLS LAST, name, id)
// scan direction, so it walks the index instead of sorting in memory.
// This is the value "Reset all filters & sort" returns to.
const SEALED_DEFAULT_SORT: SealedSortOption = "release_new";

// Exhaustive over both sort unions — adding a sort value without a caption
// is a compile error.
const SORT_LABELS: Record<CardSortOption | SealedSortOption, string> = {
  card_number: "set number",
  relevance: "best match — newest set first",
  name_asc: "name A → Z",
  name_desc: "name Z → A",
  price_low: "price low → high",
  price_high: "price high → low",
  release_new: "release newest → oldest",
  release_old: "release oldest → newest",
};

function renderSortChip<T extends string>(
  chip: SortChip<T>,
  activeSort: string,
  onSelect: (value: T) => void,
) {
  const isActive = activeSort === chip.asc || activeSort === chip.desc;
  const isAsc = activeSort === chip.asc;
  const nextValue = isActive ? (isAsc ? chip.desc : chip.asc) : chip.desc;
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

type ReleaseSortRow = { name: string; t: number | null };

function seriesFilterRowsFromRpc(data: unknown): { series: string; label: string }[] {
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
function sealedSetNamesFromRpc(data: unknown): string[] {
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

function pickNewestReleasedName(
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

function filterOptionsByReleaseDate(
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

// Mirrors the retailer checks in public.sealed_product_category() (SQL) —
// products get the DB "retail_stores" category from the same store names,
// but the category alone doesn't say *which* store. Tile names get
// truncated in the grid, so callers show this as a badge to disambiguate.
function retailStoreLabel(name: string | null | undefined): string | null {
  if (!name) return null;
  if (/\bcostco\b/i.test(name)) return "Costco";
  if (/sam'?s club/i.test(name)) return "Sam's Club";
  if (/\btarget exclusive\b/i.test(name)) return "Target";
  return null;
}

/** "ME05: Phantasmal Flames" -> "Phantasmal Flames" — grid tiles read the
 *  set code as noise (same rule as CardDetailPage/SetCompletionPage). */
function stripSetCodePrefix(name: string): string {
  return name.replace(/^[A-Za-z0-9]{2,6}:\s+/, "");
}

function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}

/** TCGplayer card names usually end "… - 025/165". The tile renders the number
 *  as its own non-truncating element, so strip it from the name — the name's
 *  ellipsis then eats the name, never the number. No-op when the name doesn't
 *  end with the card's own number. */
function stripTrailingCardNumber(name: string, cardNumber: string | null | undefined): string {
  const num = cardNumber?.trim();
  if (!num) return name;
  const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = name.replace(new RegExp(`\\s*[-–—]\\s*${esc}\\s*$`), "");
  return stripped || name;
}

function fmtTcgplayerDelta(cents: number | null): string {
  if (cents == null) return "—";
  const sign = cents > 0 ? "+" : "";
  return `${sign}$${(cents / 100).toFixed(2)}`;
}

function tcgplayerDeltaToneClass(cents: number | null): string {
  if (cents == null) return "tcgplayer-delta-na";
  if (cents > 0) return "tcgplayer-delta-up";
  if (cents < 0) return "tcgplayer-delta-down";
  return "tcgplayer-delta-flat";
}

function isCardOwned(cardId: string, quantities: Record<string, number> | undefined): boolean {
  if (!quantities) return false;
  const prefix = `${cardId}::`;
  return Object.keys(quantities).some((k) => k.startsWith(prefix) && quantities[k] > 0);
}

function cardOwnedTotal(cardId: string, finishes: TcgFinish[], quantities: Record<string, number> | undefined): number {
  if (!quantities) return 0;
  return finishes.reduce((s, f) => s + (quantities[collectionKey(cardId, f)] ?? 0), 0);
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

function formatIngestDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function compKey(pokemonId: string, cardType: string): string {
  return `${pokemonId}::${cardType}`;
}

/** Outbound eBay sold-search control for grid tiles. A <button> (window.open),
 *  not an <a> — every call site sits inside the tile's <Link>, and a nested
 *  anchor is invalid HTML that React flags as a hydration hazard. */
function EbaySoldSearchButton({ card }: { card: PokemonCardImageRow }) {
  const url = ebaySoldSearchUrl(card);
  if (!url) return null;
  return (
    <button
      type="button"
      className="db-sold-ebay-link"
      title="Search sold listings on eBay"
      aria-label={`Search sold eBay listings for ${card.name}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(url, "_blank", "noopener,noreferrer");
      }}
    >
      ↗
    </button>
  );
}

type TcgFinishPrices = {
  market_cents: number | null;
  low_cents: number | null;
  high_cents: number | null;
  direct_cents: number | null;
};

function parseTcgFinishPrices(v: unknown): TcgFinishPrices | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => {
    const x = o[k];
    return typeof x === "number" && Number.isFinite(x) ? x : null;
  };
  return {
    market_cents: n("market_cents"),
    low_cents: n("low_cents"),
    high_cents: n("high_cents"),
    direct_cents: n("direct_cents"),
  };
}

function tcgcsvPricesForFinish(
  raw: Record<string, unknown> | null | undefined,
  finish: TcgFinish,
): TcgFinishPrices | null {
  if (!raw) return null;
  const tryKeys: Record<TcgFinish, string[]> = {
    Normal: ["Normal", "normal"],
    Holo: ["Holofoil", "Holo", "holofoil"],
    "Reverse Holo": ["Reverse Holofoil", "Reverse Holo", "reverse holofoil"],
  };
  for (const key of tryKeys[finish]) {
    const d = parseTcgFinishPrices(raw[key]);
    if (
      d &&
      (d.market_cents != null ||
        d.low_cents != null ||
        d.high_cents != null ||
        d.direct_cents != null)
    ) {
      return d;
    }
  }
  return null;
}

function tcgPrimaryCents(d: TcgFinishPrices | null): number | null {
  if (!d) return null;
  return d.market_cents ?? d.low_cents ?? d.direct_cents ?? null;
}

function tcgDeltaCentsForFinish(
  row: PokemonCardImageRow,
  finish: TcgFinish,
): number | null {
  switch (finish) {
    case "Normal":
      return row.tcgplayer_delta_normal_cents;
    case "Holo":
      return row.tcgplayer_delta_holo_cents;
    case "Reverse Holo":
      return row.tcgplayer_delta_reverse_holo_cents;
    default:
      return null;
  }
}


type PokemonIngestResponse = {
  ok?: boolean;
  partial?: boolean;
  done?: boolean;
  nextStartGroupIndex?: number | null;
  rowsUpserted?: number;
  startGroupIndex?: number;
  endGroupIndex?: number;
  totalGroups?: number;
  errors?: string[];
};


type SealedHotCategory = "single_pack" | "booster_bundle" | "elite_trainer_box" | "booster_box" | "collection_tin" | "retail_stores";

// Category chip row (Inventory Grid redesign) — same six categories the
// pokemon_sealed_products_browse view computes via sealed_product_category().
const SEALED_CATEGORY_CHIPS: { key: SealedHotCategory; title: string }[] = [
  { key: "single_pack", title: "Single Packs" },
  { key: "booster_bundle", title: "Booster Bundles" },
  { key: "elite_trainer_box", title: "Elite Trainer Boxes" },
  { key: "booster_box", title: "Booster Boxes" },
  { key: "collection_tin", title: "Collection Boxes & Tins" },
  { key: "retail_stores", title: "Retail Stores" },
];

type SealedHotTab = "all" | SealedHotCategory;

const SEALED_CATEGORY_TABS: { key: SealedHotTab; title: string }[] = [
  { key: "all", title: "All" },
  ...SEALED_CATEGORY_CHIPS,
];

// Sealed products have no finish variants — sold/BIN comps already treat
// them as a single 'Normal' row (see CLAUDE.md §3), so collecting them
// reuses that same convention: one quantity per product, card_type 'Normal'.
const SEALED_PRODUCT_CARD_TYPE = "Normal";


export type PokemonDashboardProps = {
  /** null = logged-out visitor (public browsing, 2026-07-16). */
  session: Session | null;
  theme: Theme;
  setTheme: React.Dispatch<React.SetStateAction<Theme>>;
  onSignOut: () => void | Promise<void>;
};

// ── Instant grid load: cached newest-set default filters (2026-07-19) ──────
// The grid query is gated on filtersReady, which used to wait for TWO
// sequential RPCs (list_distinct_pokemon_series → list_distinct_pokemon_
// card_sets_for_series) before the newest-set default could be applied and the
// grid could even START fetching — seconds of dead time on every cold load.
// Since 2026-07-19 (part 4) the cache-less cold path resolves the default in
// ONE RPC (newest_default_grid_filters, migration 20260827000000); on top of
// that we cache the RESOLVED default (newest series + newest released set) in
// localStorage: a returning visit applies it synchronously, so the grid query
// fires immediately and its TanStack key matches the IDB-persisted previous
// result — the grid paints instantly while everything revalidates behind it.
// The RPC still runs and reconciles: if the true newest set changed (new
// release), filters update once and the cache is rewritten.
// NOTE: this is NOT user-filter persistence (deliberately removed 2026-07-18)
// — only the computed newest-set DEFAULT is cached, so the dashboard still
// always opens on the default view.
// v2 (2026-07-29): `series` now holds a series GROUP key, not a raw series
// value. The key bump is load-bearing — a v1 cache would apply "SV" (a raw
// series) as a group key on mount and the grid would open on nothing.
const DEFAULT_FILTERS_CACHE_KEY = "listing-admin-dashboard-default-filters-v2";

/** `series` is a series GROUP key (pokemon_series_group.group_key). */
type CachedDefaultFilters = { series: string; card_set: string };

function readCachedDefaultFilters(): CachedDefaultFilters | null {
  try {
    const raw = localStorage.getItem(DEFAULT_FILTERS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedDefaultFilters> | null;
    if (
      parsed &&
      typeof parsed.series === "string" &&
      parsed.series.trim() &&
      typeof parsed.card_set === "string"
    ) {
      return { series: parsed.series, card_set: parsed.card_set };
    }
  } catch {
    // corrupt cache — fall through to the RPC-resolved default
  }
  return null;
}

function writeCachedDefaultFilters(v: CachedDefaultFilters) {
  try {
    localStorage.setItem(DEFAULT_FILTERS_CACHE_KEY, JSON.stringify(v));
  } catch {
    // quota/private mode — cache is an optimization only
  }
}

export default function PokemonDashboard({
  session,
  theme,
  setTheme,
  onSignOut,
}: PokemonDashboardProps) {
  const queryClient = useQueryClient();
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const sessionUserId = session?.user?.id;
  const { isOperator } = useIsOperator(sessionUserId);
  const redirectToSignIn = useSignInRedirect();
  // Logged-out clicks open an anchored "Sign in →" popover at the control
  // (not a jarring redirect — the link carries ?next= back here). Defined
  // only while logged out, so signed-in behavior stays one-click adjust.
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const csvSignInPrompt = useSignInPrompt("Sign in to import a collection CSV.");
  const stepperRequireAuth = sessionUserId ? undefined : collectionSignInPrompt.open;
  const [error, setError] = useState<string | null>(null);

  // Dashboard layout view — persisted to localStorage
  const [view, setView] = useState<"card" | "compact" | "list">(() => {
    const stored = localStorage.getItem("listing-admin-dashboard-view");
    return stored === "compact" || stored === "list" ? stored : "card";
  });
  useEffect(() => {
    localStorage.setItem("listing-admin-dashboard-view", view);
  }, [view]);

  // Catalog mode — singles vs. sealed products. Deliberately NOT persisted
  // (localStorage/URL): filters reset every time the dashboard is left and
  // returned to, and the mode toggle resets both modes' filters (2026-07-18).
  const [catalogMode, setCatalogMode] = useState<"singles" | "sealed">("singles");

  const [pokemonCardsPage, setPokemonCardsPage] = useState(1);
  // Cached newest-set default (see module header note): when present, apply it
  // synchronously and mark filters ready so the grid query fires on first
  // render instead of waiting for the series/set RPCs.
  const [cachedDefaultFilters] = useState(readCachedDefaultFilters);
  const [pokemonCardFilters, setPokemonCardFilters] = useState<PokemonCardFilters>(() =>
    cachedDefaultFilters
      ? {
          ...EMPTY_POKEMON_CARD_FILTERS,
          series: cachedDefaultFilters.series,
          card_set: cachedDefaultFilters.card_set,
          sort: "price_high",
        }
      : { ...EMPTY_POKEMON_CARD_FILTERS },
  );
  const pokemonCardFiltersRef = useRef(pokemonCardFilters);
  pokemonCardFiltersRef.current = pokemonCardFilters;
  // Search debounce (see SEARCH_DEBOUNCE_MS note): the grid query stays
  // disabled while either text input is ahead of its debounced copy —
  // keepPreviousData keeps the old rows on screen until the settled fetch.
  const debouncedGridName = useDebouncedValue(pokemonCardFilters.name, SEARCH_DEBOUNCE_MS);
  // Much longer than the grid's own debounce, and deliberately so: at 300 ms a
  // typist slower than ~3 chars/sec settles on EVERY PREFIX, and a single
  // "Blastoise 999/165" logged seven rows — six of them prefixes — in a
  // browser run on 2026-07-30. A prefix is only a real failed lookup if the
  // user actually stopped on it and read the empty grid.
  const ZERO_RESULT_LOG_SETTLE_MS = 2000;
  const loggableGridName = useDebouncedValue(pokemonCardFilters.name, ZERO_RESULT_LOG_SETTLE_MS);
  const debouncedGridCardNumber = useDebouncedValue(pokemonCardFilters.card_number, SEARCH_DEBOUNCE_MS);
  const gridSearchSettled =
    debouncedGridName.trim() === pokemonCardFilters.name.trim() &&
    debouncedGridCardNumber.trim() === pokemonCardFilters.card_number.trim();
  const hasAutoSelectedNewestRef = useRef(false);
  const [filtersReady, setFiltersReady] = useState(cachedDefaultFilters !== null);

  const pokemonCardsPageRef = useRef(pokemonCardsPage);
  pokemonCardsPageRef.current = pokemonCardsPage;
  const gridQueryDataRef = useRef<DashboardGridQueryResult | undefined>(undefined);
  const pendingListingCatalogMetaRef = useRef<Partial<CatalogStatusRow> | null>(null);
  const [frozenGridSnapshot, setFrozenGridSnapshot] = useState<DashboardGridQueryResult | null>(null);
  const [pokemonIngestBusy, setPokemonIngestBusy] = useState(false);
  const [pokemonIngestStatus, setPokemonIngestStatus] = useState("");
  const [cardSetOptions, setCardSetOptions] = useState<string[]>([]);
  const [cardSetOptionsLoading, setCardSetOptionsLoading] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const collectionQuantities = useCollectionQuantities(sessionUserId);
  // useQuickAdjustLot with "" as cardId so it works across all cards;
  // onSettled falls back to vars.cardId so the right card's lot cache is refreshed.
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, "");

  // Inventory Grid redesign — chip filters (Owned/Trend/Sort) and bulk
  // selection (Compact/List only, per design).
  const [trendFilter, setTrendFilter] = useState<TrendFilterOption>("all");
  // Sealed grid has no server-side owned filter (unlike singles' pokemonCardFilters.owned) — filtered client-side on the current page.
  const [sealedOwnedFilter, setSealedOwnedFilter] = useState<OwnedFilterOption>("all");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const clearSelected = useCallback(() => setSelected({}), []);
  const selectedCount = useMemo(() => Object.values(selected).filter(Boolean).length, [selected]);
  const { tier: subscriptionTier } = useSubscriptionTier(sessionUserId);

  const ownedCardIds = useMemo(() => {
    const qty = collectionQuantities.data;
    if (!qty) return [];
    const seen = new Set<string>();
    for (const key of Object.keys(qty)) {
      if (qty[key] > 0) seen.add(key.split("::")[0]);
    }
    return Array.from(seen);
  }, [collectionQuantities.data]);

  const [, setCompsTimeTick] = useState(0);

  /**
   * Set-dropdown options for a series GROUP. One RPC per branch since
   * 2026-07-29 — the group's member series are resolved in SQL
   * (list_distinct_pokemon_card_sets_for_series_group), replacing the old
   * three-branch loader: whole-catalog RPC / per-series RPC plus a
   * PARENT_PROMO_SERIES append / a direct pokemon_card_images scan for the
   * virtual SM & XY groups.
   */
  const loadCardSetsForSeriesGroup = useCallback(
    async (groupKey: string): Promise<{ names: string[]; released: string | null } | null> => {
      const t = groupKey.trim();
      setCardSetOptionsLoading(true);
      setCardSetOptions([]);

      const { data, error: e } = t
        ? await supabase.rpc("list_distinct_pokemon_card_sets_for_series_group", {
            p_group_key: t,
          } as never)
        : // No group selected — the Set dropdown offers every set in the catalog.
          await supabase.rpc("list_distinct_pokemon_card_sets");
      if (e) {
        setError(e.message);
        setCardSetOptionsLoading(false);
        return null;
      }
      const names = filterOptionsByReleaseDate(data, "card_set");
      const released = t ? pickNewestReleasedName(data, "card_set") : null;
      setCardSetOptions(names);
      setCardSetOptionsLoading(false);
      return { names, released };
    },
    [],
  );

  const updatePokemonCardFilter = useCallback(
    <K extends keyof PokemonCardFilters>(key: K, value: string) => {
      if (key === "name") {
        // Name search resets series/set — refresh the Set dropdown to the
        // all-sets list (skip when it already holds it).
        if (pokemonCardFiltersRef.current.series.trim()) void loadCardSetsForSeriesGroup("");
        setPokemonCardFilters((prev) => {
          // Search results rank by set recency, so entering a search switches
          // to the relevance sort and clearing it goes back to the grid's
          // price default. Only on the empty↔non-empty TRANSITION: mid-query
          // keystrokes must not stomp a sort the user picked while searching.
          const wasSearching = prev.name.trim() !== "";
          const isSearching = value.trim() !== "";
          const sort =
            wasSearching === isSearching ? prev.sort : isSearching ? "relevance" : "price_high";
          return { ...EMPTY_POKEMON_CARD_FILTERS, sort, name: value };
        });
      } else if (key === "card_set") {
        hasAutoSelectedNewestRef.current = true;
        setPokemonCardFilters((prev) => ({ ...prev, [key]: value, sort: "price_high" }));
      } else if (key === "card_number") {
        // The dedicated Card # field is a lookup too — same sort transition as
        // the search box, or a number-only lookup would still rank by price.
        setPokemonCardFilters((prev) => {
          const wasSearching = prev.card_number.trim() !== "" || prev.name.trim() !== "";
          const isSearching = value.trim() !== "" || prev.name.trim() !== "";
          const sort =
            wasSearching === isSearching ? prev.sort : isSearching ? "relevance" : "price_high";
          return { ...prev, card_number: value, sort };
        });
      } else {
        setPokemonCardFilters((prev) => ({ ...prev, [key]: value }));
      }
      setPokemonCardsPage(1);
    },
    [loadCardSetsForSeriesGroup],
  );

  const updatePokemonSortFilter = useCallback((value: CardSortOption) => {
    setPokemonCardFilters((prev) => ({ ...prev, sort: value }));
    setPokemonCardsPage(1);
  }, []);

  const updatePokemonSeriesFilter = useCallback(
    (value: string) => {
      hasAutoSelectedNewestRef.current = true;
      setPokemonCardFilters((prev) => ({ ...prev, series: value, card_set: "", sort: "price_high" }));
      setPokemonCardsPage(1);
      void loadCardSetsForSeriesGroup(value);
    },
    [loadCardSetsForSeriesGroup],
  );

  // A series with exactly one set has nothing to choose — auto-apply it so
  // the (now read-only) Set field and the grid agree without a manual click.
  useEffect(() => {
    if (cardSetOptionsLoading || cardSetOptions.length !== 1) return;
    const only = cardSetOptions[0];
    if (pokemonCardFilters.card_set === only) return;
    updatePokemonCardFilter("card_set", only);
  }, [cardSetOptions, cardSetOptionsLoading, pokemonCardFilters.card_set, updatePokemonCardFilter]);

  const fetchSoldMarketCompsForIds = useCallback(
    async (ids: string[]): Promise<Record<string, MarketSoldCompRow> | null> => {
      if (ids.length === 0) return {};
      const { data, error: e } = await supabase
        .from("market_sold_comps")
        .select(SOLD_COMP_SELECT)
        .in("pokemon_card_image_id", ids);
      if (e) {
        setError(e.message);
        return null;
      }
      const next: Record<string, MarketSoldCompRow> = {};
      for (const row of (data ?? []) as MarketSoldCompRow[]) {
        const pid = row.pokemon_card_image_id;
        if (!pid) continue;
        next[compKey(pid, row.card_type)] = row;
      }
      return next;
    },
    [],
  );

  const fetchHotMoverCardIds = useCallback(async (): Promise<string[] | null> => {
    const { data, error: e } = await supabase
      .from("dashboard_hot_movers")
      .select("pokemon_card_image_id")
      .order("rank", { ascending: true });
    if (e) return null;
    return (data ?? [])
      .map((r) => {
        const id = (r as { pokemon_card_image_id?: string }).pokemon_card_image_id;
        return typeof id === "string" ? id : null;
      })
      .filter((id): id is string => Boolean(id));
  }, []);

  const ownedCardIdsRef = useRef<string[]>([]);
  ownedCardIdsRef.current = ownedCardIds;

  const gridQueryKeyFor = useCallback(
    (page: number, filters: PokemonCardFilters, ownedIds: string[] = [], hotCardIds: string[] = []) => [
      "pokemon-dashboard-grid",
      page,
      filters,
      filters.owned !== "all" ? ownedIds : [],
      isUnfilteredGridQuery(filters) ? hotCardIds.join(",") : "",
    ] as const,
    [],
  );

  // Catalog/product queries below run for logged-out visitors too — anon RLS
  // read access shipped in migration 20260810000000 (public browsing). Only
  // per-user queries keep a sessionUserId gate.
  const catalogStatusQuery = useQuery({
    queryKey: LISTING_CATALOG_STATUS_QUERY_KEY,
    refetchOnWindowFocus: false,
    queryFn: fetchListingCatalogStatus,
  });

  const catalogGeneration = catalogStatusQuery.data?.generation ?? null;
  const ingestRunning = catalogStatusQuery.data?.ingest_running ?? false;

  // Series GROUPS (2026-07-29) — one row per display group, pre-split into the
  // two dropdowns by tier. Replaces the old list_distinct_pokemon_series query
  // plus the client-side re-grouping that injected virtual "Sun and Moon"/"XY"
  // entries and hid the three subsumed promo series; that grouping now lives in
  // pokemon_series_group (see seriesGroups.ts).
  const seriesGroupsQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-groups"],
    staleTime: 1000 * 60 * 30,
    queryFn: fetchSeriesGroups,
  });

  const seriesGroups = useMemo<SeriesGroup[]>(() => seriesGroupsQuery.data ?? [], [seriesGroupsQuery.data]);
  const mainSeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "main"), [seriesGroups]);
  const secondarySeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "secondary"), [seriesGroups]);
  const selectedSeriesGroupKey = pokemonCardFilters.series.trim();
  const selectedSeriesValues = useMemo(
    () => seriesValuesForGroup(seriesGroups, selectedSeriesGroupKey),
    [seriesGroups, selectedSeriesGroupKey],
  );
  // One filter, two selects: whichever list doesn't hold the active pick shows
  // its placeholder. Computed rather than left to the browser's "value matches
  // no option" behaviour, which differs across engines.
  const mainGroupSelectValue = mainSeriesGroups.some((g) => g.groupKey === selectedSeriesGroupKey)
    ? selectedSeriesGroupKey
    : "";
  const secondaryGroupSelectValue = secondarySeriesGroups.some(
    (g) => g.groupKey === selectedSeriesGroupKey,
  )
    ? selectedSeriesGroupKey
    : "";

  const pokemonFilterBootstrapped = seriesGroupsQuery.isFetched;

  const resetToDefaultFilters = useCallback(async () => {
    // Trend is a client-side chip outside pokemonCardFilters — reset it here
    // too so "Clear" really returns the grid to its default view.
    setTrendFilter("all");
    // Newest MAIN group (the list is newest-first) — never a promo collection,
    // whose max release date is perpetually today.
    if (mainSeriesGroups.length === 0) return;
    const newestSeries = mainSeriesGroups[0]!.groupKey;
    const result = await loadCardSetsForSeriesGroup(newestSeries);
    const newestSet = result?.released ?? result?.names[0] ?? "";
    writeCachedDefaultFilters({ series: newestSeries, card_set: newestSet });
    setPokemonCardFilters((prev) => ({
      ...prev,
      name: "",
      card_number: "",
      series: newestSeries,
      card_set: newestSet,
      sort: "price_high",
      owned: "all",
    }));
    setPokemonCardsPage(1);
  }, [mainSeriesGroups, loadCardSetsForSeriesGroup]);

  // ── Default-filter resolution: ONE round trip (2026-07-19 follow-up) ──────
  // newest_default_grid_group_filters() (migration 20260929000000, the
  // group-aware twin of newest_default_grid_filters()) returns the newest
  // main-tier series GROUP + its newest released set in one RPC, replacing the
  // sequential list_distinct_pokemon_series → list_distinct_pokemon_card_
  // sets_for_series chain that used to gate filtersReady (and therefore the
  // grid query) on a cache-less cold load. The dropdown-option RPCs still run,
  // but off the grid's critical path. If the RPC errors (e.g. this frontend
  // deployed before the migration was pushed), the legacy two-RPC effect
  // below takes over.
  const [defaultFilterRpcFailed, setDefaultFilterRpcFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Prefer the early-boot fetch started by index.html's inline script
      // (overlaps the RPC with JS boot); null on any failure → normal RPC.
      let data: unknown = await takeEarlyDefaultFilters();
      if (data == null) {
        const res = await supabase.rpc("newest_default_grid_group_filters");
        if (cancelled) return;
        if (res.error) {
          setDefaultFilterRpcFailed(true);
          return;
        }
        data = res.data;
      }
      if (cancelled) return;
      const row = Array.isArray(data)
        ? (data[0] as { series_group?: unknown; card_set?: unknown } | undefined)
        : undefined;
      const newestSeries =
        typeof row?.series_group === "string" ? row.series_group.trim() : "";
      const newestSet = typeof row?.card_set === "string" ? row.card_set.trim() : "";
      if (!newestSeries) {
        // Empty catalog — nothing to default to; unblock the grid query.
        setFiltersReady(true);
        return;
      }
      if (hasAutoSelectedNewestRef.current) {
        // User already picked a series/set before the RPC returned.
        setFiltersReady(true);
        return;
      }
      hasAutoSelectedNewestRef.current = true;
      writeCachedDefaultFilters({ series: newestSeries, card_set: newestSet });
      // Reconcile with the cache-applied default: only touch filters (and
      // trigger a grid refetch) when the freshly-resolved newest set actually
      // differs from what the cache already applied at mount.
      if (
        cachedDefaultFilters?.series !== newestSeries ||
        cachedDefaultFilters?.card_set !== newestSet
      ) {
        setPokemonCardFilters((prev) => ({
          ...prev,
          series: newestSeries,
          card_set: newestSet,
          sort: "price_high",
        }));
        setPokemonCardsPage(1);
      }
      setFiltersReady(true);
      // Populate the Set dropdown for the default series (options only —
      // this no longer gates the grid).
      void loadCardSetsForSeriesGroup(newestSeries);
    })();
    return () => {
      cancelled = true;
    };
  }, [cachedDefaultFilters, loadCardSetsForSeriesGroup]);

  // Legacy fallback — runs only when the single-RPC path above failed (e.g.
  // this frontend deployed before migration 20260929000000 was pushed).
  // Resolves the default from the group list instead, which costs the
  // sequential round trip the RPC exists to avoid.
  useEffect(() => {
    if (!defaultFilterRpcFailed) return;
    if (mainSeriesGroups.length === 0) {
      if (pokemonFilterBootstrapped) setFiltersReady(true);
      return;
    }
    void loadCardSetsForSeriesGroup(mainSeriesGroups[0]!.groupKey).then((result) => {
      if (hasAutoSelectedNewestRef.current) {
        setFiltersReady(true);
        return;
      }
      hasAutoSelectedNewestRef.current = true;
      const newestSeries = mainSeriesGroups[0]!.groupKey;
      const newestSet = result?.released ?? result?.names[0] ?? "";
      writeCachedDefaultFilters({ series: newestSeries, card_set: newestSet });
      // Reconcile with the cache-applied default: only touch filters (and
      // trigger a grid refetch) when the freshly-resolved newest set actually
      // differs from what the cache already applied at mount.
      if (
        cachedDefaultFilters?.series !== newestSeries ||
        cachedDefaultFilters?.card_set !== newestSet
      ) {
        setPokemonCardFilters((prev) => ({
          ...prev,
          series: newestSeries,
          card_set: newestSet,
          sort: "price_high",
        }));
        setPokemonCardsPage(1);
      }
      setFiltersReady(true);
    });
  }, [defaultFilterRpcFailed, mainSeriesGroups, loadCardSetsForSeriesGroup, pokemonFilterBootstrapped, cachedDefaultFilters]);

  const hotIdsQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-ids"],
    queryFn: async () => (await fetchHotMoverCardIds()) ?? [],
    staleTime: 1000 * 60 * 5,
  });

  const hotIds = hotIdsQuery.data ?? [];

  const hotCardsQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-cards-v2", hotIds.join(",")],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("pokemon_card_images")
        .select("id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, card_set, series, rarity, card_number, updated_at")
        .in("id", hotIds);
      if (e) throw e;
      const rows = (data ?? []) as PokemonCardImageRow[];
      const rankMap = new Map(hotIds.map((id, i) => [id, i]));
      return rows.slice().sort((a, b) => (rankMap.get(a.id) ?? 99) - (rankMap.get(b.id) ?? 99));
    },
  });

  const hotDeltasQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-deltas"],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("dashboard_hot_movers")
        .select("pokemon_card_image_id, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign");
      if (e) throw e;
      const map: Record<string, { deltaCents: number | null; deltaSign: number | null }> = {};
      for (const r of (data ?? []) as { pokemon_card_image_id: string; tcgplayer_card_max_abs_price_delta_cents: number | null; tcgplayer_card_price_delta_sign: number | null }[]) {
        map[r.pokemon_card_image_id] = {
          deltaCents: r.tcgplayer_card_max_abs_price_delta_cents,
          deltaSign: r.tcgplayer_card_price_delta_sign,
        };
      }
      return map;
    },
  });

  const hotSoldCompsQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-sold-comps", hotIds.join(",")],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("market_sold_comps")
        .select(SOLD_COMP_SELECT)
        .in("pokemon_card_image_id", hotIds);
      if (e) throw e;
      const best: Record<string, MarketSoldCompRow> = {};
      for (const row of (data ?? []) as MarketSoldCompRow[]) {
        const pid = row.pokemon_card_image_id;
        if (!pid) continue;
        const prev = best[pid];
        if (!prev || (row.average_price_cents ?? 0) > (prev.average_price_cents ?? 0)) {
          best[pid] = row;
        }
      }
      return best;
    },
  });

  // Sealed mode (Inventory Grid redesign) — shares the same Cards/Compact/List
  // grid as singles instead of the old tabbed "hot movers per category"
  // carousel. Category chip + name search + Name/Price sort, 25/page.
  const [sealedCategory, setSealedCategory] = useState<SealedHotTab>("all");
  const [sealedName, setSealedName] = useState("");
  // Series/Set dropdowns — one-way scoping (2026-07-25): the selected series
  // scopes the Set options (and clears the chosen set), but a chosen set
  // NEVER scopes the Series options.
  const [sealedSeries, setSealedSeries] = useState("");
  const [sealedSet, setSealedSet] = useState("");
  const [sealedSort, setSealedSort] = useState<SealedSortOption>(SEALED_DEFAULT_SORT);
  const [sealedPage, setSealedPage] = useState(1);
  const debouncedSealedName = useDebouncedValue(sealedName, SEARCH_DEBOUNCE_MS);
  const sealedSearchSettled = debouncedSealedName.trim() === sealedName.trim();

  // Switching the Singles/Sealed tab resets BOTH modes' filters to their
  // defaults (2026-07-18 decision — no filter state survives a tab switch).
  const switchCatalogMode = useCallback(
    (mode: "singles" | "sealed") => {
      if (mode === catalogMode) return;
      setCatalogMode(mode);
      clearSelected();
      setTrendFilter("all");
      setSealedCategory("all");
      setSealedName("");
      setSealedSeries("");
      setSealedSet("");
      setSealedSort(SEALED_DEFAULT_SORT);
      setSealedPage(1);
      setSealedOwnedFilter("all");
      void resetToDefaultFilters();
    },
    [catalogMode, clearSelected, resetToDefaultFilters],
  );

  // "Reset all filters & sort". Unlike singles — whose default view is the
  // newest series+set, not an empty filter set — sealed has no default
  // selection, so resetting means every filter back to its initial value plus
  // the sort back to SEALED_DEFAULT_SORT. Includes the shared Owned chip,
  // which lives outside the sealed filter state but visibly filters the grid.
  // (Trend is singles-only, so it is neither counted nor reset here.)
  // Counted, not just boolean: the badge on the Reset button is what tells the
  // user how much is currently narrowing the grid (filters set outside the
  // visible toolbar row — the chips — are easy to forget).
  const sealedActiveFilterCount =
    (sealedCategory !== "all" ? 1 : 0) +
    (sealedName.trim() !== "" ? 1 : 0) +
    (sealedSeries !== "" ? 1 : 0) +
    (sealedSet !== "" ? 1 : 0) +
    (sealedSort !== SEALED_DEFAULT_SORT ? 1 : 0) +
    (sealedOwnedFilter !== "all" ? 1 : 0);
  const sealedFiltersActive = sealedActiveFilterCount > 0;

  const clearSealedFilters = useCallback(() => {
    setSealedCategory("all");
    setSealedName("");
    setSealedSeries("");
    setSealedSet("");
    setSealedSort(SEALED_DEFAULT_SORT);
    setSealedOwnedFilter("all");
    setSealedPage(1);
    clearSelected();
  }, [clearSelected]);

  // Series options — always the FULL sealed series list. Never scoped by the
  // selected set (one-way scoping: series filters set, set never filters
  // series), so the user can always switch series out of a narrow selection.
  const sealedSeriesOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-series-options"],
    staleTime: 1000 * 60 * 30,
    enabled: catalogMode === "sealed",
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_sealed_series");
      if (e) throw e;
      return seriesFilterRowsFromRpc(data);
    },
  });

  // Set options — scoped to the selected series (empty series = every set).
  const sealedSetOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-set-options", sealedSeries.trim()],
    staleTime: 1000 * 60 * 30,
    enabled: catalogMode === "sealed",
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_sealed_card_sets", {
        p_series: sealedSeries.trim(),
      } as never);
      if (e) throw e;
      return sealedSetNamesFromRpc(data);
    },
  });

  const sealedSeriesOptions = sealedSeriesOptionsQuery.data ?? [];
  const sealedSetOptions = sealedSetOptionsQuery.data ?? [];

  const sealedGridQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-grid", sealedCategory, sealedName.trim(), sealedSeries, sealedSet, sealedSort, sealedPage],
    // Gated on sealed mode — previously this fetched on every dashboard mount
    // even while the Singles tab was active (nothing reads it there).
    enabled: catalogMode === "sealed" && sealedSearchSettled,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchSealedDashboardGrid({
        page: sealedPage,
        filters: { name: sealedName, category: sealedCategory, series: sealedSeries, card_set: sealedSet, sort: sealedSort },
        signal,
      }),
  });

  const sealedGridTotal = sealedGridQuery.data?.total ?? 0;
  const sealedGridTotalPages = Math.max(1, Math.ceil(sealedGridTotal / SEALED_PRODUCTS_PAGE_SIZE));
  const sealedPageSafe = Math.min(sealedPage, sealedGridTotalPages);

  const hotIngestDatesQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-ingest-dates"],
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_recent_tcgplayer_ingest_dates" as never);
      if (e) return null;
      const rows = data as { ingest_time: string }[];
      return {
        latest: rows[0]?.ingest_time ?? null,
        previous: rows[1]?.ingest_time ?? null,
      };
    },
  });

  const gridQueryUnfiltered = isUnfilteredGridQuery(pokemonCardFilters);

  // A group filter with no set can only be applied once the group's raw series
  // values are known — without them the query would fall back to matching the
  // group key against the raw column and come back empty. Set-scoped and
  // unfiltered views don't need them (card_set identifies a set on its own), so
  // this never delays the cold load, whose default carries both group and set.
  const seriesValuesResolved =
    !selectedSeriesGroupKey ||
    Boolean(pokemonCardFilters.card_set.trim()) ||
    selectedSeriesValues.length > 0;

  const gridQuery = useQuery({
    queryKey: gridQueryKeyFor(pokemonCardsPage, pokemonCardFilters, ownedCardIds, hotIds),
    enabled:
      filtersReady &&
      gridSearchSettled &&
      seriesValuesResolved &&
      (!gridQueryUnfiltered || hotIdsQuery.isFetched),
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPokemonDashboardGrid({
        page: pokemonCardsPage,
        filters: pokemonCardFilters,
        seriesValues: selectedSeriesValues,
        hotIds,
        ownedCardIds,
        signal,
      }),
  });

  const visibleGridData: DashboardGridQueryResult | undefined =
    frozenGridSnapshot !== null ? frozenGridSnapshot : (gridQuery.data ?? undefined);

  const setValueRankQuery = useQuery({
    queryKey: ["pokemon-dashboard-set-value-ranks", pokemonCardFilters.card_set.trim()],
    enabled: Boolean(pokemonCardFilters.card_set.trim()),
    staleTime: 1000 * 60 * 5,
    queryFn: () => fetchSetValueRankIds({ card_set: pokemonCardFilters.card_set.trim() }),
  });

  const setValueRankById = useMemo(() => {
    const ids = setValueRankQuery.data;
    if (!ids) return null;
    const m = new Map<string, number>();
    ids.forEach((id, i) => m.set(id, i + 1));
    return m;
  }, [setValueRankQuery.data]);
  const setValueRankTotal = setValueRankQuery.data?.length ?? 0;

  // Sold comps cover whichever catalog mode's rows are on screen — singles
  // (visibleGridData) or sealed (sealedGridQuery, keyed 'Normal' per §3).
  const soldCompRows =
    catalogMode === "sealed" ? (sealedGridQuery.data?.rows ?? []) : (visibleGridData?.rows ?? []);
  const soldCompsQuery = useQuery({
    queryKey: [
      "pokemon-dashboard-sold-comps",
      catalogMode,
      catalogGeneration ?? "ungated",
      soldCompRows.map((r) => r.id).join(","),
    ],
    enabled: soldCompRows.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const ids = soldCompRows.map((r) => r.id);
      return (await fetchSoldMarketCompsForIds(ids)) ?? {};
    },
  });

  // PSA 10 price hint per on-screen singles row (grid tile "should I grade
  // this?" signal). Paid-or-operator only — graded_card_sold_summaries RLS
  // returns zero rows for free/anon, so don't even issue the query for them.
  const gradedHintsAllowed = tierAllowsGradedPrices(subscriptionTier) || isOperator;
  const gradedHintIds = catalogMode === "sealed" ? [] : (visibleGridData?.rows ?? []).map((r) => r.id);
  const psa10HintsQuery = useQuery({
    queryKey: ["pokemon-dashboard-psa10-hints", gradedHintIds.join(",")],
    enabled: gradedHintsAllowed && gradedHintIds.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, number>> => {
      const { data, error } = await supabase
        .from("graded_card_sold_summaries")
        .select(`pokemon_card_image_id, ${GRADED_SUMMARY_SELECT}`)
        .eq("grading_company", "PSA")
        .eq("grade", "10")
        .in("pokemon_card_image_id", gradedHintIds);
      if (error) throw error;
      const map: Record<string, number> = {};
      for (const row of (data ?? []) as Array<GradedSummaryRow & { pokemon_card_image_id: string }>) {
        const cents = gradedDisplayPriceCents(row);
        if (cents != null) map[row.pokemon_card_image_id] = cents;
      }
      return map;
    },
  });

  const loadPokemonCards = useCallback(async (_opts?: { silent?: boolean }) => {
    await gridQuery.refetch();
    await soldCompsQuery.refetch();
  }, [gridQuery, soldCompsQuery]);

  const loadPokemonCardsRef = useRef(loadPokemonCards);
  loadPokemonCardsRef.current = loadPokemonCards;
  const ingestRunningRef = useRef(false);

  const prefetchTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prefetchInFlightRef = useRef(0);
  const MAX_PREFETCH_CONCURRENT = 3;
  const PREFETCH_DEBOUNCE_MS = 200;

  const prefetchCardDetail = useCallback(
    (cardId: string) => {
      const existing = prefetchTimersRef.current.get(cardId);
      if (existing != null) clearTimeout(existing);
      const timer = setTimeout(() => {
        prefetchTimersRef.current.delete(cardId);
        if (prefetchInFlightRef.current >= MAX_PREFETCH_CONCURRENT) return;
        prefetchInFlightRef.current++;
        void Promise.all([
          queryClient.prefetchQuery({
            queryKey: ["card-detail-identity", cardId],
            staleTime: 60_000,
            queryFn: async () => {
              const { data } = await supabase
                .from("pokemon_card_images_with_market_activity")
                .select(
                  "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, created_at, updated_at",
                )
                .eq("id", cardId)
                .maybeSingle();
              return data ?? null;
            },
          }),
          queryClient.prefetchQuery({
            queryKey: ["card-detail-sold-comps", cardId],
            staleTime: 60_000,
            queryFn: async () => {
              const { data } = await supabase
                .from("market_sold_comps")
                .select(SOLD_COMP_SELECT)
                .eq("pokemon_card_image_id", cardId);
              return data ?? [];
            },
          }),
        ]).finally(() => {
          prefetchInFlightRef.current = Math.max(0, prefetchInFlightRef.current - 1);
        });
      }, PREFETCH_DEBOUNCE_MS);
      prefetchTimersRef.current.set(cardId, timer);
    },
    [queryClient],
  );

  const cancelPrefetchCardDetail = useCallback((cardId: string) => {
    const existing = prefetchTimersRef.current.get(cardId);
    if (existing != null) {
      clearTimeout(existing);
      prefetchTimersRef.current.delete(cardId);
    }
  }, []);

  const prefetchDashboardQueries = useCallback(async () => {
    await queryClient.prefetchQuery({
      queryKey: ["pokemon-dashboard-hot-ids"],
      queryFn: async () => (await fetchHotMoverCardIds()) ?? [],
      staleTime: 1000 * 60 * 5,
    });
    const currentHotIds =
      queryClient.getQueryData<string[]>(["pokemon-dashboard-hot-ids"]) ?? [];
    await queryClient.prefetchQuery({
      queryKey: gridQueryKeyFor(
        pokemonCardsPageRef.current,
        pokemonCardFiltersRef.current,
        ownedCardIdsRef.current,
        currentHotIds,
      ),
      queryFn: () =>
        fetchPokemonDashboardGrid({
          page: pokemonCardsPageRef.current,
          filters: pokemonCardFiltersRef.current,
          hotIds: currentHotIds,
          ownedCardIds: ownedCardIdsRef.current,
        }),
      staleTime: 1000 * 60 * 5,
    });
  }, [queryClient, fetchHotMoverCardIds, gridQueryKeyFor]);

  useEffect(() => {
    ingestRunningRef.current = ingestRunning;
  }, [ingestRunning]);

  useEffect(() => {
    gridQueryDataRef.current = gridQuery.data;
  }, [gridQuery.data]);

  // While a grid fetch is in flight, gridQuery.data is keepPreviousData
  // placeholder rows — freezing then would pin a STALE snapshot over the
  // incoming results with nothing left to unfreeze it (the "paste into search
  // does nothing until the next keystroke" bug: one filter change, one long
  // fetch, and a market_rss_cards Realtime freeze landing in between).
  const gridQueryFetchingRef = useRef(false);
  useEffect(() => {
    gridQueryFetchingRef.current = gridQuery.isFetching;
  }, [gridQuery.isFetching]);

  useEffect(() => {
    setFrozenGridSnapshot(null);
  }, [pokemonCardsPage, pokemonCardFilters]);

  // Bulk selection is page-scoped: any page/filter/sort/mode change swaps the
  // rows on screen, and a selection of now-hidden rows can't be reviewed or
  // cleared row-by-row — so it resets whenever the visible row set changes.
  useEffect(() => {
    setSelected((prev) => (Object.keys(prev).length > 0 ? {} : prev));
  }, [
    catalogMode,
    pokemonCardsPage,
    pokemonCardFilters,
    trendFilter,
    sealedPage,
    sealedCategory,
    sealedName,
    sealedSeries,
    sealedSet,
    sealedSort,
    sealedOwnedFilter,
  ]);

  // A stale error banner shouldn't outlive the view it came from — clear it
  // when the user navigates to a different page/filter/mode.
  useEffect(() => {
    setError(null);
  }, [catalogMode, pokemonCardsPage, pokemonCardFilters, sealedPage, sealedCategory, sealedName, sealedSeries, sealedSet]);

  useEffect(() => {
    const p = pendingListingCatalogMetaRef.current;
    if (!p) return;
    if (p.generation === undefined && p.ingest_running === undefined) return;
    queryClient.setQueryData<CatalogStatusRow | null>(
      LISTING_CATALOG_STATUS_QUERY_KEY,
      (old) => {
        const base = old ?? { generation: 0, ingest_running: false };
        return {
          generation: typeof p.generation === "number" ? p.generation : base.generation,
          ingest_running:
            typeof p.ingest_running === "boolean" ? p.ingest_running : base.ingest_running,
        };
      },
    );
    pendingListingCatalogMetaRef.current = null;
  }, [pokemonCardsPage, pokemonCardFilters, queryClient]);

  useEffect(() => {
    if (seriesGroupsQuery.error) setError((seriesGroupsQuery.error as Error).message);
  }, [seriesGroupsQuery.error]);

  useEffect(() => {
    const id = window.setInterval(() => setCompsTimeTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (gridQuery.error) setError((gridQuery.error as Error).message);
  }, [gridQuery.error]);

  useEffect(() => {
    if (soldCompsQuery.error) setError((soldCompsQuery.error as Error).message);
  }, [soldCompsQuery.error]);

  const pokemonCards = visibleGridData?.rows ?? [];
  const pokemonCardsTotal = visibleGridData?.total ?? 0;
  // Only the true first paint shows the loading state — refetches (page flips,
  // filter changes, search) keep the previous rows on screen via
  // keepPreviousData (placeholderData makes isPending false once any data
  // exists), matching the sealed grid's behavior. Pagination controls already
  // disable while a fetch is in flight.
  const gridIsLoading = frozenGridSnapshot === null && gridQuery.isPending;
  const catalogAwaitingFirstPaint = gridIsLoading;
  const filterOptionsLoading = seriesGroupsQuery.isPending;

  useEffect(() => {
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (ingestRunningRef.current) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        if (gridQueryFetchingRef.current) return; // fetch in flight — snapshot would be stale placeholder rows
        const snap = gridQueryDataRef.current;
        setFrozenGridSnapshot((prev) => prev ?? snap ?? null);
        void prefetchDashboardQueries();
      }, 2500);
    };
    const ch = supabase
      .channel("market_rss_cards_comps")
      .on("postgres_changes", { event: "*", schema: "public", table: "market_rss_cards" }, schedule)
      .subscribe();
    return () => {
      if (debounce) clearTimeout(debounce);
      void supabase.removeChannel(ch);
    };
  }, [queryClient, prefetchDashboardQueries]);

  // Subscribe ONCE — the handler reads the latest refetch fn through a ref.
  // Depending on the query result object here would tear down and resubscribe
  // the channel on every sold-comp state change (risking missed events in the
  // resubscribe gap and constant websocket churn).
  const soldCompsRefetchRef = useRef(soldCompsQuery.refetch);
  soldCompsRefetchRef.current = soldCompsQuery.refetch;
  useEffect(() => {
    let rafId: number | undefined;
    const pending = new Map<string, MarketSoldCompRow>();
    const flush = () => {
      rafId = undefined;
      if (pending.size === 0) return;
      pending.clear();
      void soldCompsRefetchRef.current();
    };
    const ch = supabase
      .channel("market_sold_comps_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = payload.new as MarketSoldCompRow | null | undefined;
          const pid = row?.pokemon_card_image_id;
          if (!pid || !row?.card_type) {
            // Malformed/partial payload (e.g. DELETE) — just refetch the
            // on-screen comps; the previous intermediate fetch-then-refetch
            // double-read added a wasted query.
            void soldCompsRefetchRef.current();
            return;
          }
          pending.set(compKey(pid, row.card_type), row);
          if (rafId == null) rafId = requestAnimationFrame(flush);
        },
      )
      .subscribe();
    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      void supabase.removeChannel(ch);
    };
  }, []);

  useEffect(() => {
    const ch = supabase
      .channel("listing_catalog_meta_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "listing_catalog_meta" },
        (payload) => {
          const next = payload.new as | { tcgcsv_ingest_running?: boolean; tcgcsv_catalog_generation?: number } | undefined;
          if (!next) return;
          pendingListingCatalogMetaRef.current = {
            ...(pendingListingCatalogMetaRef.current ?? {}),
            ...(typeof next.tcgcsv_catalog_generation === "number" ? { generation: next.tcgcsv_catalog_generation } : {}),
            ...(typeof next.tcgcsv_ingest_running === "boolean" ? { ingest_running: next.tcgcsv_ingest_running } : {}),
          };
          const wasRunning = ingestRunningRef.current;
          if (typeof next.tcgcsv_ingest_running === "boolean") {
            ingestRunningRef.current = next.tcgcsv_ingest_running;
          }
          if (wasRunning && typeof next.tcgcsv_ingest_running === "boolean" && !next.tcgcsv_ingest_running) {
            const snap = gridQueryFetchingRef.current ? null : gridQueryDataRef.current;
            setFrozenGridSnapshot((prev) => prev ?? snap ?? null);
            void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-series-options"] });
            void prefetchDashboardQueries();
          }
        },
      )
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [queryClient, prefetchDashboardQueries]);

  const pokemonFiltersActive = useMemo(
    () =>
      pokemonCardFilters.name.trim() !== "" ||
      pokemonCardFilters.series.trim() !== "" ||
      pokemonCardFilters.card_set.trim() !== "" ||
      pokemonCardFilters.card_number.trim() !== "" ||
      pokemonCardFilters.owned !== "all",
    [pokemonCardFilters],
  );

  const cardSearchHint = useMemo(
    () => describeCardSearch(parseCardSearchQuery(pokemonCardFilters.name)),
    [pokemonCardFilters.name],
  );

  const pokemonCardsTotalPages = useMemo(() => {
    const uncapped = Math.max(1, Math.ceil(pokemonCardsTotal / POKEMON_CARDS_PAGE_SIZE));
    if (pokemonFiltersActive) return uncapped;
    return Math.min(uncapped, MAX_DASHBOARD_PAGES_UNFILTERED);
  }, [pokemonFiltersActive, pokemonCardsTotal]);

  const pokemonCardsPageSafe = Math.min(pokemonCardsPage, pokemonCardsTotalPages);

  const gridHasSettledData = gridQuery.isSuccess && !gridQuery.isPlaceholderData;

  useEffect(() => {
    if (!gridHasSettledData) return;
    setPokemonCardsPage((p) => Math.min(p, pokemonCardsTotalPages));
  }, [pokemonCardsTotalPages, gridHasSettledData]);

  // The relevance sort drops back to the default ordering for a query too short
  // to rank (see usesSearchRelevanceOrder), so the caption must not keep
  // promising "newest set first" when the query didn't take that path.
  const sortLabel =
    pokemonCardFilters.sort === "relevance" && !usesSearchRelevanceOrder(pokemonCardFilters)
      ? "best match"
      : SORT_LABELS[pokemonCardFilters.sort];

  // ── Inventory Grid redesign: unify singles/sealed into one grid render ──
  const isSealedMode = catalogMode === "sealed";

  // A search that found nothing reports itself (migration 20261002000000).
  // Gated on a SETTLED, SUCCESSFUL, non-placeholder result for the debounced
  // query: logging mid-typing would record every prefix of a query that
  // eventually worked, and logging a failed fetch would record a network error
  // as a catalog gap. Both would drown the signal this exists to produce.
  useEffect(() => {
    if (isSealedMode) return;
    if (!gridHasSettledData || !gridSearchSettled) return;
    if (gridQuery.isFetching) return;
    if ((gridQuery.data?.total ?? 0) > 0) return;
    const query = loggableGridName.trim();
    // Only report a query the user has come to rest on, and only when the grid
    // on screen is showing THAT query's (empty) result.
    if (!query || query !== pokemonCardFilters.name.trim()) return;
    void logZeroResultSearch({
      query,
      hadSeriesFilter: pokemonCardFilters.series.trim() !== "",
      hadSetFilter: pokemonCardFilters.card_set.trim() !== "",
      catalogMode: "singles",
    });
  }, [
    isSealedMode,
    gridHasSettledData,
    gridSearchSettled,
    gridQuery.isFetching,
    gridQuery.data?.total,
    loggableGridName,
    pokemonCardFilters.name,
    pokemonCardFilters.series,
    pokemonCardFilters.card_set,
  ]);

  const sealedSortLabel = SORT_LABELS[sealedSort];
  const gridDataDefined = isSealedMode ? sealedGridQuery.data !== undefined : visibleGridData !== undefined;
  const gridLoadingUnified = isSealedMode
    ? sealedGridQuery.isPending || (sealedGridQuery.isFetching && sealedGridQuery.data === undefined)
    : catalogAwaitingFirstPaint;
  const gridSourceRows: PokemonCardImageRow[] = isSealedMode ? (sealedGridQuery.data?.rows ?? []) : pokemonCards;
  const gridTotalRaw = isSealedMode ? sealedGridTotal : pokemonCardsTotal;
  // Owned/Trend chips filter the current page client-side for BOTH modes —
  // the underlying queries are server-paginated, so this narrows what's
  // shown on the page without changing the "N cards" count above it.
  const gridRowsFiltered = gridSourceRows.filter((c) => {
    if (!isSealedMode && trendFilter !== "all") {
      const sign = c.tcgplayer_card_price_delta_sign ?? 0;
      if (trendFilter === "up" && sign <= 0) return false;
      if (trendFilter === "down" && sign >= 0) return false;
    }
    if (isSealedMode && sealedOwnedFilter !== "all") {
      const owned = (collectionQuantities.data?.[collectionKey(c.id, SEALED_PRODUCT_CARD_TYPE)] ?? 0) > 0;
      if (sealedOwnedFilter === "owned" && !owned) return false;
      if (sealedOwnedFilter === "not_owned" && owned) return false;
    }
    return true;
  });
  const gridPageSize = isSealedMode ? SEALED_PRODUCTS_PAGE_SIZE : POKEMON_CARDS_PAGE_SIZE;
  const gridTotalPagesUnified = isSealedMode ? sealedGridTotalPages : pokemonCardsTotalPages;
  const gridPageSafeUnified = isSealedMode ? sealedPageSafe : pokemonCardsPageSafe;
  const gridFetchingUnified = isSealedMode ? sealedGridQuery.isFetching : gridQuery.isFetching;
  const setGridPageUnified = isSealedMode ? setSealedPage : setPokemonCardsPage;

  async function refreshPokemonCatalog() {
    setError(null);
    const { data: { session: s } } = await supabase.auth.getSession();
    if (!s) { setError("Sign in first"); return; }
    const base = supabaseUrl.replace(/\/$/, "");
    const fnUrl = `${base}/functions/v1/pokemon-card-images-ingest`;
    setPokemonIngestBusy(true);
    setPokemonIngestStatus("");
    let startGroupIndex = 0;
    let batch = 0;
    let totalRows = 0;
    const warningNotes: string[] = [];
    try {
      for (;;) {
        batch += 1;
        const res = await fetch(fnUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` },
          body: JSON.stringify({ startGroupIndex }),
        });
        const text = await res.text();
        let parsed: PokemonIngestResponse;
        try { parsed = JSON.parse(text) as PokemonIngestResponse; }
        catch { setError(`Catalog refresh failed (${res.status}). ${text.slice(0, 200)}`); return; }
        if (!res.ok) {
          const msg = parsed.errors?.join("; ") ?? (typeof (parsed as { message?: string }).message === "string" ? (parsed as { message: string }).message : null) ?? `Catalog refresh failed (${res.status})`;
          setError(msg); return;
        }
        if (parsed.partial && parsed.errors?.length) {
          for (const e of parsed.errors) { if (!warningNotes.includes(e)) warningNotes.push(e); }
        }
        totalRows += parsed.rowsUpserted ?? 0;
        setPokemonIngestStatus(`Batch ${batch}: ${parsed.rowsUpserted ?? 0} rows (groups ${parsed.startGroupIndex ?? "?"}–${parsed.endGroupIndex ?? "?"} of ${parsed.totalGroups ?? "?"})…`);
        if (parsed.done === true) break;
        const next = parsed.nextStartGroupIndex;
        if (next == null || next < 0) break;
        startGroupIndex = next;
      }
      const warnSuffix = warningNotes.length > 0 ? ` Some tcgcsv groups reported errors (${warningNotes.length}); details in browser console.` : "";
      if (warningNotes.length > 0) console.warn("[catalog ingest] group warnings:", warningNotes);
      setPokemonIngestStatus(`Finished ${batch} batch(es), ~${totalRows} row upserts. The list updates automatically.${warnSuffix}`);
      setFrozenGridSnapshot(null);
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-series-options"] });
      void queryClient.invalidateQueries({ queryKey: LISTING_CATALOG_STATUS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-grid"] });
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-hot-ids"] });
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-sealed-grid"] });
      void loadCardSetsForSeriesGroup(pokemonCardFiltersRef.current.series);
      void loadPokemonCards();
    } finally {
      setPokemonIngestBusy(false);
    }
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    return <p className="error">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for this app.</p>;
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="app-shell">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header className="app-header">
        <div className="app-header-brand" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 className="app-title">Card Garage</h1>
            <span
              style={{
                fontSize: "0.57rem", fontWeight: 800,
                background: "var(--pk-yellow-400)", color: "var(--neutral-50)",
                padding: "2px 6px", borderRadius: 3, letterSpacing: "0.1em",
              }}
            >
              BETA
            </span>
          </div>
          <p className="app-header-hero-tagline">Skip the estimate. See the trade.</p>
          <p className="app-header-positioning-tagline">Tuned for accuracy, not hype.</p>
        </div>
        <div className="app-header-actions">
          <button
            type="button"
            className="secondary db-csv-import-btn"
            onClick={sessionUserId ? () => setShowCsvImport(true) : csvSignInPrompt.open}
          >
            Import CSV
          </button>
          <Link to="/deals" className="admin-nav-link">Deals</Link>
          <Link to="/collection" className="admin-nav-link">Collection</Link>
          <Link to="/alerts" className="admin-nav-link">Alerts</Link>
          <Link to="/billing" className="admin-nav-link">Billing</Link>
          {isOperator && (
            <Link to="/admin" className="admin-nav-link">Ingest Health</Link>
          )}
          <button
            type="button"
            className="theme-toggle secondary"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
          >
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
          {session ? (
            <p className="app-header-meta">
              Signed in as {session.user.email}{" "}
              <button type="button" className="secondary" onClick={() => void onSignOut()}>
                Sign out
              </button>
            </p>
          ) : (
            <button type="button" className="secondary" onClick={redirectToSignIn}>
              Sign in
            </button>
          )}
        </div>
      </header>

      <section className="section-spaced">

        {/* ── Catalog refresh (hidden by default) ──────────────────────────── */}
        {SHOW_REFRESH_CATALOG_BUTTON && (
          <div className="ingest-actions">
            <button type="button" disabled={pokemonIngestBusy} onClick={() => void refreshPokemonCatalog()}>
              {pokemonIngestBusy ? "Refreshing catalog…" : "Refresh catalog from tcgcsv (TCGPlayer)"}
            </button>
            {pokemonIngestStatus && <p className="ingest-status">{pokemonIngestStatus}</p>}
          </div>
        )}

        {/* ── My Collection Portfolio: Collection Quick View widget ────────── */}
        <CollectionQuickViewWidget userId={sessionUserId} catalogMode={catalogMode} />

        {/* ── Catalog mode toggle: singles vs. sealed products ─────────────── */}
        <div className="db-catalog-mode-row">
          <div className="db-catalog-mode-toggle" role="tablist" aria-label="Catalog type">
            <button
              type="button"
              role="tab"
              aria-selected={catalogMode === "singles"}
              className={catalogMode === "singles" ? "active" : ""}
              onClick={() => switchCatalogMode("singles")}
            >
              Singles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={catalogMode === "sealed"}
              className={catalogMode === "sealed" ? "active" : ""}
              onClick={() => switchCatalogMode("sealed")}
            >
              Sealed Products
            </button>
          </div>
        </div>
        {showCsvImport && sessionUserId && (
          <Suspense fallback={null}>
            <CollectionCsvImportModal
              userId={sessionUserId}
              defaultMode={catalogMode}
              onClose={() => setShowCsvImport(false)}
            />
          </Suspense>
        )}
        {collectionSignInPrompt.element}
        {csvSignInPrompt.element}

        {/* ── Hot 24 ───────────────────────────────────────────────────────── */}
        {catalogMode === "singles" && hotIds.length > 0 && (
          <>
            <section className="hot-movers-section db-hot-section" aria-label="Hot 24 — top price movers">
              <h2 className="hot-movers-heading">
                <span className="db-hot-title">Hot 24</span>
                <span className="db-hot-badge">24H MOVERS</span>
                <span className="hot-movers-subheading">
                  Largest price change between each card&apos;s two most recent TCGplayer updates
                  {hotIngestDatesQuery.data?.latest
                    ? ` · as of ${formatIngestDate(hotIngestDatesQuery.data.latest)}`
                    : ""}
                </span>
              </h2>
              <div className="hot-movers-scroll">
                <div className="hot-movers-track">
                  {hotCardsQuery.isLoading
                    ? Array.from({ length: Math.min(hotIds.length, 6) }).map((_, i) => (
                        <div key={i} className="hot-mover-card hot-mover-card--skeleton" aria-hidden />
                      ))
                    : (hotCardsQuery.data ?? []).map((c, idx) => {
                        const hotDelta = hotDeltasQuery.data?.[c.id];
                        const deltaSign = hotDelta?.deltaSign ?? c.tcgplayer_card_price_delta_sign ?? 0;
                        const deltaCents = hotDelta?.deltaCents ?? c.tcgplayer_card_max_abs_price_delta_cents;
                        const prevPriceCents =
                          c.tcgplayer_price_cents != null && deltaCents != null
                            ? c.tcgplayer_price_cents - deltaSign * deltaCents
                            : null;
                        return (
                          <article
                            key={c.id}
                            className={`hot-mover-card${deltaSign > 0 ? " hot-mover-card--up" : deltaSign < 0 ? " hot-mover-card--down" : ""}`}
                            onMouseEnter={() => prefetchCardDetail(c.id)}
                            onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                          >
                            <Link to={`/card/${c.id}`} className="hot-mover-card-link">
                              <div className="hot-mover-header">
                                <span className="hot-mover-rank" aria-label={`Rank ${idx + 1}`}>#{idx + 1}</span>
                                <p className="hot-mover-name">{c.name}</p>
                              </div>
                              <div className="hot-mover-media">
                                <CardImage
                                  imageUrl={c.image_url}
                                  name={c.name}
                                  seed={c.id}
                                  wrapperClassName="hot-mover-media--empty"
                                />
                              </div>
                              <p className="hot-mover-set text-muted text-sm">
                                {c.card_set ? stripSetCodePrefix(c.card_set) : c.series ?? "—"}
                              </p>
                              <p className="hot-mover-meta text-muted text-sm">
                                {c.rarity ?? "—"}
                              </p>
                              <div className="hot-mover-price-row">
                                <span className="hot-mover-price-label">Price</span>
                                <span className="hot-mover-price">
                                  {c.tcgplayer_price_cents != null ? fmtCents(c.tcgplayer_price_cents) : "—"}
                                  {prevPriceCents != null && (
                                    <span className="hot-mover-prev-price"> was {fmtCents(prevPriceCents)}</span>
                                  )}
                                </span>
                              </div>
                              <div className="hot-mover-price-row">
                                <span className="hot-mover-price-label">Change</span>
                                <span className={`hot-mover-delta ${deltaSign > 0 ? "tcgplayer-delta-up" : deltaSign < 0 ? "tcgplayer-delta-down" : "tcgplayer-delta-flat"}`}>
                                  {deltaSign > 0 ? "▲" : deltaSign < 0 ? "▼" : ""}{" "}
                                  {deltaCents != null ? `$${(deltaCents / 100).toFixed(2)}` : "—"}
                                </span>
                              </div>
                              {(() => {
                                const soldComp = hotSoldCompsQuery.data?.[c.id];
                                const hasSold = Boolean(soldComp?.average_price_cents);
                                const meta = hasSold ? soldSourceMeta(soldComp!.source, soldComp!.source_confidence) : null;
                                const isEstimate = meta?.variant === "observed" || meta?.variant === "estimate";
                                const isPpt = soldComp?.source === "pokemonpricetracker";
                                const staleness = hasSold ? soldStaleness(soldComp!.updated_at) : null;
                                const flagged = hasSold ? soldCompFlaggedForFinish(soldComp!.average_price_cents!, soldComp!.card_type, c) : false;
                                const trust = hasSold ? soldTrustFor(soldComp!, soldComp!.card_type, c) : null;
                                return (
                                  <div className="hot-mover-price-row">
                                    <span className="hot-mover-price-label">{isPpt ? "PPT* last sold" : `eBay last sold${isEstimate ? " (est)" : ""}`}</span>
                                    <span
                                      className={`sold-value${staleness === "aging" ? " sold-value--aging" : staleness === "stale" ? " sold-value--stale" : ""}${flagged ? " sold-value--flagged" : ""}`}
                                      title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                                    >
                                      {hasSold ? fmtCents(soldComp!.average_price_cents) : "—"}
                                      {trust && (
                                        <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />
                                      )}
                                    </span>
                                  </div>
                                );
                              })()}
                            </Link>
                            {(() => {
                              const hmFinishes = collectionStepperFinishes({
                                tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                                tcgplayer_price_cents: c.tcgplayer_price_cents,
                              });
                              if (hmFinishes.length === 0) return null;
                              return (
                                <div className="hot-mover-stepper-row" onClick={(e) => e.stopPropagation()}>
                                  {hmFinishes.map((finish) => (
                                    <div key={finish} className="hot-mover-stepper-item">
                                      <span className="hot-mover-stepper-lbl">{finish}</span>
                                      <CollectionQuantityStepper
                                        inlineButtons
                                        quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                                        finishLabel={`${c.name} ${finish}`}
                                        onAdjust={(delta) =>
                                          quickAdjustLot.mutate(
                                            { cardId: c.id, cardType: finish, delta },
                                            { onError: (e) => console.error(e.message) },
                                          )
                                        }
                                        onRequireAuth={stepperRequireAuth}
                                      />
                                    </div>
                                  ))}
                                </div>
                              );
                            })()}
                            {isCardOwned(c.id, collectionQuantities.data) && (
                              <span className="owned-indicator" aria-label="In your collection" title="In your collection" />
                            )}
                          </article>
                        );
                      })}
                </div>
              </div>
            </section>
            <p className="hot-movers-footnote">* PPT = PokémonPriceTracker (3rd party)</p>
          </>
        )}

        {/* ── Sealed toolbar: name search + category chips (Inventory Grid redesign) ── */}
        {catalogMode === "sealed" && (
          <div className="db-filter-bar">
            <div className="db-filter-row">
              <div className="db-filter-field db-filter-field--name">
                <div className="db-filter-label">Name</div>
                <input
                  value={sealedName}
                  onChange={(e) => { setSealedName(e.target.value); setSealedPage(1); }}
                  placeholder="Search sealed products…"
                  autoComplete="off"
                />
              </div>
              {/* Series + Set dropdowns — one-way scoping: picking a Series
                  narrows the Set list (and clears the chosen set), but a
                  chosen Set never narrows the Series list. */}
              <div className="db-filter-field">
                <div className="db-filter-label">Series</div>
                <select
                  value={sealedSeries}
                  disabled={sealedSeriesOptionsQuery.isPending}
                  onChange={(e) => { setSealedSeries(e.target.value); setSealedSet(""); setSealedPage(1); }}
                  aria-label="Series"
                  aria-busy={sealedSeriesOptionsQuery.isPending}
                >
                  <option value="">
                    {sealedSeriesOptionsQuery.isPending ? "Loading series…" : "All series"}
                  </option>
                  {sealedSeriesOptions.map((r) => (
                    <option key={r.series} value={r.series}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div className="db-filter-field">
                <div className="db-filter-label">Set</div>
                <select
                  value={sealedSet}
                  disabled={sealedSetOptionsQuery.isPending}
                  onChange={(e) => { setSealedSet(e.target.value); setSealedPage(1); }}
                  aria-label="Set"
                  aria-busy={sealedSetOptionsQuery.isPending}
                >
                  <option value="">
                    {sealedSetOptionsQuery.isPending ? "Loading sets…" : "All sets"}
                  </option>
                  {sealedSetOptions.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="db-filter-field db-filter-field--chips db-filter-field--category">
                <div className="db-filter-label">Product category</div>
                <div className="db-chip-row" role="group" aria-label="Sealed product category">
                  {SEALED_CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={sealedCategory === tab.key}
                      className={`db-chip db-chip--category${sealedCategory === tab.key ? " db-chip--active" : ""}`}
                      onClick={() => { setSealedCategory(tab.key); setSealedPage(1); }}
                    >
                      {tab.title}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {catalogMode === "singles" && (
        <>
        {/* ── Filter bar ───────────────────────────────────────────────────── */}
        <div className="db-filter-bar">
          <div className="db-filter-row">
            {/* Omnibox (2026-07-30): takes the name AND the collector number in
                one string, because that is what is printed on the card someone
                just pulled — the set is a symbol they usually cannot name, so
                requiring the Series/Set dropdowns first asked for the one fact
                they don't have. parseCardSearchQuery() does the splitting; the
                hint under the input keeps the rewrite visible. */}
            <div className="db-filter-field db-filter-field--name">
              <div className="db-filter-label">Search</div>
              <input
                value={pokemonCardFilters.name}
                onChange={(e) => updatePokemonCardFilter("name", e.target.value)}
                placeholder="Name or number — Charizard 199/165"
                autoComplete="off"
                aria-describedby={cardSearchHint ? "db-card-search-hint" : undefined}
              />
              {cardSearchHint && (
                <div className="db-filter-hint" id="db-card-search-hint" role="status">
                  {cardSearchHint}
                </div>
              )}
            </div>
            {/* Two dropdowns over ONE filter (2026-07-29): Series holds the
                mainline eras, and the promo/special collections that used to be
                interleaved with them sit at the far end of the row, after Card #
                — they are the rarer errand, and burying them keeps the common
                Series → Set → Card # path unbroken. Both write the SAME
                pokemonCardFilters.series, so exactly one can be active; each
                shows its placeholder when the pick lives in the other. */}
            <div className="db-filter-field">
              <div className="db-filter-label">Series</div>
              <select
                value={mainGroupSelectValue}
                disabled={!pokemonFilterBootstrapped}
                onChange={(e) => updatePokemonSeriesFilter(e.target.value)}
                aria-label="Series"
              >
                <option value="">
                  {mainSeriesGroups.length === 0 ? "Loading series…" : "Select a series"}
                </option>
                {mainSeriesGroups.map((g) => (
                  <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                ))}
              </select>
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Set</div>
              {pokemonFilterBootstrapped && pokemonCardFilters.series.trim() && !cardSetOptionsLoading && cardSetOptions.length === 1 ? (
                <div className="db-filter-readonly" aria-label="Set" title={cardSetOptions[0]}>
                  {setLabelForGroup(selectedSeriesGroupKey, cardSetOptions[0])}
                </div>
              ) : (
                <select
                  value={pokemonCardFilters.card_set}
                  disabled={!pokemonFilterBootstrapped || cardSetOptionsLoading}
                  onChange={(e) => updatePokemonCardFilter("card_set", e.target.value)}
                  aria-busy={cardSetOptionsLoading}
                >
                  <option value="">
                    {cardSetOptionsLoading ? "Loading sets…" : pokemonCardFilters.series.trim() ? "All sets in series" : "All sets"}
                  </option>
                  {cardSetOptions.map((s) => (
                    <option key={s} value={s}>
                      {setLabelForGroup(selectedSeriesGroupKey, s)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Card #</div>
              <input
                value={pokemonCardFilters.card_number}
                onChange={(e) => updatePokemonCardFilter("card_number", e.target.value)}
                placeholder="e.g. 4, 102/88"
                autoComplete="off"
              />
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Promos &amp; specials</div>
              <select
                value={secondaryGroupSelectValue}
                disabled={!pokemonFilterBootstrapped}
                onChange={(e) => updatePokemonSeriesFilter(e.target.value)}
                aria-label="Promos and specials"
              >
                <option value="">
                  {secondarySeriesGroups.length === 0 ? "Loading…" : "Select a collection"}
                </option>
                {secondarySeriesGroups.map((g) => (
                  <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                ))}
              </select>
            </div>
            <div className="db-filter-spacer" />
            <div>
              <div className="db-filter-label db-filter-label--ghost">_</div>
              <button
                type="button"
                className="secondary"
                disabled={!pokemonFiltersActive && trendFilter === "all"}
                onClick={() => void resetToDefaultFilters()}
              >
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* ── Price legend ─────────────────────────────────────────────────── */}
        <details className="price-legend">
          <summary className="price-legend-summary">
            <span className="price-legend-q" aria-hidden>?</span> What do these prices mean?
          </summary>
          <div className="price-legend-body text-sm">
            <dl className="price-legend-terms">
              <dt>Sold avg (eBay)</dt>
              <dd>Average of recent <em>actual sales</em> for that card + finish — the best signal of what it really sells for.</dd>
              <dt>TCGplayer market</dt>
              <dd>TCGplayer&apos;s own market-price estimate, synced every 6 hours.</dd>
              <dt>
                <span className="set-value-rank-badge set-value-rank-badge--legend">
                  <span className="set-value-rank-label">By price</span>
                  <span className="set-value-rank-line">#X<span className="set-value-rank-of"> of Y</span></span>
                </span>
              </dt>
              <dd>This card has the Xth-highest TCGplayer price of the Y cards in the set.</dd>
            </dl>
            <p className="price-legend-row">
              <strong>Trust meter:</strong>{" "}
              <SoldTrustMeter assessment={{ tier: "high", label: "High", reasons: ["real or confirmed sold data, healthy sample, fresh"], flagged: false }} /> confirmed sold data, healthy sample, fresh ·{" "}
              <SoldTrustMeter assessment={{ tier: "medium", label: "Medium", reasons: ["inferred or third-party data"], flagged: false }} /> inferred or third-party data ·{" "}
              <SoldTrustMeter assessment={{ tier: "low", label: "Low", reasons: ["asking prices, thin sample, or stale value"], flagged: false }} /> asking prices, thin sample, or stale ·{" "}
              <SoldTrustMeter assessment={{ tier: "low", label: "Low", reasons: ["outside plausible range vs TCGplayer"], flagged: true }} /> implausible vs TCGplayer — under review.
            </p>
            <p className="price-legend-row">
              <strong>Freshness:</strong> <span className="sold-value">normal</span> = within 7 days ·{" "}
              <span className="sold-value sold-value--aging">dimmed</span> = 7–21 days ·{" "}
              <span className="sold-value sold-value--stale">dotted underline</span> = over 21 days old.
            </p>
          </div>
        </details>
        </>
        )}

        {/* ── Filter/sort chip row (Owned / Trend / Sort) — shared by both catalog modes ── */}
        <div className="db-chip-filter-row">
          <div className="db-chip-row" role="group" aria-label="Owned filter">
            {(["all", "owned", "not_owned"] as OwnedFilterOption[]).map((k) => (
              <button
                key={k}
                type="button"
                className={`db-chip${(catalogMode === "sealed" ? sealedOwnedFilter : pokemonCardFilters.owned) === k ? " db-chip--active" : ""}`}
                onClick={() =>
                  catalogMode === "sealed"
                    ? setSealedOwnedFilter(k)
                    : updatePokemonCardFilter("owned", k)
                }
              >
                {k === "all" ? "All" : k === "owned" ? "Owned" : "Not owned"}
              </button>
            ))}
          </div>
          {/* Trend chips are singles-only (2026-07-25): sealed rows carry
              price deltas, but nobody browses sealed by 24 h movement. */}
          {!isSealedMode && (
            <>
              <div className="db-chip-divider" />
              <div className="db-chip-row" role="group" aria-label="Trend filter">
                {(["all", "up", "down"] as TrendFilterOption[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`db-chip${trendFilter === k ? " db-chip--active" : ""}`}
                    onClick={() => setTrendFilter(k)}
                  >
                    {k === "all" ? "All trends" : k === "up" ? "Up" : "Down"}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="db-chip-divider" />
          <span className="db-chip-row-label">Sort</span>
          <div className="db-chip-row" role="group" aria-label="Sort">
            {isSealedMode
              ? SEALED_SORT_CHIPS.map((chip) =>
                  renderSortChip(chip, sealedSort, (value) => {
                    setSealedSort(value);
                    setSealedPage(1);
                  }),
                )
              : SHARED_SORT_CHIPS.map((chip) =>
                  renderSortChip(chip, pokemonCardFilters.sort, updatePokemonSortFilter),
                )}
          </div>
          {/* Reset lives at the END of the last filter surface (after the
              Owned/Trend/Sort chips), not up in the toolbar — placed there it
              reads as resetting only the dropdowns beside it, when it in fact
              resets every filter AND the sort. */}
          {isSealedMode && (
            <>
              <div className="db-chip-row-spacer" />
              <button
                type="button"
                className="db-reset-filters"
                disabled={!sealedFiltersActive}
                onClick={clearSealedFilters}
                title="Reset every filter and the sort back to their defaults"
              >
                <span className="db-reset-filters-icon" aria-hidden>↺</span>
                Reset all filters &amp; sort
                {sealedFiltersActive && (
                  <span className="db-reset-filters-count">{sealedActiveFilterCount}</span>
                )}
              </button>
            </>
          )}
        </div>

        {/* ── Loading state ────────────────────────────────────────────────── */}
        {((!isSealedMode && filterOptionsLoading) || gridLoadingUnified) && (
          <div className="catalog-loading-state">
            {!isSealedMode && filterOptionsLoading && !gridLoadingUnified && (
              <p className="text-muted text-sm">Loading filter options…</p>
            )}
            {gridLoadingUnified && (
              <>
                <div className="app-loading-spinner" aria-hidden />
                <p className="text-muted text-sm">{isSealedMode ? "Loading sealed products…" : "Loading cards…"}</p>
              </>
            )}
          </div>
        )}

        {/* ── Bulk selection bar (Compact/List only, per design) ───────────── */}
        {selectedCount > 0 && (view === "compact" || view === "list") && (
          <div className="db-bulk-bar">
            <span className="db-bulk-count">{selectedCount} selected</span>
            <div style={{ flex: 1 }} />
            <button type="button" className="db-bulk-clear" onClick={clearSelected}>clear</button>
          </div>
        )}

        {/* ── Controls row: count + view toggle ────────────────────────────── */}
        {!gridLoadingUnified && gridDataDefined && (
          <div className="db-controls-row">
            <span className="db-controls-count">
              <strong>{gridTotalRaw}</strong> {isSealedMode ? "sealed products" : "cards"}
              {isSealedMode ? (
                <> · <span className="db-controls-sort">{sealedSortLabel}</span></>
              ) : (
                pokemonCardFilters.sort !== "card_number" && (
                  <> · <span className="db-controls-sort">{sortLabel}</span></>
                )
              )}
            </span>
            <div className="db-view-toggle" title="Switch layout">
              <button
                type="button"
                className={view === "card" ? "active" : ""}
                onClick={() => setView("card")}
                title="Card view"
                aria-pressed={view === "card"}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
                </svg>
              </button>
              <button
                type="button"
                className={view === "compact" ? "active" : ""}
                onClick={() => setView("compact")}
                title="Compact view"
                aria-pressed={view === "compact"}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <rect x="3" y="3" width="5" height="5" rx="1" /><rect x="10" y="3" width="5" height="5" rx="1" /><rect x="17" y="3" width="4" height="5" rx="1" />
                  <rect x="3" y="10" width="5" height="5" rx="1" /><rect x="10" y="10" width="5" height="5" rx="1" /><rect x="17" y="10" width="4" height="5" rx="1" />
                  <rect x="3" y="17" width="5" height="5" rx="1" /><rect x="10" y="17" width="5" height="5" rx="1" /><rect x="17" y="17" width="4" height="5" rx="1" />
                </svg>
              </button>
              <button
                type="button"
                className={view === "list" ? "active" : ""}
                onClick={() => setView("list")}
                title="List view"
                aria-pressed={view === "list"}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {/* ── Card grid ────────────────────────────────────────────────────── */}
        {!gridLoadingUnified && gridDataDefined && (
          <>
            {/* ── CARD VIEW ── */}
            {view === "card" && (
              <div className={`db-card-grid${isSealedMode ? "" : " db-card-grid--singles"}`}>
                {gridRowsFiltered.map((c) => {
                  const finishes: TcgFinish[] = isSealedMode
                    ? ["Normal"]
                    : collectionStepperFinishes({
                        tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                        tcgplayer_price_cents: c.tcgplayer_price_cents,
                      });
                  const setValueRankRaw =
                    !isSealedMode && pokemonCardFilters.card_set.trim() && setValueRankById
                      ? (setValueRankById.get(c.id) ?? null)
                      : null;
                  const setValueRank =
                    setValueRankRaw != null && (c.tcgplayer_price_cents ?? 0) >= SET_VALUE_RANK_MIN_CENTS
                      ? setValueRankRaw
                      : null;
                  const primaryFinish = finishes[0] ?? null;
                  const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                  const tcgSummaryPrimary = isSealedMode
                    ? c.tcgplayer_price_cents
                    : tcgDetailPrimary
                      ? tcgPrimaryCents(tcgDetailPrimary)
                      : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                  const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                  // MSRP is sealed-only: it is null for effectively every
                  // single, and "vs MSRP" is not how singles are valued.
                  const msrp = isSealedMode
                    ? msrpComparison(c.retail_price_cents, tcgSummaryPrimary)
                    : null;
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c);
                  const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                  const ownedTotal = cardOwnedTotal(c.id, finishes, collectionQuantities.data);
                  const psa10Cents = !isSealedMode ? (psa10HintsQuery.data?.[c.id] ?? null) : null;
                  // Owned line value: per-finish qty × blended unit value (same
                  // max(tcg, sold) blend as usePortfolioValuation; raw finishes
                  // only — graded holdings are valued on /collection).
                  const ownedValueCents = finishes.reduce((sum, finish) => {
                    const qty = collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0;
                    if (qty <= 0) return sum;
                    const unit = combineUnitValueCents(
                      primaryPriceCentsForFinish(c, finish),
                      soldCompsQuery.data?.[compKey(c.id, finish)]?.average_price_cents ?? null,
                    );
                    return unit != null ? sum + qty * unit : sum;
                  }, 0);
                  return (
                    <article
                      key={c.id}
                      className={`db-card-tile${deltaPrimary != null && deltaPrimary > 0 ? " db-card-tile--up" : deltaPrimary != null && deltaPrimary < 0 ? " db-card-tile--down" : ""}`}
                      onMouseEnter={() => prefetchCardDetail(c.id)}
                      onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                      onFocus={() => prefetchCardDetail(c.id)}
                    >
                      <Link to={`/card/${c.id}`} className="db-card-tile-link" aria-label={`Open details for ${c.name}`}>
                        {/* Art */}
                        <div className={`db-card-art${isSealedMode ? " db-card-art--sealed" : ""}`}>
                          {c.image_url && (
                            <div
                              className="db-card-art-backdrop"
                              style={{ backgroundImage: `url(${c.image_url})` }}
                              aria-hidden
                            />
                          )}
                          {ownedTotal > 0 && (
                            <div
                              className="db-owned-badge-art"
                              title="In your collection"
                              aria-label={`${ownedTotal} in your collection`}
                            >
                              <svg width="7" height="9" viewBox="0 0 7 9" fill="currentColor">
                                <path d="M0 0H7V9L3.5 7L0 9Z" />
                              </svg>
                              {ownedTotal}
                            </div>
                          )}
                          {isSealedMode && retailStoreLabel(c.name) && (
                            <span className="hot-mover-store-tag" title={`${retailStoreLabel(c.name)} exclusive`}>
                              {retailStoreLabel(c.name)}
                            </span>
                          )}
                          {setValueRank != null && (
                            <span
                              className="set-value-rank-badge"
                              aria-label={`By price: number ${setValueRank} of ${setValueRankTotal}`}
                              title={`${ordinal(setValueRank)}-highest TCGplayer price in this set`}
                            >
                              <span className="set-value-rank-label" aria-hidden>By price</span>
                              <span className="set-value-rank-line" aria-hidden>
                                #{setValueRank}<span className="set-value-rank-of"> of {setValueRankTotal}</span>
                              </span>
                            </span>
                          )}
                          <CardImage
                            imageUrl={c.image_url}
                            name={c.name}
                            seed={c.id}
                            imgClassName="db-card-art-img"
                          />
                        </div>

                        {/* Body */}
                        <div className="db-card-body">
                          <div className="db-card-name-row">
                            <span className="db-card-name">
                              {isSealedMode ? c.name : stripTrailingCardNumber(c.name, c.card_number)}
                            </span>
                            {!isSealedMode && c.card_number?.trim() && (
                              <span className="db-card-number">{formatCardNumberDisplay(c.card_number)}</span>
                            )}
                          </div>
                          <div className="db-card-sub">
                            {isSealedMode
                              ? c.card_set
                              : <span className="db-card-sub-set">
                                  {c.card_set ? stripSetCodePrefix(c.card_set) : "—"} · {c.rarity ?? "—"}
                                </span>}
                          </div>

                          {/* TCGplayer — primary/hero price */}
                          {finishes.length > 0 && (
                            <div className="db-card-prices">
                              <div className="db-card-prices-head">
                                <span className="db-card-prices-label">TCGplayer</span>
                              </div>
                              <div className="db-card-price-main-row">
                                <span className="db-card-price">{fmtCents(tcgSummaryPrimary)}</span>
                                {deltaPrimary != null && (
                                  <span className={`db-delta-chip ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                                    {fmtTcgplayerDelta(deltaPrimary)}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {/* MSRP (sealed, when recorded) — the reference point
                              sealed is actually judged against, so it sits
                              directly under the market price with the multiple
                              beside it rather than in the meta line. */}
                          {msrp && (
                            <div className={`db-msrp-row db-msrp-row--${msrp.stance ?? "none"}`}>
                              <span className="db-msrp-label">MSRP</span>
                              <span className="db-msrp-value">{fmtCents(msrp.msrpCents)}</span>
                              {msrp.multipleLabel && (
                                <span className="db-msrp-multiple">{msrp.multipleLabel}</span>
                              )}
                            </div>
                          )}

                          <div className="db-card-divider" />

                          {/* eBay sold — secondary price */}
                          <div className="db-card-prices">
                            <div className="db-card-prices-head">
                              <span className="db-card-prices-label">eBay Sold</span>
                              <EbaySoldSearchButton card={c} />
                              {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                            </div>
                            <div className="db-card-price-main-row">
                              <span
                                className={`db-card-price db-card-price--sm sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                                title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                              >
                                {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                              </span>
                            </div>
                          </div>

                          {/* PSA 10 hint — paid/operator only (query skipped otherwise) */}
                          {psa10Cents != null && (
                            <div className="db-card-psa10-row">
                              <span className="db-card-psa10-label">PSA 10</span>
                              <span className="db-card-psa10-value">{fmtCents(psa10Cents)}</span>
                            </div>
                          )}

                          {/* Owned value — collector portfolio glance, owned tiles only */}
                          {ownedTotal > 0 && ownedValueCents > 0 && (
                            <div className="db-card-owned-value">
                              {ownedTotal} owned · ≈ {fmtCents(ownedValueCents)}
                            </div>
                          )}
                        </div>
                      </Link>

                      {/* Collection steppers outside the Link */}
                      {finishes.length > 0 && (
                        <div className="db-card-stepper-row" onClick={(e) => e.stopPropagation()}>
                          {finishes.map((finish) => (
                            <div key={finish} className="db-card-stepper-item">
                              <span className="db-card-stepper-lbl">
                                {isSealedMode ? "Qty" : finish}
                              </span>
                              <CollectionQuantityStepper
                                inlineButtons
                                quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                                finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                                onAdjust={(delta) =>
                                  quickAdjustLot.mutate(
                                    { cardId: c.id, cardType: finish, delta },
                                    { onError: (e) => setError(e.message) },
                                  )
                                }
                                onRequireAuth={stepperRequireAuth}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                    </article>
                  );
                })}
              </div>
            )}

            {/* ── COMPACT VIEW ── */}
            {view === "compact" && (
              <div className="db-compact-grid">
                {gridRowsFiltered.map((c) => {
                  const finishes: TcgFinish[] = isSealedMode
                    ? ["Normal"]
                    : collectionStepperFinishes({
                        tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                        tcgplayer_price_cents: c.tcgplayer_price_cents,
                      });
                  const primaryFinish = finishes[0] ?? null;
                  const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                  const tcgSummaryPrimary = isSealedMode
                    ? c.tcgplayer_price_cents
                    : tcgDetailPrimary
                      ? tcgPrimaryCents(tcgDetailPrimary)
                      : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                  const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                  // MSRP is sealed-only: it is null for effectively every
                  // single, and "vs MSRP" is not how singles are valued.
                  const msrp = isSealedMode
                    ? msrpComparison(c.retail_price_cents, tcgSummaryPrimary)
                    : null;
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c);
                  const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                  const ownedTotal = cardOwnedTotal(c.id, finishes, collectionQuantities.data);
                  return (
                    <div
                      key={c.id}
                      className={`db-compact-row${deltaPrimary != null && deltaPrimary > 0 ? " db-compact-tile--up" : deltaPrimary != null && deltaPrimary < 0 ? " db-compact-tile--down" : ""}`}
                    >
                      <input
                        type="checkbox"
                        className="db-compact-checkbox"
                        checked={!!selected[c.id]}
                        onChange={() => toggleSelected(c.id)}
                        aria-label={`Select ${c.name}`}
                      />
                      <Link
                        to={`/card/${c.id}`}
                        className="db-compact-tile"
                        onMouseEnter={() => prefetchCardDetail(c.id)}
                        onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                        aria-label={`Open details for ${c.name}`}
                      >
                        <div className="db-compact-art">
                          <CardImage
                            imageUrl={c.image_url}
                            name={c.name}
                            seed={c.id}
                            iniClassName="db-grad-art-ini--sm"
                            showName={false}
                          />
                        </div>
                        <div className="db-compact-body">
                          <div className="db-compact-name-row">
                            <span className="db-compact-name">{c.name}</span>
                            {ownedTotal > 0 && (
                              <svg width="7" height="9" viewBox="0 0 7 9" fill="var(--pk-blue-600)" aria-label="In collection" role="img">
                                <path d="M0 0H7V9L3.5 7L0 9Z" />
                              </svg>
                            )}
                          </div>
                          <div className="db-compact-sub">
                            {isSealedMode
                              ? c.card_set
                              : <>{c.rarity ? `${c.rarity} · ` : ""}{c.card_set ? stripSetCodePrefix(c.card_set) : "—"}</>}
                          </div>
                          <div className="db-compact-price-row">
                            <span className="db-compact-inline-prices">
                              eBay{" "}
                              <b className={`sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}>
                                {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                              </b>
                              {" · "}
                              TCG <b>{fmtCents(tcgSummaryPrimary)}</b>
                            </span>
                            {msrp && (
                              <span className={`db-msrp-chip db-msrp-chip--${msrp.stance ?? "none"}`}>
                                MSRP {fmtCents(msrp.msrpCents)}
                                {msrp.multipleLabel && <b>{msrp.multipleLabel}</b>}
                              </span>
                            )}
                            <EbaySoldSearchButton card={c} />
                            {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                            {deltaPrimary != null && (
                              <span className={`db-delta-chip db-delta-chip--sm ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                                {fmtTcgplayerDelta(deltaPrimary)}
                              </span>
                            )}
                          </div>
                        </div>
                      </Link>
                      <div className="db-compact-actions" onClick={(e) => e.stopPropagation()}>
                        {finishes.map((finish) => (
                          <CollectionQuantityStepper
                            key={finish}
                            inlineButtons
                            quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                            finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                            onAdjust={(delta) =>
                              quickAdjustLot.mutate(
                                { cardId: c.id, cardType: finish, delta },
                                { onError: (e) => setError(e.message) },
                              )
                            }
                            onRequireAuth={stepperRequireAuth}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── LIST VIEW ── */}
            {view === "list" && (
              <div className="db-list-view">
                <div className="db-list-header">
                  <div className="db-list-col--checkbox">
                    <input
                      type="checkbox"
                      checked={gridRowsFiltered.length > 0 && gridRowsFiltered.every((c) => selected[c.id])}
                      onChange={() => {
                        const allSelected = gridRowsFiltered.every((c) => selected[c.id]);
                        setSelected((prev) => {
                          const next = { ...prev };
                          gridRowsFiltered.forEach((c) => { next[c.id] = !allSelected; });
                          return next;
                        });
                      }}
                      aria-label="Select all"
                    />
                  </div>
                  <div className="db-list-col--art" />
                  <div className="db-list-col--info">Card</div>
                  <div className="db-list-col--ebay">eBay Sold</div>
                  <div className="db-list-col--tcg">TCGplayer</div>
                  <div className="db-list-col--delta">Delta</div>
                  <div className="db-list-col--owned">Qty</div>
                  <div className="db-list-col--actions">Actions</div>
                </div>
                {gridRowsFiltered.map((c) => {
                  const finishes: TcgFinish[] = isSealedMode
                    ? ["Normal"]
                    : collectionStepperFinishes({
                        tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                        tcgplayer_price_cents: c.tcgplayer_price_cents,
                      });
                  const primaryFinish = finishes[0] ?? null;
                  const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                  const tcgSummaryPrimary = isSealedMode
                    ? c.tcgplayer_price_cents
                    : tcgDetailPrimary
                      ? tcgPrimaryCents(tcgDetailPrimary)
                      : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                  const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                  // MSRP is sealed-only: it is null for effectively every
                  // single, and "vs MSRP" is not how singles are valued.
                  const msrp = isSealedMode
                    ? msrpComparison(c.retail_price_cents, tcgSummaryPrimary)
                    : null;
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c);
                  const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                  const ownedTotal = cardOwnedTotal(c.id, finishes, collectionQuantities.data);
                  return (
                    <div
                      key={c.id}
                      className={`db-list-row-wrap${deltaPrimary != null && deltaPrimary > 0 ? " db-list-row--up" : deltaPrimary != null && deltaPrimary < 0 ? " db-list-row--down" : ""}`}
                    >
                    <div className="db-list-col--checkbox">
                      <input
                        type="checkbox"
                        checked={!!selected[c.id]}
                        onChange={() => toggleSelected(c.id)}
                        aria-label={`Select ${c.name}`}
                      />
                    </div>
                    <Link
                      to={`/card/${c.id}`}
                      className="db-list-row"
                      onMouseEnter={() => prefetchCardDetail(c.id)}
                      onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                      aria-label={`Open details for ${c.name}`}
                    >
                      <div className="db-list-col--art">
                        <div className="db-list-art">
                          <CardImage
                            imageUrl={c.image_url}
                            name={c.name}
                            seed={c.id}
                            iniClassName="db-grad-art-ini--xs"
                            showName={false}
                          />
                        </div>
                      </div>
                      <div className="db-list-col--info">
                        <div className="db-list-name-row">
                          <span className="db-list-name">{c.name}</span>
                          {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                        </div>
                        <div className="db-list-sub">
                          {isSealedMode
                            ? c.card_set
                            : <>{c.rarity ? `${c.rarity} · ` : ""}{c.card_set ? stripSetCodePrefix(c.card_set) : "—"}</>}
                        </div>
                      </div>
                      <div className="db-list-col--ebay">
                        <div
                          className={`db-list-price sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                          title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                        >
                          {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                          <EbaySoldSearchButton card={c} />
                        </div>
                      </div>
                      <div className="db-list-col--tcg">
                        <div className="db-list-price db-list-price--tcg">{fmtCents(tcgSummaryPrimary)}</div>
                        {/* Under the TCG price rather than as a new column —
                            the list grid template is shared with singles,
                            where MSRP is always null. */}
                        {msrp && (
                          <div className={`db-msrp-chip db-msrp-chip--${msrp.stance ?? "none"}`}>
                            MSRP {fmtCents(msrp.msrpCents)}
                            {msrp.multipleLabel && <b>{msrp.multipleLabel}</b>}
                          </div>
                        )}
                      </div>
                      <div className="db-list-col--delta">
                        {deltaPrimary != null ? (
                          <span className={`db-delta-chip ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                            {fmtTcgplayerDelta(deltaPrimary)}
                          </span>
                        ) : (
                          <span className="db-list-sub">—</span>
                        )}
                      </div>
                      <div className="db-list-col--owned">
                        {ownedTotal > 0 ? (
                          <div className="db-list-owned">
                            <svg width="8" height="10" viewBox="0 0 7 9" fill="var(--pk-blue-600)">
                              <path d="M0 0H7V9L3.5 7L0 9Z" />
                            </svg>
                            <span>{ownedTotal}</span>
                          </div>
                        ) : (
                          <span className="db-list-sub">—</span>
                        )}
                      </div>
                    </Link>
                    <div className="db-list-col--actions" onClick={(e) => e.stopPropagation()}>
                      {finishes.map((finish) => (
                        <CollectionQuantityStepper
                          key={finish}
                          inlineButtons
                          quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                          finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                          onAdjust={(delta) =>
                            quickAdjustLot.mutate(
                              { cardId: c.id, cardType: finish, delta },
                              { onError: (e) => setError(e.message) },
                            )
                          }
                          onRequireAuth={stepperRequireAuth}
                        />
                      ))}
                    </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ── Empty state ──────────────────────────────────────────────────── */}
        {!gridLoadingUnified && gridRowsFiltered.length === 0 && gridDataDefined && (
          <div className="db-empty-state">
            <div className="db-empty-state-icon" aria-hidden />
            <p className="db-empty-state-title">
              No {isSealedMode ? "sealed products" : "cards"} match your filters
            </p>
            <p className="text-muted text-sm">
              {isSealedMode
                ? "Try widening the search or category."
                : pokemonFiltersActive
                  ? "Try widening the search, series, set or price range."
                  : SHOW_REFRESH_CATALOG_BUTTON
                    ? 'No catalog cards yet. Use "Refresh catalog from tcgcsv (TCGPlayer)" above.'
                    : "No catalog cards yet. Run npm run refresh-pokemon-cards in listing-pipeline."}
            </p>
          </div>
        )}

        {/* ── Pagination ───────────────────────────────────────────────────── */}
        {!gridLoadingUnified && gridTotalRaw > 0 && gridDataDefined && (
          <div className="pagination-bar">
            <span className="tabular-nums">
              {(gridPageSafeUnified - 1) * gridPageSize + 1}–
              {Math.min(gridPageSafeUnified * gridPageSize, gridTotalRaw)}{" "}
              of {gridTotalRaw}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={gridPageSafeUnified <= 1 || gridLoadingUnified || gridFetchingUnified}
              onClick={() => setGridPageUnified((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            {gridTotalPagesUnified > 1 ? (
              <label className="pagination-page-inline">
                <span className="tabular-nums">Page</span>
                <select
                  className="pagination-page-select"
                  value={gridPageSafeUnified}
                  disabled={gridLoadingUnified || gridFetchingUnified}
                  onChange={(e) => setGridPageUnified(Number(e.target.value))}
                  aria-label={`Page, ${gridTotalPagesUnified} total`}
                >
                  {Array.from({ length: gridTotalPagesUnified }, (_, i) => i + 1).map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
                <span className="tabular-nums">of {gridTotalPagesUnified}</span>
              </label>
            ) : (
              <span className="tabular-nums">Page {gridPageSafeUnified} of {gridTotalPagesUnified}</span>
            )}
            <button
              type="button"
              className="secondary"
              disabled={gridPageSafeUnified >= gridTotalPagesUnified || gridLoadingUnified || gridFetchingUnified}
              onClick={() => setGridPageUnified((p) => Math.min(gridTotalPagesUnified, p + 1))}
            >
              Next
            </button>
          </div>
        )}

      </section>

      {error && <p className="error">{error}</p>}
    </div>
  );
}
