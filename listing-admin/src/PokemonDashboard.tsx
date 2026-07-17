import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyThemeToDocument, type Theme } from "./theme";
import { tcgplayerActiveFinishes, type TcgFinish } from "./tcgFinishScope";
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
  fetchSealedDashboardGrid,
  fetchSetValueRankIds,
  SEALED_PRODUCTS_PAGE_SIZE,
  SUN_AND_MOON_DISPLAY,
  SUN_AND_MOON_SERIES_VALUES,
  stripSmPrefix,
  XY_DISPLAY,
  XY_SERIES_VALUES,
  stripXyPrefix,
  PROMO_PARENT_SERIES,
  PARENT_PROMO_SERIES,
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
  collectionKey,
  useCollectionAdjust,
  useCollectionQuantities,
  userCollectionQueryKey,
} from "./useCollection";
import { addCollectionLot } from "./useCollectionLots";
import { useGradedCollectionAdjust } from "./useGradedCollection";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import GradedQuickAdd from "./GradedQuickAdd";
import CardImage from "./CardImage";
import CollectionCsvImportModal from "./CollectionCsvImportModal";
import { useUserAlerts, useCreateAlert, useDeleteAlert, findHotMoverAlert } from "./useAlerts";
import {
  soldCompFlaggedForFinish,
  SOLD_COMP_FLAGGED_TITLE,
  soldSourceMeta,
  soldSourceTooltip,
  soldStaleness,
  soldTrustFor,
  THIN_SAMPLE_MIN,
} from "./soldCompSource";
import SoldTrustMeter from "./SoldTrustMeter";
import { useIsOperator } from "./useIsOperator";
import { useSignInRedirect } from "./authRedirect";
import { useSignInPrompt } from "./SignInPrompt";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { tierAllowsAlerts } from "./tierConfig";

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

const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at";

const MAX_DASHBOARD_PAGES_UNFILTERED = 50;

const SET_VALUE_RANK_MIN_CENTS = 100;
const SHOW_REFRESH_CATALOG_BUTTON = false;

const LAST_FILTERS_STORAGE_KEY = "listing-admin-dashboard-last-filters";

type StoredCardFilters = { series: string; card_set: string; sort: CardSortOption };

function readStoredCardFilters(): StoredCardFilters | null {
  try {
    const raw = localStorage.getItem(LAST_FILTERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const series = parsed.series;
    const cardSet = parsed.card_set;
    if (typeof series !== "string" || !series.trim() || typeof cardSet !== "string" || !cardSet.trim()) {
      return null;
    }
    const validSorts: CardSortOption[] = ["card_number", "price_high", "price_low", "name_asc", "name_desc"];
    const sort = validSorts.includes(parsed.sort as CardSortOption)
      ? (parsed.sort as CardSortOption)
      : "price_high";
    return { series, card_set: cardSet, sort };
  } catch {
    return null;
  }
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

// Exhaustive over both sort unions — adding a sort value without a caption
// is a compile error.
const SORT_LABELS: Record<CardSortOption | SealedSortOption, string> = {
  card_number: "set number",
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

function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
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

function formatRelativeAgo(iso: string | null | undefined): string {
  if (iso == null || iso === "") return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const sec = Math.round((Date.now() - then) / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d ago`;
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: d > 300 ? "numeric" : undefined,
  });
}

function compKey(pokemonId: string, cardType: string): string {
  return `${pokemonId}::${cardType}`;
}

/** "13 sales" note for a sold comp; orange when thin/low-confidence. */
function SoldSampleCount({ sampleSize, thin }: { sampleSize: number; thin: boolean }) {
  return (
    <span className={`sold-sample-count${thin ? " sold-sample-count--thin" : ""}`}>
      {sampleSize} sale{sampleSize === 1 ? "" : "s"}
    </span>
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

export default function PokemonDashboard({
  session,
  theme,
  setTheme,
  onSignOut,
}: PokemonDashboardProps) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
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

  // Catalog mode — singles vs. sealed products. Persisted to localStorage + URL.
  const [catalogMode, setCatalogMode] = useState<"singles" | "sealed">(() => {
    const fromUrl = searchParams.get("catalog");
    if (fromUrl === "sealed") return "sealed";
    if (fromUrl === "singles") return "singles";
    const stored = localStorage.getItem("listing-admin-dashboard-catalog-mode");
    return stored === "sealed" ? "sealed" : "singles";
  });
  useEffect(() => {
    localStorage.setItem("listing-admin-dashboard-catalog-mode", catalogMode);
  }, [catalogMode]);

  const [pokemonCardsPage, setPokemonCardsPage] = useState(() => {
    const p = Number(searchParams.get("page"));
    return Number.isFinite(p) && p > 0 ? Math.floor(p) : 1;
  });
  const hasUrlFilters = Boolean(
    searchParams.get("series") || searchParams.get("name") || searchParams.get("set"),
  );
  const storedFiltersRef = useRef<StoredCardFilters | null | undefined>(undefined);
  if (storedFiltersRef.current === undefined) {
    storedFiltersRef.current = hasUrlFilters ? null : readStoredCardFilters();
  }
  const storedFiltersApplied = Boolean(storedFiltersRef.current);
  const [pokemonCardFilters, setPokemonCardFilters] = useState<PokemonCardFilters>(() => {
    const sort = searchParams.get("sort");
    const validSorts: CardSortOption[] = ["card_number", "price_high", "price_low", "name_asc", "name_desc"];
    const stored = storedFiltersRef.current;
    return {
      name: searchParams.get("name") ?? "",
      series: searchParams.get("series") ?? stored?.series ?? "",
      card_set: searchParams.get("set") ?? stored?.card_set ?? "",
      card_number: searchParams.get("number") ?? "",
      sort: validSorts.includes(sort as CardSortOption)
        ? (sort as CardSortOption)
        : stored?.sort ?? "card_number",
      owned: "all",
    };
  });
  const pokemonCardFiltersRef = useRef(pokemonCardFilters);
  pokemonCardFiltersRef.current = pokemonCardFilters;
  const hasAutoSelectedNewestRef = useRef(false);
  const [filtersReady, setFiltersReady] = useState(hasUrlFilters || storedFiltersApplied);

  useEffect(() => {
    if (!pokemonCardFilters.series || !pokemonCardFilters.card_set) return;
    localStorage.setItem(
      LAST_FILTERS_STORAGE_KEY,
      JSON.stringify({
        series: pokemonCardFilters.series,
        card_set: pokemonCardFilters.card_set,
        sort: pokemonCardFilters.sort,
      }),
    );
  }, [pokemonCardFilters.series, pokemonCardFilters.card_set, pokemonCardFilters.sort]);

  useEffect(() => {
    const p: Record<string, string> = {};
    if (catalogMode === "sealed") p.catalog = "sealed";
    if (pokemonCardFilters.name) p.name = pokemonCardFilters.name;
    if (pokemonCardFilters.series) p.series = pokemonCardFilters.series;
    if (pokemonCardFilters.card_set) p.set = pokemonCardFilters.card_set;
    if (pokemonCardFilters.card_number) p.number = pokemonCardFilters.card_number;
    if (pokemonCardFilters.sort !== "card_number") p.sort = pokemonCardFilters.sort;
    if (pokemonCardsPage > 1) p.page = String(pokemonCardsPage);
    setSearchParams(p, { replace: true });
  }, [
    catalogMode,
    pokemonCardFilters,
    pokemonCardsPage,
    setSearchParams,
  ]);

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
  const collectionAdjust = useCollectionAdjust(sessionUserId);
  const gradedAdjust = useGradedCollectionAdjust(sessionUserId);
  const addLotMutation = useMutation({
    mutationFn: (vars: {
      cardId: string;
      cardType: string;
      quantity: number;
      priceCents: number;
      acquiredAt: string;
      gradingCompany?: string;
      grade?: string;
    }) =>
      addCollectionLot(sessionUserId as string, vars.cardId, {
        card_type: vars.cardType,
        quantity: vars.quantity,
        price_cents: vars.priceCents,
        acquired_at: vars.acquiredAt,
        grading_company: vars.gradingCompany,
        grade: vars.grade,
      }),
    onSuccess: () => {
      if (sessionUserId) void queryClient.invalidateQueries({ queryKey: userCollectionQueryKey(sessionUserId) });
    },
    onError: (e: Error) => setError(e.message),
  });
  /** First-add popover on CollectionQuantityStepper: price entered → a cost-basis lot; skipped → plain quantity bump. */
  const handleAddWithPrice = useCallback(
    (cardId: string, cardType: string, opts: { quantity: number; priceCents: number | null; acquiredAt: string }) => {
      if (opts.priceCents == null) {
        collectionAdjust.mutate(
          { cardId, cardType, delta: opts.quantity },
          { onError: (e) => setError(e.message) },
        );
        return;
      }
      addLotMutation.mutate({ cardId, cardType, quantity: opts.quantity, priceCents: opts.priceCents, acquiredAt: opts.acquiredAt });
    },
    [collectionAdjust, addLotMutation],
  );
  /** "+ Graded" quick-add (dashboard grid tiles) — mirrors CardDetailPage's graded-add form. */
  const handleGradedAdjust = useCallback(
    (cardId: string, company: string, grade: string) => {
      gradedAdjust.mutate({ cardId, company, grade, delta: 1 }, { onError: (e) => setError(e.message) });
    },
    [gradedAdjust],
  );
  const handleGradedAddWithPrice = useCallback(
    (cardId: string, opts: { company: string; grade: string; priceCents: number; acquiredAt: string }) => {
      addLotMutation.mutate({
        cardId,
        cardType: "Normal",
        quantity: 1,
        priceCents: opts.priceCents,
        acquiredAt: opts.acquiredAt,
        gradingCompany: opts.company,
        grade: opts.grade,
      });
    },
    [addLotMutation],
  );

  // Inventory Grid redesign — chip filters (Owned/Trend/Sort), bulk
  // selection (Compact/List only, per design), and the per-card TCG
  // Mkt/Low/Hi price-mode toggle.
  const [trendFilter, setTrendFilter] = useState<TrendFilterOption>("all");
  // Sealed grid has no server-side owned filter (unlike singles' pokemonCardFilters.owned) — filtered client-side on the current page.
  const [sealedOwnedFilter, setSealedOwnedFilter] = useState<OwnedFilterOption>("all");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [tcgModes, setTcgModes] = useState<Record<string, "market" | "low" | "high">>({});
  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const clearSelected = useCallback(() => setSelected({}), []);
  const selectedCount = useMemo(() => Object.values(selected).filter(Boolean).length, [selected]);
  const setTcgMode = useCallback((id: string, mode: "market" | "low" | "high") => {
    setTcgModes((prev) => ({ ...prev, [id]: mode }));
  }, []);
  const userAlerts = useUserAlerts(sessionUserId);
  const createAlert = useCreateAlert(sessionUserId);
  const deleteAlert = useDeleteAlert(sessionUserId);
  // MVP-03: alert creation is paid-only (server-enforced by the alert-cap
  // trigger); hide the Hot 24 bell for free users rather than surfacing the
  // trigger's error. Operators bypass (business rule 5).
  const { tier: subscriptionTier } = useSubscriptionTier(sessionUserId);
  const hotMoverBellAllowed = tierAllowsAlerts(subscriptionTier) || isOperator;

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

  const ownedCardPricesQuery = useQuery({
    queryKey: ["pokemon-dashboard-owned-prices", sessionUserId ?? "anonymous", ownedCardIds.join(",")],
    enabled: Boolean(sessionUserId) && ownedCardIds.length > 0,
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("pokemon_card_images")
        .select("id, name, image_url, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish")
        .in("id", ownedCardIds);
      if (e) throw e;
      return (data ?? []) as Pick<
        PokemonCardImageRow,
        "id" | "name" | "image_url" | "card_number" | "tcgplayer_price_cents" | "tcgplayer_prices_by_finish"
      >[];
    },
  });

  /** Portfolio stats derived from collection quantities. */
  const portfolioStats = useMemo(() => {
    const qty = collectionQuantities.data ?? {};
    let totalOwned = 0;
    const uniqueIds = new Set<string>();
    for (const [key, q] of Object.entries(qty)) {
      if (q > 0) {
        totalOwned += q;
        uniqueIds.add(key.split("::")[0]);
      }
    }

    const priceById = new Map((ownedCardPricesQuery.data ?? []).map((c) => [c.id, c]));
    let singlesValueCents = 0;
    let sealedValueCents = 0;
    for (const [key, q] of Object.entries(qty)) {
      if (q <= 0) continue;
      const [cardId, cardType] = key.split("::");
      const card = priceById.get(cardId);
      if (!card) continue;
      const isSealed = !card.card_number || card.card_number.trim() === "";
      if (isSealed) {
        if (card.tcgplayer_price_cents != null) sealedValueCents += card.tcgplayer_price_cents * q;
      } else {
        const tcgRaw = card.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
        const detail = tcgcsvPricesForFinish(tcgRaw ?? null, cardType as TcgFinish);
        const cents =
          tcgPrimaryCents(detail) ?? (cardType === "Normal" ? card.tcgplayer_price_cents : null);
        if (cents != null) singlesValueCents += cents * q;
      }
    }

    return { totalOwned, uniqueCards: uniqueIds.size, singlesValueCents, sealedValueCents };
  }, [collectionQuantities.data, ownedCardPricesQuery.data]);

  type TopOwnedItem = {
    id: string;
    name: string;
    imageUrl: string | null;
    priceCents: number | null;
    totalValueCents: number;
  };

  /** Highest-value owned cards/products for the active catalog tab. */
  const topOwnedItems = useMemo<TopOwnedItem[]>(() => {
    const qty = collectionQuantities.data ?? {};
    const priceById = new Map((ownedCardPricesQuery.data ?? []).map((c) => [c.id, c]));
    const perCard = new Map<string, { priceCents: number | null; totalValueCents: number; bestFinishValue: number }>();
    for (const [key, q] of Object.entries(qty)) {
      if (q <= 0) continue;
      const [cardId, cardType] = key.split("::");
      const card = priceById.get(cardId);
      if (!card) continue;
      const isSealed = !card.card_number || card.card_number.trim() === "";
      if ((catalogMode === "sealed") !== isSealed) continue;
      let cents: number | null;
      if (isSealed) {
        cents = card.tcgplayer_price_cents;
      } else {
        const tcgRaw = card.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
        const detail = tcgcsvPricesForFinish(tcgRaw ?? null, cardType as TcgFinish);
        cents = tcgPrimaryCents(detail) ?? (cardType === "Normal" ? card.tcgplayer_price_cents : null);
      }
      const value = (cents ?? 0) * q;
      const prev = perCard.get(cardId) ?? { priceCents: null, totalValueCents: 0, bestFinishValue: -1 };
      perCard.set(cardId, {
        priceCents: value > prev.bestFinishValue ? cents : prev.priceCents,
        totalValueCents: prev.totalValueCents + value,
        bestFinishValue: Math.max(prev.bestFinishValue, value),
      });
    }
    const items: TopOwnedItem[] = [];
    for (const [cardId, v] of perCard.entries()) {
      const card = priceById.get(cardId);
      if (!card) continue;
      items.push({
        id: cardId,
        name: card.name,
        imageUrl: card.image_url,
        priceCents: v.priceCents,
        totalValueCents: v.totalValueCents,
      });
    }
    items.sort((a, b) => b.totalValueCents - a.totalValueCents);
    return items.slice(0, 5);
  }, [collectionQuantities.data, ownedCardPricesQuery.data, catalogMode]);

  const loadCardSetsForSeries = useCallback(
    async (series: string): Promise<{ names: string[]; released: string | null } | null> => {
      const t = series.trim();
      if (!t) {
        setCardSetOptions([]);
        setCardSetOptionsLoading(false);
        return { names: [], released: null };
      }
      setCardSetOptionsLoading(true);
      setCardSetOptions([]);

      if (t === SUN_AND_MOON_DISPLAY || t === XY_DISPLAY) {
        const virtualValues = (t === SUN_AND_MOON_DISPLAY ? SUN_AND_MOON_SERIES_VALUES : XY_SERIES_VALUES) as unknown as string[];
        const { data, error: e } = await supabase
          .from("pokemon_card_images")
          .select("card_set, set_release_date")
          .in("series", virtualValues)
          .not("card_set", "is", null);
        if (e) { setError(e.message); setCardSetOptionsLoading(false); return null; }
        type Row = { card_set: string | null; set_release_date: string | null };
        const setDateMap = new Map<string, string | null>();
        for (const row of (data ?? []) as Row[]) {
          if (!row.card_set) continue;
          const prev = setDateMap.get(row.card_set);
          if (prev === undefined || (row.set_release_date && (!prev || row.set_release_date > prev))) {
            setDateMap.set(row.card_set, row.set_release_date ?? null);
          }
        }
        const today = new Date().toISOString().slice(0, 10);
        const sorted = [...setDateMap.entries()].sort(([aSet, aDate], [bSet, bDate]) => {
          if (!aDate && !bDate) return aSet.localeCompare(bSet);
          if (!aDate) return 1;
          if (!bDate) return -1;
          return bDate > aDate ? 1 : bDate < aDate ? -1 : 0;
        });
        const names = sorted.map(([card_set]) => card_set);
        const released = sorted.find(([, date]) => date != null && date <= today)?.[0] ?? names[0] ?? null;
        setCardSetOptions(names);
        setCardSetOptionsLoading(false);
        return { names, released };
      }

      const { data, error: e } = await supabase.rpc("list_distinct_pokemon_card_sets_for_series", {
        p_series: t,
      });
      if (e) {
        setError(e.message);
        setCardSetOptionsLoading(false);
        return null;
      }
      const names = filterOptionsByReleaseDate(data, "card_set");
      const released = pickNewestReleasedName(data, "card_set");

      const promoSeriesValues = PARENT_PROMO_SERIES[t.toUpperCase()] ?? [];
      if (promoSeriesValues.length > 0) {
        const { data: promoData } = await supabase
          .from("pokemon_card_images")
          .select("card_set, set_release_date")
          .in("series", promoSeriesValues)
          .not("card_set", "is", null);
        type Row = { card_set: string | null; set_release_date: string | null };
        const seen = new Set(names);
        for (const row of (promoData ?? []) as Row[]) {
          if (row.card_set && !seen.has(row.card_set)) {
            seen.add(row.card_set);
            names.push(row.card_set);
          }
        }
      }

      setCardSetOptions(names);
      setCardSetOptionsLoading(false);
      return { names, released };
    },
    [],
  );

  const updatePokemonCardFilter = useCallback(
    <K extends keyof PokemonCardFilters>(key: K, value: string) => {
      if (key === "name") {
        setPokemonCardFilters((prev) => ({
          ...EMPTY_POKEMON_CARD_FILTERS,
          sort: prev.sort,
          name: value,
        }));
      } else if (key === "card_set") {
        hasAutoSelectedNewestRef.current = true;
        setPokemonCardFilters((prev) => ({ ...prev, [key]: value, sort: "card_number" }));
      } else {
        setPokemonCardFilters((prev) => ({ ...prev, [key]: value }));
      }
      setPokemonCardsPage(1);
    },
    [],
  );

  const updatePokemonSortFilter = useCallback((value: CardSortOption) => {
    setPokemonCardFilters((prev) => ({ ...prev, sort: value }));
    setPokemonCardsPage(1);
  }, []);

  const updatePokemonSeriesFilter = useCallback(
    (value: string) => {
      hasAutoSelectedNewestRef.current = true;
      setPokemonCardFilters((prev) => ({ ...prev, series: value, card_set: "", sort: "card_number" }));
      setPokemonCardsPage(1);
      void loadCardSetsForSeries(value);
    },
    [loadCardSetsForSeries],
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

  const seriesQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-options"],
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_pokemon_series");
      if (e) throw e;
      return seriesFilterRowsFromRpc(data);
    },
  });

  const seriesFilterRows = useMemo(() => {
    const raw = seriesQuery.data ?? [];
    const smSet = new Set(SUN_AND_MOON_SERIES_VALUES as unknown as string[]);
    const xySet = new Set(XY_SERIES_VALUES as unknown as string[]);

    const isSmSeries = (s: string) => smSet.has(s) || s.toUpperCase().startsWith("SM");
    const isXySeries = (s: string) => xySet.has(s) || s.toUpperCase().startsWith("XY");
    const isSubsumedPromo = (s: string) => s.toUpperCase() in PROMO_PARENT_SERIES;

    const firstSmIdx = raw.findIndex((r) => isSmSeries(r.series));
    const firstXyIdx = raw.findIndex((r) => isXySeries(r.series));

    const cleaned = raw.filter((r) => !isSmSeries(r.series) && !isXySeries(r.series) && !isSubsumedPromo(r.series));

    const injections: Array<{ idx: number; entry: { series: string; label: string } }> = [];
    if (firstSmIdx !== -1) injections.push({ idx: firstSmIdx, entry: { series: SUN_AND_MOON_DISPLAY, label: SUN_AND_MOON_DISPLAY } });
    if (firstXyIdx !== -1) injections.push({ idx: firstXyIdx, entry: { series: XY_DISPLAY, label: XY_DISPLAY } });
    injections.sort((a, b) => b.idx - a.idx);

    const result = [...cleaned];
    for (const { idx, entry } of injections) {
      result.splice(Math.min(idx, result.length), 0, entry);
    }
    return result;
  }, [seriesQuery.data]);

  const pokemonFilterBootstrapped = seriesQuery.isFetched;

  const resetToDefaultFilters = useCallback(async () => {
    if (seriesFilterRows.length === 0) return;
    const newestSeries = seriesFilterRows[0]!.series;
    const result = await loadCardSetsForSeries(newestSeries);
    const newestSet = result?.released ?? result?.names[0] ?? "";
    setPokemonCardFilters((prev) => ({
      ...prev,
      name: "",
      card_number: "",
      series: newestSeries,
      card_set: newestSet,
      sort: "price_high",
    }));
    setPokemonCardsPage(1);
  }, [seriesFilterRows, loadCardSetsForSeries]);

  useEffect(() => {
    if (seriesFilterRows.length === 0) {
      if (pokemonFilterBootstrapped) setFiltersReady(true);
      return;
    }
    if (hasUrlFilters) {
      hasAutoSelectedNewestRef.current = true;
      setFiltersReady(true);
      const urlSeries = pokemonCardFiltersRef.current.series;
      if (urlSeries) void loadCardSetsForSeries(urlSeries);
      return;
    }
    if (storedFiltersApplied) {
      const stored = storedFiltersRef.current!;
      const newestSeries = seriesFilterRows[0]!.series;
      if (stored.series !== newestSeries) {
        // Populate the set dropdown for the stored series (grid already renders
        // with it via the initial filter state); the newest lookup below runs
        // separately and may override if it differs.
        void loadCardSetsForSeries(stored.series);
      }
      void loadCardSetsForSeries(newestSeries).then((result) => {
        if (hasAutoSelectedNewestRef.current) return;
        hasAutoSelectedNewestRef.current = true;
        const newestSet = result?.released ?? result?.names[0] ?? "";
        if (newestSeries !== stored.series || newestSet !== stored.card_set) {
          setPokemonCardFilters((prev) => ({
            ...prev,
            series: newestSeries,
            card_set: newestSet,
            sort: "price_high",
          }));
          setPokemonCardsPage(1);
        }
      });
      return;
    }
    void loadCardSetsForSeries(seriesFilterRows[0]!.series).then((result) => {
      if (hasAutoSelectedNewestRef.current) {
        setFiltersReady(true);
        return;
      }
      hasAutoSelectedNewestRef.current = true;
      const newestSeries = seriesFilterRows[0]!.series;
      const newestSet = result?.released ?? result?.names[0] ?? "";
      setPokemonCardFilters((prev) => ({
        ...prev,
        series: newestSeries,
        card_set: newestSet,
        sort: "price_high",
      }));
      setPokemonCardsPage(1);
      setFiltersReady(true);
    });
  }, [seriesFilterRows, loadCardSetsForSeries, pokemonFilterBootstrapped, storedFiltersApplied]);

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
  // Series/Set dropdowns — independent of each other by design (unlike the
  // singles filters, where the set list is scoped to the selected series).
  const [sealedSeries, setSealedSeries] = useState("");
  const [sealedSet, setSealedSet] = useState("");
  const [sealedSort, setSealedSort] = useState<SealedSortOption>("name_asc");
  const [sealedPage, setSealedPage] = useState(1);

  const sealedFilterOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-filter-options"],
    staleTime: 1000 * 60 * 30,
    enabled: catalogMode === "sealed",
    queryFn: async () => {
      const [seriesRes, setsRes] = await Promise.all([
        supabase.rpc("list_distinct_sealed_series"),
        supabase.rpc("list_distinct_sealed_card_sets"),
      ]);
      if (seriesRes.error) throw seriesRes.error;
      if (setsRes.error) throw setsRes.error;
      return {
        series: seriesFilterRowsFromRpc(seriesRes.data),
        sets: sealedSetNamesFromRpc(setsRes.data),
      };
    },
  });
  const sealedSeriesOptions = sealedFilterOptionsQuery.data?.series ?? [];
  const sealedSetOptions = sealedFilterOptionsQuery.data?.sets ?? [];

  const sealedGridQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-grid", sealedCategory, sealedName.trim(), sealedSeries, sealedSet, sealedSort, sealedPage],
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchSealedDashboardGrid({
        page: sealedPage,
        filters: { name: sealedName, category: sealedCategory, series: sealedSeries, card_set: sealedSet, sort: sealedSort },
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

  const gridQuery = useQuery({
    queryKey: gridQueryKeyFor(pokemonCardsPage, pokemonCardFilters, ownedCardIds, hotIds),
    enabled: filtersReady && (!gridQueryUnfiltered || hotIdsQuery.isFetched),
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchPokemonDashboardGrid({
        page: pokemonCardsPage,
        filters: pokemonCardFilters,
        hotIds,
        ownedCardIds,
      }),
  });

  const visibleGridData: DashboardGridQueryResult | undefined =
    frozenGridSnapshot !== null ? frozenGridSnapshot : (gridQuery.data ?? undefined);

  const setValueRankQuery = useQuery({
    queryKey: [
      "pokemon-dashboard-set-value-ranks",
      pokemonCardFilters.series.trim(),
      pokemonCardFilters.card_set.trim(),
    ],
    enabled: Boolean(pokemonCardFilters.card_set.trim()),
    staleTime: 1000 * 60 * 5,
    queryFn: () =>
      fetchSetValueRankIds({
        series: pokemonCardFilters.series,
        card_set: pokemonCardFilters.card_set.trim(),
      }),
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

  useEffect(() => {
    setFrozenGridSnapshot(null);
  }, [pokemonCardsPage, pokemonCardFilters]);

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
    if (seriesQuery.error) setError((seriesQuery.error as Error).message);
  }, [seriesQuery.error]);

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
  const gridIsLoading = frozenGridSnapshot === null && (gridQuery.isPending || gridQuery.isFetching);
  const catalogAwaitingFirstPaint = gridIsLoading;
  const filterOptionsLoading = seriesQuery.isPending;

  useEffect(() => {
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (ingestRunningRef.current) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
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

  useEffect(() => {
    let rafId: number | undefined;
    const pending = new Map<string, MarketSoldCompRow>();
    const flush = () => {
      rafId = undefined;
      if (pending.size === 0) return;
      pending.clear();
      void soldCompsQuery.refetch();
    };
    const ch = supabase
      .channel("market_sold_comps_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = payload.new as MarketSoldCompRow | null | undefined;
          const pid = row?.pokemon_card_image_id;
          if (!pid || !row?.card_type) {
            const oldId = (payload.old as { pokemon_card_image_id?: string } | undefined)?.pokemon_card_image_id;
            const fallbackIds = oldId ? [oldId] : pokemonCards.map((r) => r.id);
            void fetchSoldMarketCompsForIds(fallbackIds).then((soldMap) => {
              if (soldMap != null) void soldCompsQuery.refetch();
            });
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
  }, [pokemonCards, fetchSoldMarketCompsForIds, soldCompsQuery]);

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
            const snap = gridQueryDataRef.current;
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

  const sortLabel = SORT_LABELS[pokemonCardFilters.sort];

  // ── Inventory Grid redesign: unify singles/sealed into one grid render ──
  const isSealedMode = catalogMode === "sealed";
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
    if (trendFilter !== "all") {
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
      void loadCardSetsForSeries(pokemonCardFiltersRef.current.series);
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

        {/* ── Collection portfolio banner ───────────────────────────────────── */}
        {portfolioStats.totalOwned > 0 && (
          <section className="db-portfolio" aria-label="Collection portfolio">
            <div className="db-portfolio-main">
              <div className="db-portfolio-heading">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--pk-blue-600)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 3h18v4H3z" /><path d="M5 7v13a1 1 0 001 1h12a1 1 0 001-1V7" /><path d="M10 12h4" />
                </svg>
                <span className="db-portfolio-title">My Collection Portfolio</span>
                <span className="db-live-pill">LIVE</span>
                <Link to="/collection" className="db-portfolio-view-all" style={{ marginLeft: "auto" }}>
                  Full valuation →
                </Link>
              </div>
              <div className="db-portfolio-stats">
                <div className="db-portfolio-stat">
                  <div className="db-portfolio-stat-val">
                    {fmtCents(
                      catalogMode === "sealed"
                        ? portfolioStats.sealedValueCents
                        : portfolioStats.singlesValueCents,
                    )}
                  </div>
                  <div className="db-portfolio-stat-lbl">
                    {catalogMode === "sealed" ? "Sealed Products Value" : "Single Cards Value"}
                  </div>
                </div>
              </div>
            </div>
            <div className="db-portfolio-recent">
              <div className="db-portfolio-recent-lbl">Highest Value</div>
              <div className="db-portfolio-recent-items">
                {topOwnedItems.map((item) => (
                  <Link
                    key={item.id}
                    to={`/card/${item.id}`}
                    className="db-portfolio-mini-card"
                    title={item.name || undefined}
                  >
                    <CardImage
                      imageUrl={item.imageUrl}
                      name={item.name}
                      seed={item.id}
                      wrapperClassName="db-grad-art--mini"
                      iniClassName="db-grad-art-ini--sm"
                      showName={false}
                    />
                    <span className="db-portfolio-mini-name">{item.name}</span>
                    <span className="db-portfolio-mini-price">{fmtCents(item.priceCents)}</span>
                  </Link>
                ))}
                {ownedCardIds.length > 0 && (
                  <button
                    className="db-portfolio-view-all"
                    onClick={() => updatePokemonCardFilter("owned", "owned")}
                  >View all →</button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── Catalog mode toggle: singles vs. sealed products ─────────────── */}
        <div className="db-catalog-mode-row">
          <div className="db-catalog-mode-toggle" role="tablist" aria-label="Catalog type">
            <button
              type="button"
              role="tab"
              aria-selected={catalogMode === "singles"}
              className={catalogMode === "singles" ? "active" : ""}
              onClick={() => { setCatalogMode("singles"); clearSelected(); }}
            >
              Singles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={catalogMode === "sealed"}
              className={catalogMode === "sealed" ? "active" : ""}
              onClick={() => { setCatalogMode("sealed"); clearSelected(); }}
            >
              Sealed Products
            </button>
          </div>
        </div>
        {showCsvImport && sessionUserId && (
          <CollectionCsvImportModal
            userId={sessionUserId}
            defaultMode={catalogMode}
            onClose={() => setShowCsvImport(false)}
          />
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
                                {c.card_set ?? c.series ?? "—"}
                              </p>
                              <p className="hot-mover-meta text-muted text-sm">
                                {c.card_number ? `#${formatCardNumberDisplay(c.card_number)}` : "—"}
                                {c.rarity ? ` · ${c.rarity}` : ""}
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
                                if (!soldComp?.average_price_cents) return null;
                                const meta = soldSourceMeta(soldComp.source, soldComp.source_confidence);
                                const isEstimate = meta?.variant === "observed" || meta?.variant === "estimate";
                                const isPpt = soldComp.source === "pokemonpricetracker";
                                const staleness = soldStaleness(soldComp.updated_at);
                                const flagged = soldCompFlaggedForFinish(soldComp.average_price_cents, soldComp.card_type, c);
                                const trust = soldTrustFor(soldComp, soldComp.card_type, c);
                                return (
                                  <div className="hot-mover-price-row">
                                    <span className="hot-mover-price-label">{isPpt ? "PPT* last sold" : `eBay last sold${isEstimate ? " (est)" : ""}`}</span>
                                    <span
                                      className={`sold-value${staleness === "aging" ? " sold-value--aging" : staleness === "stale" ? " sold-value--stale" : ""}${flagged ? " sold-value--flagged" : ""}`}
                                      title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                                    >
                                      {fmtCents(soldComp.average_price_cents)}
                                      <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />
                                    </span>
                                  </div>
                                );
                              })()}
                            </Link>
                            {isCardOwned(c.id, collectionQuantities.data) && (
                              <span className="owned-indicator" aria-label="In your collection" title="In your collection" />
                            )}
                            {sessionUserId && hotMoverBellAllowed && (
                              <button
                                type="button"
                                className={`hot-mover-alert-toggle${findHotMoverAlert(userAlerts.data, c.id) ? " hot-mover-alert-toggle--active" : ""}`}
                                aria-label={
                                  findHotMoverAlert(userAlerts.data, c.id)
                                    ? "Stop alerting when this card enters Hot 24"
                                    : "Alert me when this card enters Hot 24"
                                }
                                title={
                                  findHotMoverAlert(userAlerts.data, c.id)
                                    ? "Alert on: entering Hot 24"
                                    : "Alert me when this card enters Hot 24"
                                }
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const existing = findHotMoverAlert(userAlerts.data, c.id);
                                  if (existing) {
                                    deleteAlert.mutate({ alertId: existing.id });
                                  } else {
                                    createAlert.mutate({
                                      cardId: c.id,
                                      cardType: "Normal",
                                      alertKind: "hot_mover_enter",
                                    });
                                  }
                                }}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill={findHotMoverAlert(userAlerts.data, c.id) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
                                </svg>
                              </button>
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
              {/* Series + Set dropdowns — deliberately independent: neither
                  scopes the other's options (unlike the singles filters). */}
              <div className="db-filter-field">
                <div className="db-filter-label">Series</div>
                <select
                  value={sealedSeries}
                  disabled={sealedFilterOptionsQuery.isPending}
                  onChange={(e) => { setSealedSeries(e.target.value); setSealedPage(1); }}
                  aria-label="Series"
                  aria-busy={sealedFilterOptionsQuery.isPending}
                >
                  <option value="">
                    {sealedFilterOptionsQuery.isPending ? "Loading series…" : "All series"}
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
                  disabled={sealedFilterOptionsQuery.isPending}
                  onChange={(e) => { setSealedSet(e.target.value); setSealedPage(1); }}
                  aria-label="Set"
                  aria-busy={sealedFilterOptionsQuery.isPending}
                >
                  <option value="">
                    {sealedFilterOptionsQuery.isPending ? "Loading sets…" : "All sets"}
                  </option>
                  {sealedSetOptions.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="db-filter-field db-filter-field--chips">
                <div className="db-filter-label">Category</div>
                <div className="db-chip-row" role="group" aria-label="Sealed product category">
                  {SEALED_CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className={`db-chip${sealedCategory === tab.key ? " db-chip--active" : ""}`}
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
            <div className="db-filter-field db-filter-field--name">
              <div className="db-filter-label">Name</div>
              <input
                value={pokemonCardFilters.name}
                onChange={(e) => updatePokemonCardFilter("name", e.target.value)}
                placeholder="Search cards…"
                autoComplete="off"
              />
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Series</div>
              <select
                value={pokemonCardFilters.series}
                disabled={!pokemonFilterBootstrapped}
                onChange={(e) => updatePokemonSeriesFilter(e.target.value)}
                aria-label="Series"
              >
                <option value="" disabled>
                  {seriesFilterRows.length === 0 ? "Loading series…" : "Select a series"}
                </option>
                {seriesFilterRows.map((r) => (
                  <option key={r.series} value={r.series}>{r.label}</option>
                ))}
              </select>
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Set</div>
              {pokemonFilterBootstrapped && pokemonCardFilters.series.trim() && !cardSetOptionsLoading && cardSetOptions.length === 1 ? (
                <div className="db-filter-readonly" aria-label="Set" title={cardSetOptions[0]}>
                  {pokemonCardFilters.series === SUN_AND_MOON_DISPLAY
                    ? stripSmPrefix(cardSetOptions[0])
                    : pokemonCardFilters.series === XY_DISPLAY
                      ? stripXyPrefix(cardSetOptions[0])
                      : cardSetOptions[0]}
                </div>
              ) : (
                <select
                  value={pokemonCardFilters.card_set}
                  disabled={!pokemonFilterBootstrapped || !pokemonCardFilters.series.trim() || cardSetOptionsLoading}
                  onChange={(e) => updatePokemonCardFilter("card_set", e.target.value)}
                  aria-busy={cardSetOptionsLoading}
                >
                  <option value="">
                    {!pokemonCardFilters.series.trim() ? "Choose a series first" : cardSetOptionsLoading ? "Loading sets…" : "All sets in series"}
                  </option>
                  {cardSetOptions.map((s) => (
                    <option key={s} value={s}>
                      {pokemonCardFilters.series === SUN_AND_MOON_DISPLAY
                        ? stripSmPrefix(s)
                        : pokemonCardFilters.series === XY_DISPLAY
                          ? stripXyPrefix(s)
                          : s}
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
            <div className="db-filter-spacer" />
            <div>
              <div className="db-filter-label db-filter-label--ghost">_</div>
              <button
                type="button"
                className="secondary"
                disabled={!pokemonFiltersActive}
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
              <strong>Source badges:</strong>{" "}
              <span className="sold-source-badge sold-source-badge--sold">eBay sold</span> real eBay sold history ·{" "}
              <span className="sold-source-badge sold-source-badge--observed">Observed</span> sales our listing tracking detected ·{" "}
              <span className="sold-source-badge sold-source-badge--estimate">Est.</span> third-party sold average via PokemonPriceTracker ·{" "}
              <span className="sold-source-badge sold-source-badge--estimate">Asking</span> median asking price — not sold data.
            </p>
            <p className="price-legend-row">
              <strong>Trust meter:</strong>{" "}
              <SoldTrustMeter assessment={{ tier: "high", label: "High", reasons: ["real or confirmed sold data, healthy sample, fresh"], flagged: false }} /> confirmed sold data, healthy sample, fresh ·{" "}
              <SoldTrustMeter assessment={{ tier: "medium", label: "Medium", reasons: ["inferred or third-party data"], flagged: false }} /> inferred or third-party data ·{" "}
              <SoldTrustMeter assessment={{ tier: "low", label: "Low", reasons: ["asking prices, thin sample, or stale value"], flagged: false }} /> asking prices, thin sample, or stale ·{" "}
              <SoldTrustMeter assessment={{ tier: "low", label: "Low", reasons: ["outside plausible range vs TCGplayer"], flagged: true }} /> implausible vs TCGplayer — under review.
            </p>
            <p className="price-legend-row">
              <strong>Sample size:</strong> <span className="sold-sample-count">12 sales</span> = how many sales the average is based on ·{" "}
              <span className="sold-sample-count sold-sample-count--thin">1 sale</span> = thin or low-confidence data (fewer than 3 sales, or inferred/unknown source).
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
                    : tcgplayerActiveFinishes({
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
                  const tcgMode = tcgModes[c.id] ?? "market";
                  const tcgSummaryPrimary =
                    isSealedMode
                      ? c.tcgplayer_price_cents
                      : tcgMode !== "market" && tcgDetailPrimary
                        ? (tcgMode === "low" ? tcgDetailPrimary.low_cents : tcgDetailPrimary.high_cents) ?? tcgPrimaryCents(tcgDetailPrimary)
                        : tcgDetailPrimary
                          ? tcgPrimaryCents(tcgDetailPrimary)
                          : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                  const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldMeta = soldComp ? soldSourceMeta(soldComp.source, soldComp.source_confidence) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c);
                  const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                  const ownedTotal = cardOwnedTotal(c.id, finishes, collectionQuantities.data);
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
                            <span className="db-card-name">{c.name}</span>
                            {ownedTotal > 0 && (
                              <div className="db-owned-badge-sm">
                                <svg width="7" height="9" viewBox="0 0 7 9" fill="currentColor">
                                  <path d="M0 0H7V9L3.5 7L0 9Z" />
                                </svg>
                                {ownedTotal}
                              </div>
                            )}
                          </div>
                          <div className="db-card-sub">
                            {isSealedMode
                              ? c.card_set
                              : <>{c.card_set} · {formatCardNumberDisplay(c.card_number)} · {c.rarity}</>}
                          </div>

                          {/* TCGplayer — primary/hero price */}
                          {finishes.length > 0 && (
                            <div className="db-card-prices">
                              <div className="db-card-prices-head">
                                <span className="db-card-prices-label">TCGplayer</span>
                                {!isSealedMode && tcgDetailPrimary && (
                                  <div className="db-tcg-mode-toggle" onClick={(e) => e.stopPropagation()}>
                                    {(["market", "low", "high"] as const).map((m) => (
                                      <button
                                        key={m}
                                        type="button"
                                        className={`db-tcg-mode-btn${tcgMode === m ? " db-tcg-mode-btn--active" : ""}`}
                                        disabled={
                                          (m === "low" && tcgDetailPrimary.low_cents == null) ||
                                          (m === "high" && tcgDetailPrimary.high_cents == null)
                                        }
                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setTcgMode(c.id, m); }}
                                      >
                                        {m === "market" ? "Mkt" : m === "low" ? "Low" : "Hi"}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="db-card-price-main-row">
                                <span className="db-card-price">{fmtCents(tcgSummaryPrimary)}</span>
                              </div>
                            </div>
                          )}

                          <div className="db-card-divider" />

                          {/* eBay sold — secondary price */}
                          <div className="db-card-prices">
                            <div className="db-card-prices-head">
                              <span className="db-card-prices-label">eBay Sold</span>
                              {soldMeta && (
                                <span
                                  className={`sold-source-badge sold-source-badge--${soldMeta.variant}`}
                                  title={
                                    soldFlagged
                                      ? SOLD_COMP_FLAGGED_TITLE
                                      : soldSourceTooltip(soldComp?.source, soldComp?.source_confidence, soldComp?.sample_size)
                                  }
                                >
                                  {soldMeta.label}
                                </span>
                              )}
                              {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                            </div>
                            <div className="db-card-price-main-row">
                              <span
                                className={`db-card-price db-card-price--sm sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                                title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                              >
                                {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                              </span>
                              {deltaPrimary != null && (
                                <span className={`db-delta-chip ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                                  {fmtTcgplayerDelta(deltaPrimary)}
                                </span>
                              )}
                            </div>
                            {soldComp && (soldComp.sample_size > 0 || soldComp.most_recent_sold_end_at) && (
                              <div className="db-card-last-sold">
                                {soldComp.sample_size > 0 && (
                                  <SoldSampleCount
                                    sampleSize={soldComp.sample_size}
                                    thin={soldComp.sample_size < THIN_SAMPLE_MIN || soldMeta?.variant === "estimate"}
                                  />
                                )}
                                {soldComp.sample_size > 0 && soldComp.most_recent_sold_end_at && " · "}
                                {soldComp.most_recent_sold_end_at && (
                                  <time dateTime={soldComp.most_recent_sold_end_at}>
                                    {formatRelativeAgo(soldComp.most_recent_sold_end_at)}
                                  </time>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </Link>

                      {/* Collection steppers outside the Link */}
                      {finishes.length > 0 && (
                        <div className="db-card-stepper-row" onClick={(e) => e.stopPropagation()}>
                          {finishes.map((finish) => (
                            <div key={finish} className="db-card-stepper-item">
                              <span className="db-card-stepper-lbl">
                                {isSealedMode ? "Qty" : finish === "Reverse Holo" ? "R.H." : finish}
                              </span>
                              <CollectionQuantityStepper
                                quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                                finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                                onAdjust={(delta) =>
                                  collectionAdjust.mutate(
                                    { cardId: c.id, cardType: finish, delta },
                                    { onError: (e) => setError(e.message) },
                                  )
                                }
                                onAddWithPrice={(opts) => handleAddWithPrice(c.id, finish, opts)}
                                onRequireAuth={stepperRequireAuth}
                              />
                            </div>
                          ))}
                          {!isSealedMode && (
                            <GradedQuickAdd
                              onAdjust={(company, grade) => handleGradedAdjust(c.id, company, grade)}
                              onAddWithPrice={(opts) => handleGradedAddWithPrice(c.id, opts)}
                              onRequireAuth={stepperRequireAuth}
                            />
                          )}
                        </div>
                      )}

                      {isCardOwned(c.id, collectionQuantities.data) && (
                        <span className="owned-indicator" aria-label="In your collection" title="In your collection" />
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
                    : tcgplayerActiveFinishes({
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
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldMeta = soldComp ? soldSourceMeta(soldComp.source, soldComp.source_confidence) : null;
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
                          {isCardOwned(c.id, collectionQuantities.data) && (
                            <span className="owned-indicator owned-indicator--sm" aria-label="In your collection" />
                          )}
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
                            {isSealedMode ? c.card_set : <>{c.card_set} · {formatCardNumberDisplay(c.card_number)}</>}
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
                            {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                            {deltaPrimary != null && (
                              <span className={`db-delta-chip db-delta-chip--sm ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                                {fmtTcgplayerDelta(deltaPrimary)}
                              </span>
                            )}
                          </div>
                          <div className="db-compact-source">
                            {soldMeta ? soldMeta.label : "—"}
                            {soldComp && soldComp.sample_size > 0 && (
                              <>
                                {" · "}
                                <SoldSampleCount
                                  sampleSize={soldComp.sample_size}
                                  thin={soldComp.sample_size < THIN_SAMPLE_MIN || soldMeta?.variant === "estimate"}
                                />
                              </>
                            )}
                            {" · "}
                            {soldComp?.most_recent_sold_end_at ? formatRelativeAgo(soldComp.most_recent_sold_end_at) : "—"}
                            {soldFlagged && <span title={SOLD_COMP_FLAGGED_TITLE}> ⚠</span>}
                          </div>
                        </div>
                      </Link>
                      <div className="db-compact-actions" onClick={(e) => e.stopPropagation()}>
                        {finishes.map((finish) => (
                          <CollectionQuantityStepper
                            key={finish}
                            quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                            finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                            onAdjust={(delta) =>
                              collectionAdjust.mutate(
                                { cardId: c.id, cardType: finish, delta },
                                { onError: (e) => setError(e.message) },
                              )
                            }
                            onAddWithPrice={(opts) => handleAddWithPrice(c.id, finish, opts)}
                            onRequireAuth={stepperRequireAuth}
                          />
                        ))}
                        {!isSealedMode && (
                          <GradedQuickAdd
                            onAdjust={(company, grade) => handleGradedAdjust(c.id, company, grade)}
                            onAddWithPrice={(opts) => handleGradedAddWithPrice(c.id, opts)}
                            onRequireAuth={stepperRequireAuth}
                          />
                        )}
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
                    : tcgplayerActiveFinishes({
                        tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                        tcgplayer_price_cents: c.tcgplayer_price_cents,
                      });
                  const primaryFinish = finishes[0] ?? null;
                  const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                  const tcgMode = tcgModes[c.id] ?? "market";
                  const tcgSummaryPrimary =
                    isSealedMode
                      ? c.tcgplayer_price_cents
                      : tcgMode !== "market" && tcgDetailPrimary
                        ? (tcgMode === "low" ? tcgDetailPrimary.low_cents : tcgDetailPrimary.high_cents) ?? tcgPrimaryCents(tcgDetailPrimary)
                        : tcgDetailPrimary
                          ? tcgPrimaryCents(tcgDetailPrimary)
                          : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                  const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                  const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                  const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                  const soldMeta = soldComp ? soldSourceMeta(soldComp.source, soldComp.source_confidence) : null;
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
                          {soldMeta && (
                            <span
                              className={`sold-source-badge sold-source-badge--${soldMeta.variant}`}
                              title={
                                soldFlagged
                                  ? SOLD_COMP_FLAGGED_TITLE
                                  : soldSourceTooltip(soldComp?.source, soldComp?.source_confidence, soldComp?.sample_size)
                              }
                            >
                              {soldMeta.label}
                            </span>
                          )}
                          {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                        </div>
                        <div className="db-list-sub">
                          {c.card_set} · {formatCardNumberDisplay(c.card_number)} · {c.rarity}
                        </div>
                      </div>
                      <div className="db-list-col--ebay">
                        <div
                          className={`db-list-price sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                          title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                        >
                          {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                        </div>
                        <div className="db-list-sub">
                          {soldComp && soldComp.sample_size > 0 && (
                            <>
                              <SoldSampleCount
                                sampleSize={soldComp.sample_size}
                                thin={soldComp.sample_size < THIN_SAMPLE_MIN || soldMeta?.variant === "estimate"}
                              />
                              {" · "}
                            </>
                          )}
                          {soldComp?.most_recent_sold_end_at ? formatRelativeAgo(soldComp.most_recent_sold_end_at) : "—"}
                        </div>
                      </div>
                      <div className="db-list-col--tcg">
                        {!isSealedMode && tcgDetailPrimary && (
                          <div className="db-tcg-mode-toggle db-tcg-mode-toggle--sm" onClick={(e) => e.stopPropagation()}>
                            {(["market", "low", "high"] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                className={`db-tcg-mode-btn${tcgMode === m ? " db-tcg-mode-btn--active" : ""}`}
                                disabled={
                                  (m === "low" && tcgDetailPrimary.low_cents == null) ||
                                  (m === "high" && tcgDetailPrimary.high_cents == null)
                                }
                                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setTcgMode(c.id, m); }}
                              >
                                {m === "market" ? "Mkt" : m === "low" ? "Low" : "Hi"}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="db-list-price db-list-price--tcg">{fmtCents(tcgSummaryPrimary)}</div>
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
                          quantity={collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0}
                          finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                          onAdjust={(delta) =>
                            collectionAdjust.mutate(
                              { cardId: c.id, cardType: finish, delta },
                              { onError: (e) => setError(e.message) },
                            )
                          }
                          onAddWithPrice={(opts) => handleAddWithPrice(c.id, finish, opts)}
                          onRequireAuth={stepperRequireAuth}
                        />
                      ))}
                      {!isSealedMode && (
                        <GradedQuickAdd
                          onAdjust={(company, grade) => handleGradedAdjust(c.id, company, grade)}
                          onAddWithPrice={(opts) => handleGradedAddWithPrice(c.id, opts)}
                          onRequireAuth={stepperRequireAuth}
                        />
                      )}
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
