import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyThemeToDocument, type Theme } from "./theme";
import { useDomain } from "./domainScope";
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
  SEALED_PRODUCTS_PAGE_SIZE,
  type PokemonCardImageRow,
  type PokemonCardFilters,
  type DashboardGridQueryResult,
  type CardSortOption,
  SEALED_DEFAULT_SORT,
  type SealedSortOption,
  type TrendFilterOption,
  type OwnedFilterOption,
  type NameSearchTier,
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
import { useCardRarities } from "./cardRarities";
import { useSearchLadder } from "./useSearchLadder";
import SearchSuggestionNotice from "./SearchSuggestionNotice";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import SoldTrustMeter from "./SoldTrustMeter";
import { Select } from "./ui";
// Lazy: keeps papaparse (and the modal) out of the entry chunk — fetched on first
// "Import CSV" open, which is signed-in-only.
const CollectionCsvImportModal = lazy(() => import("./CollectionCsvImportModal"));
import { useIsOperator } from "./useIsOperator";
import { useSignInPrompt } from "./SignInPrompt";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { tierAllowsGradedPrices } from "./tierConfig";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";
import CatalogGrid from "./CatalogGrid";
import { IconUpload, IconRefresh } from "./ui/icons";
import { useCatalogView } from "./useCatalogView";
import Top24Carousel from "./Top24Carousel";
import {
  SORT_LABELS,
  SEALED_PRODUCT_CARD_TYPE,
} from "./catalogTile";
import {
  SINGLES_SORT_CHIPS,
  SEALED_SORT_CHIPS,
  SINGLES_DEFAULT_SORT,
  renderSortChip,
  SEALED_CATEGORY_TABS,
  type SealedHotTab,
  seriesFilterRowsFromRpc,
  sealedSetNamesFromRpc,
  pickNewestReleasedName,
  filterOptionsByReleaseDate,
  RarityFilterField,
} from "./catalogFilters";

const MAX_DASHBOARD_PAGES_UNFILTERED = 50;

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


/**
 * A set to open the grid scoped to (the /sets drill-in, Phase 4). `card_set`
 * alone identifies a set catalog-wide and scopes the grid, so `series` (a series
 * GROUP key for singles; unused/"" for sealed) is only there to pre-select the
 * toolbar dropdown and may be "".
 */
export type InitialCardSet = {
  series: string;
  card_set: string;
  mode: "singles" | "sealed";
};

export type PokemonDashboardProps = {
  /** null = logged-out visitor (public browsing, 2026-07-16). */
  session: Session | null;
  theme: Theme;
  setTheme: React.Dispatch<React.SetStateAction<Theme>>;
  onSignOut: () => void | Promise<void>;
  /**
   * Additive display props (Phase 4). Every default preserves today's full
   * dashboard behavior, so nothing that renders <PokemonDashboard> without them
   * changes. The /sets drill-in passes showHot24/showCollectionQuickView/showIntro
   * = false and an initialCardSet to reuse the entire filter toolbar + grid.
   */
  showHot24?: boolean;
  showCollectionQuickView?: boolean;
  showIntro?: boolean;
  initialCardSet?: InitialCardSet | null;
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
  showHot24 = true,
  showCollectionQuickView = true,
  showIntro = true,
  initialCardSet = null,
}: PokemonDashboardProps) {
  // A singles drill-in seeds the singles filters + skips newest-default
  // resolution; a sealed drill-in opens in sealed mode with the set pre-picked.
  const singlesDrillIn = initialCardSet?.mode === "singles" ? initialCardSet : null;
  const sealedDrillIn = initialCardSet?.mode === "sealed" ? initialCardSet : null;
  // The in-page Singles/Sealed Products toggle was removed (redundant with the
  // sticky header's Cards/Sealed switch, useDomain) — outside a drill-in
  // (which is fixed to its own set's mode), this page's mode now follows that
  // global switch instead of carrying its own control.
  const [domain] = useDomain();
  const domainCatalogMode: "singles" | "sealed" = domain === "sealed" ? "sealed" : "singles";
  const queryClient = useQueryClient();
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const sessionUserId = session?.user?.id;
  const { isOperator } = useIsOperator(sessionUserId);
  // Logged-out clicks open an anchored "Sign in →" popover at the control
  // (not a jarring redirect — the link carries ?next= back here). Defined
  // only while logged out, so signed-in behavior stays one-click adjust.
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const csvSignInPrompt = useSignInPrompt("Sign in to import a collection CSV.");
  const stepperRequireAuth = sessionUserId ? undefined : collectionSignInPrompt.open;
  const [error, setError] = useState<string | null>(null);

  // Dashboard layout view — persisted to localStorage.
  // "compact" was removed 2026-07-30: it rendered the same fields as the list
  // view as one run-on text line, with no column headers and no Qty readout.
  const { view, setView } = useCatalogView();

  // Catalog mode — singles vs. sealed products. A drill-in is fixed to its own
  // set's mode; otherwise this follows the sticky header's Cards/Sealed switch
  // (domainCatalogMode, above) rather than carrying its own persisted choice.
  // Filters still reset on every mode change either way (2026-07-18 decision,
  // unaffected by where the mode itself comes from — see switchCatalogMode).
  const [catalogMode, setCatalogMode] = useState<"singles" | "sealed">(
    initialCardSet?.mode ?? domainCatalogMode,
  );

  const [pokemonCardsPage, setPokemonCardsPage] = useState(1);
  // Cached newest-set default (see module header note): when present, apply it
  // synchronously and mark filters ready so the grid query fires on first
  // render instead of waiting for the series/set RPCs.
  const [cachedDefaultFilters] = useState(readCachedDefaultFilters);
  // The resolved default VIEW (newest main series group + its newest released
  // set). Tracked in state as well as localStorage because the reset button
  // has to know what "default" currently means: unlike sealed, the singles
  // grid's default is a NARROWED view, so "series is set" is not evidence the
  // user filtered anything. Null until the cache or the RPC resolves one.
  const [defaultViewFilters, setDefaultViewFilters] = useState<CachedDefaultFilters | null>(
    () =>
      singlesDrillIn
        ? { series: singlesDrillIn.series, card_set: singlesDrillIn.card_set }
        : readCachedDefaultFilters(),
  );
  const rememberDefaultFilters = useCallback((v: CachedDefaultFilters) => {
    writeCachedDefaultFilters(v);
    setDefaultViewFilters(v);
  }, []);
  const [pokemonCardFilters, setPokemonCardFilters] = useState<PokemonCardFilters>(() => {
    if (singlesDrillIn) {
      return {
        ...EMPTY_POKEMON_CARD_FILTERS,
        series: singlesDrillIn.series,
        card_set: singlesDrillIn.card_set,
        sort: SINGLES_DEFAULT_SORT,
      };
    }
    return cachedDefaultFilters
      ? {
          ...EMPTY_POKEMON_CARD_FILTERS,
          series: cachedDefaultFilters.series,
          card_set: cachedDefaultFilters.card_set,
          sort: SINGLES_DEFAULT_SORT,
        }
      : { ...EMPTY_POKEMON_CARD_FILTERS };
  });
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
  // A singles drill-in already knows its set, so mark the newest-default
  // resolution as "done" (its RPC effect early-returns without stomping the
  // seeded set) and unblock the grid query immediately.
  const hasAutoSelectedNewestRef = useRef(singlesDrillIn !== null);
  const [filtersReady, setFiltersReady] = useState(
    singlesDrillIn !== null || cachedDefaultFilters !== null,
  );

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
  // Every owned-quantity read and stepper write on this page is scoped to the
  // app's active collection (collaborative binders) — the header's
  // BinderSwitcher and this grid must agree about which binder is being added to.
  const activeCollection = useActiveCollection(sessionUserId);
  const collectionQuantities = useCollectionQuantities(
    sessionUserId,
    activeCollection.collectionId,
  );
  // useQuickAdjustLot with "" as cardId so it works across all cards;
  // onSettled falls back to vars.cardId so the right card's lot cache is refreshed.
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, "", activeCollection);

  // Inventory Grid redesign — chip filters (Owned/Trend/Sort).
  // Row selection was removed 2026-07-30: the checkboxes on the grid rows fed
  // a bulk bar whose only control was "clear", so selecting rows could not
  // lead anywhere. If bulk actions arrive, they bring their own
  // selection state back with them.
  const [trendFilter, setTrendFilter] = useState<TrendFilterOption>("all");
  // Sealed grid has no server-side owned filter (unlike singles' pokemonCardFilters.owned) — filtered client-side on the current page.
  const [sealedOwnedFilter, setSealedOwnedFilter] = useState<OwnedFilterOption>("all");
  const { tier: subscriptionTier } = useSubscriptionTier(sessionUserId);

  /**
   * Write posture for the ACTIVE collection (collaborative binders). Only the
   * archived-binder case blocks; an unresolved membership list stays open so a
   * slow or failed `useMyCollections` can never disable the personal
   * collection's steppers — see `collectionWriteGate.ts`.
   */
  const collectionCaps = useCollectionCapabilities(
    activeCollection.collection,
    subscriptionTier,
    isOperator,
  );
  const cardWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteCards,
    activeCollection.collection?.name ?? null,
  );
  const importGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canImport,
    activeCollection.collection?.name ?? null,
  );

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

  // Singles drill-in (/sets): the newest-default RPC effect early-returns
  // (hasAutoSelectedNewestRef is pre-set), so it never loads the Set dropdown
  // options for the seeded series — do it once here so the toolbar reflects the
  // scoped set. Runs once; user interaction reloads options normally after.
  const initialSetOptionsLoadedRef = useRef(false);
  useEffect(() => {
    if (initialSetOptionsLoadedRef.current || !singlesDrillIn) return;
    initialSetOptionsLoadedRef.current = true;
    void loadCardSetsForSeriesGroup(singlesDrillIn.series);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  // Array-valued, so it cannot ride on updatePokemonCardFilter (string only).
  // Picking a rarity does NOT touch the sort: unlike a name/number lookup it
  // is a browse narrowing, not "I am holding this card".
  const updatePokemonRarityFilter = useCallback((next: string[]) => {
    setPokemonCardFilters((prev) => ({ ...prev, rarityValues: next }));
    setPokemonCardsPage(1);
  }, []);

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
    (
      page: number,
      filters: PokemonCardFilters,
      ownedIds: string[] = [],
      hotCardIds: string[] = [],
      // The relaxation-ladder rung. It MUST be in the key: without it,
      // climbing a rung would not refetch and the ladder would sit on tier 0's
      // empty answer forever.
      nameTier: NameSearchTier = 2,
    ) => [
      "pokemon-dashboard-grid",
      page,
      filters,
      nameTier,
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
    rememberDefaultFilters({ series: newestSeries, card_set: newestSet });
    setPokemonCardFilters((prev) => ({
      ...prev,
      name: "",
      card_number: "",
      rarityValues: [],
      series: newestSeries,
      card_set: newestSet,
      sort: SINGLES_DEFAULT_SORT,
      owned: "all",
    }));
    setPokemonCardsPage(1);
  }, [mainSeriesGroups, loadCardSetsForSeriesGroup, rememberDefaultFilters]);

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
      rememberDefaultFilters({ series: newestSeries, card_set: newestSet });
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
          sort: SINGLES_DEFAULT_SORT,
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
      rememberDefaultFilters({ series: newestSeries, card_set: newestSet });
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
          sort: SINGLES_DEFAULT_SORT,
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

  // Only the id list is needed here now — it still seeds the grid's hot-mover
  // highlighting below (gridQueryKeyFor / fetchPokemonDashboardGrid). The rich
  // Hot 24 data (cards/deltas/sold comps/ingest date) used to be fetched here
  // too, for the in-page carousel that rendered below; that carousel is now
  // Top24Carousel (shared with Home, see showHot24 below), which runs its own
  // copies of those queries, so duplicating them here would just be dead work.
  const hotIds = hotIdsQuery.data ?? [];

  // Sealed mode (Inventory Grid redesign) — shares the same Cards/Compact/List
  // grid as singles instead of the old tabbed "hot movers per category"
  // carousel. Category chip + name search + Name/Price sort, 25/page.
  const [sealedCategory, setSealedCategory] = useState<SealedHotTab>("all");
  const [sealedName, setSealedName] = useState("");
  // Series/Set dropdowns — one-way scoping (2026-07-25): the selected series
  // scopes the Set options (and clears the chosen set), but a chosen set
  // NEVER scopes the Series options.
  const [sealedSeries, setSealedSeries] = useState(sealedDrillIn?.series ?? "");
  const [sealedSet, setSealedSet] = useState(sealedDrillIn?.card_set ?? "");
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
    [catalogMode, resetToDefaultFilters],
  );

  // Follow the sticky header's Cards/Sealed switch once mounted (the initial
  // catalogMode state above already matched it on first render, so this only
  // fires on a later change — e.g. the reader flips the header switch while
  // /catalog is open). A drill-in ignores the global switch: it's scoped to
  // one set, whose mode is fixed by initialCardSet.
  useEffect(() => {
    if (initialCardSet) return;
    switchCatalogMode(domainCatalogMode);
  }, [domainCatalogMode, initialCardSet, switchCatalogMode]);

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
  }, []);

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

  // ── Relaxation ladder + typo correction (phases 1-3, useSearchLadder.ts) ──
  // One ladder per MODE — singles and sealed are different catalogs with
  // different filters, and only one is on screen at a time, so each resolves
  // its own tier (0 phrase -> 1 whole-word -> 2 prefix) and its own
  // correction. Each is keyed by its term PLUS its own filters, so a tier
  // resolved inside one set cannot leak into another and paging cannot
  // re-resolve anything.
  //
  // ONE opt-out list, page-level: "Search instead for X" is a statement about
  // the WORD, not about which grid was showing when it was clicked.
  const [suggestionOptOut, setSuggestionOptOut] = useState<readonly string[]>([]);
  // The rarity vocabulary: the Rarity dropdown's options AND the closed set
  // phase-5 routing matches typed words against. ONE read for both, so the
  // dropdown can never offer a value the matcher does not know.
  const rarityVocabulary = useCardRarities(catalogMode === "singles");
  const rarityOptions = rarityVocabulary.data?.options ?? [];
  const singlesTerm = pokemonCardFilters.name.trim();
  const sealedTerm = sealedName.trim();
  // `ownedCardIds.length` is in the singles scope key because the Owned filter
  // narrows the result set and the collection arrives asynchronously —
  // without it, a tier climbed before the collection loaded would be pinned
  // against a set of rows that did not exist yet. Sort and page are
  // deliberately absent: neither changes WHICH rows match.
  const singlesLadder = useSearchLadder({
    term: singlesTerm,
    scopeKey: JSON.stringify([
      "singles",
      pokemonCardFilters.series,
      pokemonCardFilters.card_set,
      pokemonCardFilters.card_number,
      pokemonCardFilters.rarityValues,
      pokemonCardFilters.owned,
      pokemonCardFilters.owned !== "all" ? ownedCardIds.length : 0,
    ]),
    enabled: catalogMode === "singles",
    optedOut: suggestionOptOut.includes(singlesTerm),
    // Routing is SINGLES ONLY (sealed rarity is blank / "Code Card" /
    // "Promo"), and an explicit dropdown pick WINS over an inferred one — the
    // same rule that makes an explicit sort beat the relevance default. With
    // a rarity already chosen, routing would search a rarity the toolbar does
    // not show.
    rarityRouting: pokemonCardFilters.rarityValues.length === 0,
  });
  const sealedLadder = useSearchLadder({
    term: sealedTerm,
    scopeKey: JSON.stringify(["sealed", sealedCategory, sealedSeries, sealedSet]),
    enabled: catalogMode === "sealed",
    optedOut: suggestionOptOut.includes(sealedTerm),
  });
  const activeLadderTerm = catalogMode === "sealed" ? sealedTerm : singlesTerm;
  const keepOriginalSearchTerm = useCallback(() => {
    const term = activeLadderTerm;
    if (!term) return;
    setSuggestionOptOut((prev) => (prev.includes(term) ? prev : [...prev, term]));
  }, [activeLadderTerm]);

  const sealedGridQuery = useQuery({
    // The tier is part of the key: without it, climbing a rung would not
    // refetch and the ladder would sit on tier 0's empty answer forever.
    queryKey: ["pokemon-dashboard-sealed-grid", sealedCategory, sealedLadder.name.trim(), sealedLadder.tier, sealedSeries, sealedSet, sealedSort, sealedPage],
    // Gated on sealed mode — previously this fetched on every dashboard mount
    // even while the Singles tab was active (nothing reads it there).
    enabled: catalogMode === "sealed" && sealedSearchSettled,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchSealedDashboardGrid({
        page: sealedPage,
        nameTier: sealedLadder.tier,
        filters: { name: sealedLadder.name, category: sealedCategory, series: sealedSeries, card_set: sealedSet, sort: sealedSort },
        signal,
      }),
  });

  const sealedGridTotal = sealedGridQuery.data?.total ?? 0;
  const sealedGridTotalPages = Math.max(1, Math.ceil(sealedGridTotal / SEALED_PRODUCTS_PAGE_SIZE));
  const sealedPageSafe = Math.min(sealedPage, sealedGridTotalPages);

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

  // What the singles grid actually searches on: the corrected spelling when a
  // correction is in force (ladder tier 3), otherwise the term exactly as
  // typed. The typed term stays the source of truth everywhere else — the
  // input, the ladder key, telemetry.
  const searchSuggestion = singlesLadder.suggestion;
  // BOTH halves of a rescue must be applied: the rewritten name AND the rarity
  // values it routed out of the term. Applying only the name would search
  // `charizard` with no rarity filter and quietly return the wrong rows.
  const routedRarityValues = singlesLadder.routedRarityValues;
  const effectiveGridFilters = useMemo(
    () =>
      singlesLadder.name === pokemonCardFilters.name && routedRarityValues.length === 0
        ? pokemonCardFilters
        : {
            ...pokemonCardFilters,
            name: singlesLadder.name,
            rarityValues:
              routedRarityValues.length > 0 ? routedRarityValues : pokemonCardFilters.rarityValues,
          },
    [pokemonCardFilters, singlesLadder.name, routedRarityValues],
  );
  const effectiveGridFiltersRef = useRef(effectiveGridFilters);
  effectiveGridFiltersRef.current = effectiveGridFilters;
  const singlesTierRef = useRef(singlesLadder.tier);
  singlesTierRef.current = singlesLadder.tier;

  // "Any rarity" while a rescue routed one is not a no-op: `rarityValues: []`
  // is ALSO the untouched default, so setting it to [] again changes nothing
  // the ladder can see and the routed value would keep winning in
  // effectiveGridFilters every render. Picking "Any" here is the user
  // rejecting the whole inferred rescue for this term — the same statement
  // "Search instead for X" makes — so it opts the term out exactly like that
  // does, which is also what stops a routed rarity from surviving a correction
  // it came bundled with.
  const handleRarityFilterChange = useCallback(
    (next: string[]) => {
      if (next.length === 0 && routedRarityValues.length > 0) keepOriginalSearchTerm();
      updatePokemonRarityFilter(next);
    },
    [routedRarityValues, keepOriginalSearchTerm, updatePokemonRarityFilter],
  );

  const gridQuery = useQuery({
    queryKey: gridQueryKeyFor(pokemonCardsPage, effectiveGridFilters, ownedCardIds, hotIds, singlesLadder.tier),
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
        filters: effectiveGridFilters,
        nameTier: singlesLadder.tier,
        seriesValues: selectedSeriesValues,
        hotIds,
        ownedCardIds,
        signal,
      }),
  });

  const visibleGridData: DashboardGridQueryResult | undefined =
    frozenGridSnapshot !== null ? frozenGridSnapshot : (gridQuery.data ?? undefined);

  // PSA 10 price hint gating is passed to CatalogGrid, which owns the query.
  // Paid-or-operator only — graded_card_sold_summaries RLS returns zero rows
  // for free/anon, so the grid skips the query entirely for them.
  const gradedHintsAllowed = tierAllowsGradedPrices(subscriptionTier) || isOperator;

  const loadPokemonCards = useCallback(async (_opts?: { silent?: boolean }) => {
    await gridQuery.refetch();
  }, [gridQuery]);

  const loadPokemonCardsRef = useRef(loadPokemonCards);
  loadPokemonCardsRef.current = loadPokemonCards;
  const ingestRunningRef = useRef(false);

  const prefetchDashboardQueries = useCallback(async () => {
    await queryClient.prefetchQuery({
      queryKey: ["pokemon-dashboard-hot-ids"],
      queryFn: async () => (await fetchHotMoverCardIds()) ?? [],
      staleTime: 1000 * 60 * 5,
    });
    const currentHotIds =
      queryClient.getQueryData<string[]>(["pokemon-dashboard-hot-ids"]) ?? [];
    // Effective (possibly typo-corrected) filters — the prefetch has to prime
    // the SAME key the live grid query reads, or it warms a cache nobody uses.
    await queryClient.prefetchQuery({
      queryKey: gridQueryKeyFor(
        pokemonCardsPageRef.current,
        effectiveGridFiltersRef.current,
        ownedCardIdsRef.current,
        currentHotIds,
        singlesTierRef.current,
      ),
      queryFn: () =>
        fetchPokemonDashboardGrid({
          page: pokemonCardsPageRef.current,
          filters: effectiveGridFiltersRef.current,
          nameTier: singlesTierRef.current,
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

  // Counted against the DEFAULT VIEW, not against an empty filter set — the
  // singles grid opens already narrowed to the newest series+set, so
  // pokemonFiltersActive (which measures "anything set at all") is true on a
  // pristine load and cannot drive a reset button. Series/set only count once
  // the default has resolved; before that they are not yet comparable, and
  // guessing would badge a grid nobody has touched.
  //
  // `relevance` is excluded deliberately: entering a search term selects it
  // automatically (see cardSearchQuery.ts), so counting it would charge the
  // user twice for one action.
  const singlesActiveFilterCount = useMemo(() => {
    const f = pokemonCardFilters;
    const d = defaultViewFilters;
    return (
      (f.name.trim() !== "" ? 1 : 0) +
      (f.card_number.trim() !== "" ? 1 : 0) +
      (f.rarityValues.length > 0 ? 1 : 0) +
      (d != null && f.series.trim() !== d.series ? 1 : 0) +
      (d != null && f.card_set.trim() !== d.card_set ? 1 : 0) +
      (f.owned !== "all" ? 1 : 0) +
      (trendFilter !== "all" ? 1 : 0) +
      (d != null && f.sort !== SINGLES_DEFAULT_SORT && f.sort !== "relevance" ? 1 : 0)
    );
  }, [pokemonCardFilters, defaultViewFilters, trendFilter]);
  const singlesFiltersActive = singlesActiveFilterCount > 0;

  // Echoes the parse of what is ACTUALLY being searched — the corrected
  // spelling when a typo correction is in force, otherwise the term as typed.
  // Echoing the typed term here would flatly contradict the correction notice
  // rendered just below it ("Searching “Charizrd”" under "Showing results for
  // “charizard”"), and the echo exists precisely so the query the grid runs is
  // never a secret.
  const cardSearchHint = useMemo(
    () => describeCardSearch(parseCardSearchQuery(effectiveGridFilters.name)),
    [effectiveGridFilters.name],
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

  // ── Feed each grid's outcome back into its ladder ─────────────────────────
  // `settled` has to be strict — success, not a placeholder, not fetching,
  // and the debounced search caught up — or the ladder climbs on an in-flight
  // answer or on a half-typed prefix. `empty` checks the ROWS as well as the
  // count, because both grids use count: "estimated" and a planner estimate of
  // 0 next to real rows would climb a rung for nothing.
  const singlesSettled =
    gridHasSettledData && gridSearchSettled && !gridQuery.isFetching;
  const singlesEmpty =
    (gridQuery.data?.total ?? 0) === 0 && (gridQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSingles } = singlesLadder;
  useEffect(() => {
    reportSingles(singlesSettled, singlesEmpty);
  }, [reportSingles, singlesSettled, singlesEmpty, singlesLadder.name, singlesLadder.tier]);

  const sealedSettled =
    sealedSearchSettled &&
    !sealedGridQuery.isFetching &&
    sealedGridQuery.isSuccess &&
    !sealedGridQuery.isPlaceholderData;
  const sealedEmpty =
    (sealedGridQuery.data?.total ?? 0) === 0 && (sealedGridQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSealed } = sealedLadder;
  useEffect(() => {
    reportSealed(sealedSettled, sealedEmpty);
  }, [reportSealed, sealedSettled, sealedEmpty, sealedLadder.name, sealedLadder.tier]);

  // A search that found nothing reports itself (migration 20261002000000).
  //
  // DRIVEN BY `typedExhausted`, i.e. the WHOLE LADDER came up empty for the
  // term as typed. That is a deliberate narrowing of what gets logged (phase
  // 3): a term rescued at tier 1 or 2 is no longer a failed search, and
  // logging it would fill the operator's list with queries that work. What
  // still logs is the genuine failure — nothing matched the words as typed, at
  // any precision — including when typo correction then rescues it, because
  // the spelling the user chose really did find nothing and a typo is exactly
  // what this log was built to surface.
  //
  // Still gated on the 2 s settle (loggableGridName), because a prefix the
  // user typed through is not a failed lookup. logZeroResultSearch() de-dupes
  // per session, so this fires once for the original term — and the corrected
  // spelling is never passed to it.
  useEffect(() => {
    if (isSealedMode) return;
    const query = loggableGridName.trim();
    if (!query || query !== pokemonCardFilters.name.trim()) return;
    if (!singlesLadder.typedExhausted) return;
    void logZeroResultSearch({
      query,
      hadSeriesFilter: pokemonCardFilters.series.trim() !== "",
      hadSetFilter: pokemonCardFilters.card_set.trim() !== "",
      catalogMode: "singles",
    });
  }, [
    isSealedMode,
    singlesLadder.typedExhausted,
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

      {/* ── Page intro + collection import ─────────────────────────────────── */}
      {showIntro && (
      <div className="db-intro">
        <div className="db-intro-copy">
          <p className="app-header-hero-tagline">Skip the estimate. See the trade.</p>
          <p className="app-header-positioning-tagline">Tuned for accuracy, not hype.</p>
        </div>
        <button
          type="button"
          className="secondary db-csv-import-btn"
          onClick={sessionUserId ? () => setShowCsvImport(true) : csvSignInPrompt.open}
          aria-label="Import CSV"
          /* Logged-out keeps the button live (it opens the sign-in popover);
             a signed-in user on an archived binder gets it disabled, with the
             reason, because there is nothing to sign into and the import
             would only be refused. */
          disabled={Boolean(sessionUserId) && importGate.blocked}
          title={
            Boolean(sessionUserId) && importGate.blocked
              ? (importGate.reason ?? "Import CSV")
              : "Import CSV"
          }
        >
          <IconUpload size={16} className="db-csv-import-icon" />
          <span className="db-csv-import-label">Import CSV</span>
        </button>
      </div>
      )}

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
        {showCollectionQuickView && (
          <CollectionQuickViewWidget
            userId={sessionUserId}
            catalogMode={catalogMode}
            collectionId={activeCollection.collectionId}
          />
        )}

        {showCsvImport && sessionUserId && (
          <Suspense fallback={null}>
            <CollectionCsvImportModal
              userId={sessionUserId}
              defaultMode={catalogMode}
              onClose={() => setShowCsvImport(false)}
              target={activeCollection}
              canImport={!importGate.blocked}
              blockedNote={importGate.note}
            />
          </Suspense>
        )}
        {collectionSignInPrompt.element}
        {csvSignInPrompt.element}

        {/* Hot 24 is now the same component Home uses (Top24Carousel) — shown
            in both catalog modes, same as before, since it tracks TCGplayer
            singles movers regardless of which mode the reader is browsing. */}
        {showHot24 && (
          <Top24Carousel
            userId={sessionUserId}
            collectionId={activeCollection.collectionId}
            binderId={activeCollection.binderId}
          />
        )}

        {/* The Singles/Sealed Products toggle that used to render here was
            removed — redundant with the sticky header's Cards/Sealed switch,
            which this page's catalogMode now follows (see domainCatalogMode
            + the effect near switchCatalogMode above). */}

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
                <Select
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
                </Select>
              </div>
              <div className="db-filter-field">
                <div className="db-filter-label">Set</div>
                <Select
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
                </Select>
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
            {/* Sealed gets the same auto-applied typo correction the singles
                grid does (phase 3) — the dictionary is built from every
                pokemon_card_images.name, so "surgng sparks" is correctable
                whichever catalog you are in. */}
            {sealedLadder.suggestion && (
              <SearchSuggestionNotice
                suggestion={sealedLadder.suggestion}
                onKeepOriginal={keepOriginalSearchTerm}
              />
            )}
          </div>
        )}

        {catalogMode === "singles" && (
        <>
        {/* ── Filter bar ───────────────────────────────────────────────────── */}
        <div className="db-filter-bar">
          {/* The omnibox gets a row to itself: it is the quickest way to a
              specific card, and sharing a line with four narrowing controls
              both shrank it and read as one filter among equals. The dropdowns
              are the browse path and sit below it.
              The parse hint under the input is absolutely positioned (so
              appearing/disappearing cannot reflow the field), so this row also
              has to open its own gap for it. */}
          <div className={`db-filter-row db-filter-row--search${cardSearchHint ? " db-filter-row--hinted" : ""}`}>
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
          </div>
          {/* Typo correction is AUTO-APPLIED, so it has to say so and offer the
              way back (searchSuggest.ts). It only ever appears after the term
              as typed already returned nothing. */}
          {searchSuggestion && (
            <SearchSuggestionNotice
              suggestion={searchSuggestion}
              onKeepOriginal={keepOriginalSearchTerm}
            />
          )}
          <div className="db-filter-row">
            {/* Two dropdowns over ONE filter (2026-07-29): Series holds the
                mainline eras, and the promo/special collections that used to be
                interleaved with them sit at the far end of the row, after Card #
                — they are the rarer errand, and burying them keeps the common
                Series → Set → Card # path unbroken. Both write the SAME
                pokemonCardFilters.series, so exactly one can be active; each
                shows its placeholder when the pick lives in the other. */}
            <div className="db-filter-field">
              <div className="db-filter-label">Series</div>
              <Select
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
              </Select>
            </div>
            <div className="db-filter-field">
              <div className="db-filter-label">Set</div>
              {pokemonFilterBootstrapped && pokemonCardFilters.series.trim() && !cardSetOptionsLoading && cardSetOptions.length === 1 ? (
                <div className="db-filter-readonly" aria-label="Set" title={cardSetOptions[0]}>
                  {setLabelForGroup(selectedSeriesGroupKey, cardSetOptions[0])}
                </div>
              ) : (
                <Select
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
                </Select>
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
            <RarityFilterField
              options={rarityOptions}
              // The value the GRID is using, not the raw filter state: when a
              // search routed a rarity, the dropdown must say so rather than
              // read "Any rarity" beside a grid that is clearly filtered.
              value={effectiveGridFilters.rarityValues}
              onChange={handleRarityFilterChange}
              loading={rarityVocabulary.isLoading}
            />
            <div className="db-filter-field">
              <div className="db-filter-label">Promos &amp; specials</div>
              <Select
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
              </Select>
            </div>
            {/* No reset control here: singles used to carry a "Clear" button
                at the end of this row, which read as clearing only the
                dropdowns beside it. It is now the same "Reset all filters &
                sort" button sealed uses, at the END of the chip row below —
                after every control it actually resets. */}
            <div className="db-filter-spacer" />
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
              : SINGLES_SORT_CHIPS.map((chip) =>
                  renderSortChip(chip, pokemonCardFilters.sort, updatePokemonSortFilter),
                )}
          </div>
          {/* Reset lives at the END of the last filter surface (after the
              Owned/Trend/Sort chips), not up in the toolbar — placed there it
              reads as resetting only the dropdowns beside it, when it in fact
              resets every filter AND the sort. Both modes carry it as of
              2026-07-30: singles had a "Clear" button parked among the
              dropdowns, which made exactly that wrong promise. The two modes
              differ only in what "default" means — sealed resets to nothing
              selected, singles to the newest series+set. */}
          <div className="db-chip-row-spacer" />
          <button
            type="button"
            className="db-reset-filters"
            disabled={isSealedMode ? !sealedFiltersActive : !singlesFiltersActive}
            onClick={() => {
              if (isSealedMode) clearSealedFilters();
              else void resetToDefaultFilters();
            }}
            aria-label="Reset all filters & sort"
            title={
              isSealedMode
                ? "Reset every filter and the sort back to their defaults"
                : "Reset every filter and the sort back to the default view — the newest set, priced high to low"
            }
          >
            <span className="db-reset-filters-icon" aria-hidden>
              <IconRefresh size={15} />
            </span>
            <span className="db-reset-filters-label">Reset all filters &amp; sort</span>
            {(isSealedMode ? sealedFiltersActive : singlesFiltersActive) && (
              <span className="db-reset-filters-count">
                {isSealedMode ? sealedActiveFilterCount : singlesActiveFilterCount}
              </span>
            )}
          </button>
        </div>

        <CatalogGrid
          rows={gridRowsFiltered}
          isSealedMode={isSealedMode}
          isLoading={gridLoadingUnified}
          isFetching={gridFetchingUnified}
          dataDefined={gridDataDefined}
          filterOptionsLoading={filterOptionsLoading}
          emptyTitle={`No ${isSealedMode ? "sealed products" : "cards"} match your filters`}
          emptyBody={
            isSealedMode
              ? "Try widening the search or category."
              : pokemonFiltersActive
                ? "Try widening the search, series, set or price range."
                : SHOW_REFRESH_CATALOG_BUTTON
                  ? 'No catalog cards yet. Use "Refresh catalog from tcgcsv (TCGPlayer)" above.'
                  : "No catalog cards yet. Run npm run refresh-pokemon-cards in listing-pipeline."
          }
          page={gridPageSafeUnified}
          totalPages={gridTotalPagesUnified}
          totalRaw={gridTotalRaw}
          pageSize={gridPageSize}
          onPageChange={setGridPageUnified}
          view={view}
          onViewChange={setView}
          sortLabel={isSealedMode ? sealedSortLabel : sortLabel}
          showSortLabel={isSealedMode ? true : pokemonCardFilters.sort !== "card_number"}
          cardSetFilter={isSealedMode ? "" : pokemonCardFilters.card_set}
          gradedHintsAllowed={gradedHintsAllowed}
          collectionQuantities={collectionQuantities.data}
          quickAdjustLot={quickAdjustLot}
          stepperRequireAuth={stepperRequireAuth}
          stepperBlockedReason={cardWriteGate.reason}
          onError={setError}
        />
      </section>

      {error && <p className="error">{error}</p>}
    </div>
  );
}
