import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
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
  fetchSeriesSetBrowser,
  fetchSetValueRankIds,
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
  type SetBrowserRow,
  type DashboardGridQueryResult,
  type CardSortOption,
  type OwnedFilterOption,
} from "./pokemonDashboardGridFetch";
import { supabase, supabaseAnonKey, supabaseUrl } from "./supabaseClient";
import {
  collectionKey,
  useCollectionAdjust,
  useCollectionQuantities,
} from "./useCollection";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import { soldSourceMeta, soldStaleness } from "./soldCompSource";

type MarketSoldCompRow = {
  id: string;
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  sample_size: number;
  updated_at: string;
  source: string | null;
  last_checked_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
};

const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, last_checked_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at";

/** When no catalog filters are applied, pagination UI is limited to this many pages. */
const MAX_DASHBOARD_PAGES_UNFILTERED = 50;
/** Column headers = marketplace (BIN comps live on card detail page only). */
const MARKETPLACE_COLUMNS = [
  {
    id: "tcgplayer" as const,
    label: "TCGplayer market",
    title:
      "TCGplayer's market-price estimate (what copies currently sell for there), synced from the catalog every 6 hours. Expand for low/high/direct.",
  },
] as const;

/** Only badge cards whose TCGplayer price is at or above this threshold. */
const SET_VALUE_RANK_MIN_CENTS = 100;

const SHOW_EBAY_CONNECTION = false;

const SHOW_REFRESH_CATALOG_BUTTON = false;


type ReleaseSortRow = { name: string; t: number | null };

/**
 * Series / set filter dropdowns: by max `set_release_date` (newest first), then name.
 * `sort_newest` comes from RPC; when missing or all null, order is A–Z (re-ingest + Edge deploy needed for dates).
 */
/** Series RPC returns `series`, optional `display_name` (TCGdex), `sort_newest`. */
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

/**
 * Returns the name of the most recently released item whose `sort_newest`
 * date is on or before today. Used to skip sets that are announced but
 * not yet released when auto-selecting the default view on load.
 */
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
    if (Number.isNaN(t) || t > now) continue; // skip future sets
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

/** Collector number as printed: `107/88`; normalizes spacing if stored as `107 / 88`. */
function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}

/** Signed TCGplayer snapshot delta (latest ingest vs previous). */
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

/** 1 → "1st", 2 → "2nd", 23 → "23rd" — for the set value rank tooltip. */
function isCardOwned(cardId: string, quantities: Record<string, number> | undefined): boolean {
  if (!quantities) return false;
  const prefix = `${cardId}::`;
  return Object.keys(quantities).some((k) => k.startsWith(prefix) && quantities[k] > 0);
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

/** Relative age from an ISO timestamp (e.g. catalog refresh, comps). */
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

function tcgDeltaFinishLabel(finish: TcgFinish): string {
  return finish === "Reverse Holo" ? "Rev Holo" : finish;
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

export type PokemonDashboardProps = {
  session: Session;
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

  /** Stable id so effects do not re-run on JWT refresh (new `session` object, same user). */
  const sessionUserId = session?.user?.id;
  const [error, setError] = useState<string | null>(null);
  const [ebayConnected, setEbayConnected] = useState(false);
  const [oauthTabPending, setOauthTabPending] = useState(false);
  const [pokemonCardsPage, setPokemonCardsPage] = useState(() => {
    const p = Number(searchParams.get("page"));
    return Number.isFinite(p) && p > 0 ? Math.floor(p) : 1;
  });
  const [pokemonCardFilters, setPokemonCardFilters] = useState<PokemonCardFilters>(() => {
    const sort = searchParams.get("sort");
    const validSorts: CardSortOption[] = ["card_number", "price_high", "price_low"];
    return {
      name: searchParams.get("name") ?? "",
      series: searchParams.get("series") ?? "",
      card_set: searchParams.get("set") ?? "",
      card_number: searchParams.get("number") ?? "",
      sort: validSorts.includes(sort as CardSortOption)
        ? (sort as CardSortOption)
        : "card_number",
      owned: "all",
    };
  });
  const pokemonCardFiltersRef = useRef(pokemonCardFilters);
  pokemonCardFiltersRef.current = pokemonCardFilters;
  /** Ensures the newest-set auto-selection only fires once on initial load. */
  const hasAutoSelectedNewestRef = useRef(false);
  /** True when the URL already carries explicit filter state (back-navigation from card detail). */
  const hasUrlFilters = Boolean(
    searchParams.get("series") || searchParams.get("name") || searchParams.get("set"),
  );

  // Keep URL in sync with filter state so browser back restores filters after card detail navigation.
  useEffect(() => {
    const p: Record<string, string> = {};
    if (pokemonCardFilters.name) p.name = pokemonCardFilters.name;
    if (pokemonCardFilters.series) p.series = pokemonCardFilters.series;
    if (pokemonCardFilters.card_set) p.set = pokemonCardFilters.card_set;
    if (pokemonCardFilters.card_number) p.number = pokemonCardFilters.card_number;
    if (pokemonCardFilters.sort !== "card_number") p.sort = pokemonCardFilters.sort;
    if (pokemonCardsPage > 1) p.page = String(pokemonCardsPage);
    setSearchParams(p, { replace: true });
  }, [pokemonCardFilters, pokemonCardsPage, setSearchParams]);
  const pokemonCardsPageRef = useRef(pokemonCardsPage);
  pokemonCardsPageRef.current = pokemonCardsPage;
  const gridQueryDataRef = useRef<DashboardGridQueryResult | undefined>(undefined);
  const pendingListingCatalogMetaRef = useRef<Partial<CatalogStatusRow> | null>(null);
  const [frozenGridSnapshot, setFrozenGridSnapshot] = useState<DashboardGridQueryResult | null>(
    null,
  );
  const [pokemonIngestBusy, setPokemonIngestBusy] = useState(false);
  const [pokemonIngestStatus, setPokemonIngestStatus] = useState("");
  const [cardSetOptions, setCardSetOptions] = useState<string[]>([]);
  const [cardSetOptionsLoading, setCardSetOptionsLoading] = useState(false);
  /** Per-cell expand: e.g. `${cardId}::${finish}::ebay-listed` */
  const [compBreakdownOpen, setCompBreakdownOpen] = useState<Record<string, boolean>>({});
  /** Owned quantities by `${cardId}::${finish}` + atomic adjust mutation. */
  const collectionQuantities = useCollectionQuantities(sessionUserId);
  const collectionAdjust = useCollectionAdjust(sessionUserId);

  const ownedCardIds = useMemo(() => {
    const qty = collectionQuantities.data;
    if (!qty) return [];
    const seen = new Set<string>();
    for (const key of Object.keys(qty)) {
      if (qty[key] > 0) seen.add(key.split("::")[0]);
    }
    return Array.from(seen);
  }, [collectionQuantities.data]);
  /** Bumps on an interval so “Xm ago” labels stay current (re-render only). */
  const [, setCompsTimeTick] = useState(0);

  /** Fetches set names for a series. Call when the user picks a series. */
  const loadCardSetsForSeries = useCallback(
    async (series: string): Promise<{ names: string[]; released: string | null } | null> => {
      if (!session) return null;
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

      // Append promo sets that belong under this parent series.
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
    [session],
  );

  const updatePokemonCardFilter = useCallback(
    <K extends keyof PokemonCardFilters>(key: K, value: string) => {
      if (key === "name") {
        // Typing in the name search resets all other filters so the search is clean.
        setPokemonCardFilters((prev) => ({
          ...EMPTY_POKEMON_CARD_FILTERS,
          sort: prev.sort,
          name: value,
        }));
      } else if (key === "card_set") {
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
      setPokemonCardFilters((prev) => ({ ...prev, series: value, card_set: "", sort: "card_number" }));
      setPokemonCardsPage(1);
      void loadCardSetsForSeries(value);
    },
    [loadCardSetsForSeries],
  );

  const toggleCompBreakdown = useCallback((key: string) => {
    setCompBreakdownOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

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
    (page: number, filters: PokemonCardFilters, ownedIds: string[] = []) => [
      "pokemon-dashboard-grid",
      page,
      filters,
      filters.owned !== "all" ? ownedIds : [],
    ] as const,
    [],
  );

  const catalogStatusQuery = useQuery({
    queryKey: LISTING_CATALOG_STATUS_QUERY_KEY,
    enabled: Boolean(sessionUserId),
    refetchOnWindowFocus: false,
    queryFn: fetchListingCatalogStatus,
  });

  const catalogGeneration = catalogStatusQuery.data?.generation ?? null;
  const ingestRunning = catalogStatusQuery.data?.ingest_running ?? false;

  const seriesQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-options"],
    enabled: Boolean(sessionUserId),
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

    // Inject virtual entries at the positions where the first real entry was.
    // Work highest index first so earlier splices don't shift later positions.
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

  /** Applies the default view: newest series + newest released set, sorted price high→low. */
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

  // On first load: auto-select the newest series + newest set so the grid opens on
  // the most recently released set rather than card-number order across all 250k cards.
  // Skipped when URL already carries filters (back-navigation from card detail).
  useEffect(() => {
    if (seriesFilterRows.length === 0) return;
    if (hasUrlFilters) {
      hasAutoSelectedNewestRef.current = true;
      const urlSeries = pokemonCardFiltersRef.current.series;
      if (urlSeries) void loadCardSetsForSeries(urlSeries);
      return;
    }
    void loadCardSetsForSeries(seriesFilterRows[0]!.series).then((result) => {
      if (hasAutoSelectedNewestRef.current) return;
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
    });
  }, [seriesFilterRows, loadCardSetsForSeries]);

  const hotIdsQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-ids"],
    queryFn: async () => (await fetchHotMoverCardIds()) ?? [],
    staleTime: 1000 * 60 * 5,
    enabled: Boolean(sessionUserId),
  });

  const hotIds = hotIdsQuery.data ?? [];

  const hotCardsQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-cards-v2", hotIds.join(",")],
    enabled: Boolean(sessionUserId) && hotIds.length > 0,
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
    enabled: Boolean(sessionUserId) && hotIds.length > 0,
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
    enabled: Boolean(sessionUserId) && hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("market_sold_comps")
        .select(SOLD_COMP_SELECT)
        .in("pokemon_card_image_id", hotIds);
      if (e) throw e;
      // Pick the highest-avg comp per card (most valuable finish wins).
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

  const hotIngestDatesQuery = useQuery({
    queryKey: ["pokemon-dashboard-hot-ingest-dates"],
    enabled: Boolean(sessionUserId),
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

  // True when user has picked a series but no set yet — show set browser instead of card grid.
  const showSetBrowser = Boolean(
    pokemonCardFilters.series.trim() && !pokemonCardFilters.card_set.trim(),
  );

  const gridQuery = useQuery({
    queryKey: gridQueryKeyFor(pokemonCardsPage, pokemonCardFilters, ownedCardIds),
    enabled: Boolean(sessionUserId) && !showSetBrowser,
    staleTime: 1000 * 60 * 5,
    // Keep the previous page's data (and its `total`) while the next page
    // loads so pokemonCardsTotalPages doesn't collapse to 1 mid-fetch and
    // clamp the page back to 1 (the spinner still shows via isFetching).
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

  // Set-wide value ranking (price high → low) so the rank badge stays stable
  // no matter which sort the user picks within a set.
  const setValueRankQuery = useQuery({
    queryKey: [
      "pokemon-dashboard-set-value-ranks",
      pokemonCardFilters.series.trim(),
      pokemonCardFilters.card_set.trim(),
    ],
    enabled: Boolean(sessionUserId && pokemonCardFilters.card_set.trim()),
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

  const setsBrowserQuery = useQuery({
    queryKey: ["series-set-browser", pokemonCardFilters.series],
    enabled: Boolean(sessionUserId) && showSetBrowser,
    staleTime: 1000 * 60 * 30,
    queryFn: () => fetchSeriesSetBrowser(pokemonCardFilters.series),
  });

  const soldCompsQuery = useQuery({
    queryKey: [
      "pokemon-dashboard-sold-comps",
      catalogGeneration ?? "ungated",
      (visibleGridData?.rows ?? []).map((r) => r.id).join(","),
    ],
    enabled: Boolean(sessionUserId && (visibleGridData?.rows?.length ?? 0) > 0),
    staleTime: 60_000,
    queryFn: async () => {
      const ids = (visibleGridData?.rows ?? []).map((r) => r.id);
      return (await fetchSoldMarketCompsForIds(ids)) ?? {};
    },
  });

  const loadPokemonCards = useCallback(async (_opts?: { silent?: boolean }) => {
    await gridQuery.refetch();
    await soldCompsQuery.refetch();
  }, [
    gridQuery,
    soldCompsQuery,
  ]);

  const loadPokemonCardsRef = useRef(loadPokemonCards);
  loadPokemonCardsRef.current = loadPokemonCards;
  const ingestRunningRef = useRef(false);

  // D6: hover/focus prefetch — pure DB read, no Edge calls.
  const prefetchTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prefetchInFlightRef = useRef(0);
  const MAX_PREFETCH_CONCURRENT = 3;
  const PREFETCH_DEBOUNCE_MS = 200;

  const prefetchCardDetail = useCallback(
    (cardId: string) => {
      // Clear any existing timer for this card.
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
    const hotIds =
      queryClient.getQueryData<string[]>(["pokemon-dashboard-hot-ids"]) ?? [];
    await queryClient.prefetchQuery({
      queryKey: gridQueryKeyFor(pokemonCardsPageRef.current, pokemonCardFiltersRef.current, ownedCardIdsRef.current),
      queryFn: () =>
        fetchPokemonDashboardGrid({
          page: pokemonCardsPageRef.current,
          filters: pokemonCardFiltersRef.current,
          hotIds,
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


  const loadSafeAccount = useCallback(async () => {
    const { data } = await supabase.from("lp_ebay_accounts_safe").select("*").maybeSingle();
    if (data && typeof data === "object") {
      const row = data as Record<string, unknown>;
      setEbayConnected(!!row.has_refresh_token);
      if (row.has_refresh_token) setOauthTabPending(false);
    } else {
      setEbayConnected(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setCompsTimeTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!SHOW_EBAY_CONNECTION) return;
    if (!session) return;
    void loadSafeAccount();
  }, [session, loadSafeAccount]);

  useEffect(() => {
    if (gridQuery.error) setError((gridQuery.error as Error).message);
  }, [gridQuery.error]);

  useEffect(() => {
    if (soldCompsQuery.error) setError((soldCompsQuery.error as Error).message);
  }, [soldCompsQuery.error]);


  const pokemonCards = visibleGridData?.rows ?? [];
  const pokemonCardsTotal = visibleGridData?.total ?? 0;
  // Show a loading state whenever the grid is fetching and we're not in a
  // frozen-snapshot Realtime refresh. This blocks stale IDB-cached data from
  // flashing before the correct cards arrive (e.g. on page refresh).
  const gridIsLoading = frozenGridSnapshot === null && (gridQuery.isPending || gridQuery.isFetching);
  const catalogAwaitingFirstPaint = gridIsLoading;
  const filterOptionsLoading = seriesQuery.isPending;
  useEffect(() => {
    setCompBreakdownOpen({});
  }, [pokemonCardsPage, pokemonCardFilters, catalogGeneration]);

  /** market_rss_cards: prefetch fresh grid/hot data without swapping the frozen on-screen snapshot. */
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
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "market_rss_cards" },
        schedule,
      )
      .subscribe();
    return () => {
      if (debounce) clearTimeout(debounce);
      void supabase.removeChannel(ch);
    };
  }, [queryClient, prefetchDashboardQueries]);

  /**
   * Sold comps: cell-only updates — keep card ordering and filters unchanged.
   * B5: merge incoming realtime payloads with rAF debounce so a cron burst
   * (up to 72 upserts) coalesces into a single React state update.
   * Falls back to a single-id re-select when payload.new is missing required
   * fields (RLS edge case or DELETE events).
   */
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
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = payload.new as MarketSoldCompRow | null | undefined;
          const pid = row?.pokemon_card_image_id;
          if (!pid || !row?.card_type) {
            // DELETE or missing columns — fall back to a targeted re-select for
            // the affected card if we can identify it, otherwise full page reload.
            const oldId = (payload.old as { pokemon_card_image_id?: string } | undefined)
              ?.pokemon_card_image_id;
            const fallbackIds = oldId ? [oldId] : pokemonCards.map((r) => r.id);
            void fetchSoldMarketCompsForIds(fallbackIds).then((soldMap) => {
              if (soldMap != null) void soldCompsQuery.refetch();
            });
            return;
          }
          pending.set(compKey(pid, row.card_type), row);
          if (rafId == null) {
            rafId = requestAnimationFrame(flush);
          }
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
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "listing_catalog_meta" },
        (payload) => {
          const next = payload.new as
            | { tcgcsv_ingest_running?: boolean; tcgcsv_catalog_generation?: number }
            | undefined;
          if (!next) return;
          pendingListingCatalogMetaRef.current = {
            ...(pendingListingCatalogMetaRef.current ?? {}),
            ...(typeof next.tcgcsv_catalog_generation === "number"
              ? { generation: next.tcgcsv_catalog_generation }
              : {}),
            ...(typeof next.tcgcsv_ingest_running === "boolean"
              ? { ingest_running: next.tcgcsv_ingest_running }
              : {}),
          };
          const wasRunning = ingestRunningRef.current;
          if (typeof next.tcgcsv_ingest_running === "boolean") {
            ingestRunningRef.current = next.tcgcsv_ingest_running;
          }
          if (
            wasRunning &&
            typeof next.tcgcsv_ingest_running === "boolean" &&
            !next.tcgcsv_ingest_running
          ) {
            const snap = gridQueryDataRef.current;
            setFrozenGridSnapshot((prev) => prev ?? snap ?? null);
            void queryClient.invalidateQueries({
              queryKey: ["pokemon-dashboard-series-options"],
            });
            void prefetchDashboardQueries();
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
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


  /** True when the current pick matches the top option in each dropdown (newest series + newest set in it). */
  const filtersMatchNewestByRelease = useMemo(() => {
    if (seriesFilterRows.length === 0) return false;
    if (pokemonCardFilters.series !== seriesFilterRows[0]!.series) return false;
    if (cardSetOptions.length === 0) return false;
    return pokemonCardFilters.card_set === cardSetOptions[0];
  }, [seriesFilterRows, cardSetOptions, pokemonCardFilters.series, pokemonCardFilters.card_set]);

  const pokemonCardsTotalPages = useMemo(() => {
    const uncapped = Math.max(
      1,
      Math.ceil(pokemonCardsTotal / POKEMON_CARDS_PAGE_SIZE),
    );
    if (pokemonFiltersActive) return uncapped;
    return Math.min(uncapped, MAX_DASHBOARD_PAGES_UNFILTERED);
  }, [pokemonFiltersActive, pokemonCardsTotal]);

  const pokemonCardsPageSafe = Math.min(pokemonCardsPage, pokemonCardsTotalPages);

  // Only clamp once real data for the current key has arrived — while a page
  // change is fetching, the total is a placeholder (or undefined) and clamping
  // would snap the page back to 1 before the new page's cards ever render.
  const gridHasSettledData = gridQuery.isSuccess && !gridQuery.isPlaceholderData;
  useEffect(() => {
    if (!gridHasSettledData) return;
    setPokemonCardsPage((p) => Math.min(p, pokemonCardsTotalPages));
  }, [pokemonCardsTotalPages, gridHasSettledData]);

  useEffect(() => {
    if (!oauthTabPending) return;
    const id = window.setInterval(() => void loadSafeAccount(), 2000);
    const onFocus = () => void loadSafeAccount();
    window.addEventListener("focus", onFocus);
    const maxWait = window.setTimeout(() => setOauthTabPending(false), 10 * 60_000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(maxWait);
      window.removeEventListener("focus", onFocus);
    };
  }, [oauthTabPending, loadSafeAccount]);

  async function refreshPokemonCatalog() {
    setError(null);
    const { data: { session: s } } = await supabase.auth.getSession();
    if (!s) {
      setError("Sign in first");
      return;
    }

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
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${s.access_token}`,
          },
          body: JSON.stringify({ startGroupIndex }),
        });
        const text = await res.text();
        let parsed: PokemonIngestResponse;
        try {
          parsed = JSON.parse(text) as PokemonIngestResponse;
        } catch {
          setError(`Catalog refresh failed (${res.status}). ${text.slice(0, 200)}`);
          return;
        }
        if (!res.ok) {
          const msg =
            parsed.errors?.join("; ") ??
            (typeof (parsed as { message?: string }).message === "string"
              ? (parsed as { message: string }).message
              : null) ??
            `Catalog refresh failed (${res.status})`;
          setError(msg);
          return;
        }

        if (parsed.partial && parsed.errors?.length) {
          for (const e of parsed.errors) {
            if (!warningNotes.includes(e)) warningNotes.push(e);
          }
        }

        totalRows += parsed.rowsUpserted ?? 0;
        setPokemonIngestStatus(
          `Batch ${batch}: ${parsed.rowsUpserted ?? 0} rows (groups ${parsed.startGroupIndex ?? "?"}–${
            parsed.endGroupIndex ?? "?"
            } of ${parsed.totalGroups ?? "?"})…`,
        );

        if (parsed.done === true) break;
        const next = parsed.nextStartGroupIndex;
        if (next == null || next < 0) break;
        startGroupIndex = next;
      }

      const warnSuffix =
        warningNotes.length > 0
          ? ` Some tcgcsv groups reported errors (${warningNotes.length}); details in browser console.`
          : "";
      if (warningNotes.length > 0) {
        console.warn("[catalog ingest] group warnings:", warningNotes);
      }

      setPokemonIngestStatus(
        `Finished ${batch} batch(es), ~${totalRows} row upserts. The list updates automatically.${warnSuffix}`,
      );
      setFrozenGridSnapshot(null);
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-series-options"] });
      void queryClient.invalidateQueries({ queryKey: LISTING_CATALOG_STATUS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-grid"] });
      void queryClient.invalidateQueries({ queryKey: ["pokemon-dashboard-hot-ids"] });
      void loadCardSetsForSeries(pokemonCardFiltersRef.current.series);
      void loadPokemonCards();
    } finally {
      setPokemonIngestBusy(false);
    }
  }

  async function connectEbay() {
    setError(null);
    const { data: { session: s } } = await supabase.auth.getSession();
    if (!s) {
      setError("Sign in first");
      return;
    }
    const { data, error: fnErr, response } = await supabase.functions.invoke<{
      url?: string;
      error?: string;
    }>("ebay-oauth-start", { method: "POST" });
    if (fnErr) {
      let msg = fnErr.message;
      if (response) {
        const t = await response.text();
        if (t) {
          try {
            const j = JSON.parse(t) as { error?: string; msg?: string };
            msg = j.error ?? j.msg ?? t;
          } catch {
            msg = t;
          }
        }
      }
      setError(msg);
      return;
    }
    if (!data?.url) return;
    const tab = window.open(data.url, "_blank", "noopener,noreferrer");
    if (!tab) {
      setError("Popup blocked — allow popups for this site, or try again.");
      return;
    }
    setOauthTabPending(true);
    void loadSafeAccount();
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    return (
      <p className="error">
        Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for this app.
      </p>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1 className="app-title">Pokemon Cards</h1>
        <div className="app-header-actions">
          <Link to="/billing" className="admin-nav-link">
            Billing
          </Link>
          <Link to="/admin" className="admin-nav-link">
            Ingest Health
          </Link>
          <button
            type="button"
            className="theme-toggle secondary"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
          >
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
          <p className="app-header-meta">
            Signed in as {session.user.email}{" "}
            <button type="button" className="secondary" onClick={() => void onSignOut()}>
              Sign out
            </button>
          </p>
        </div>
      </header>

      {SHOW_EBAY_CONNECTION && (
        <section>
          <h2>eBay connection</h2>
          {ebayConnected ? (
            <p className="ebay-connected">eBay account connected.</p>
          ) : (
            <>
              <button type="button" onClick={() => void connectEbay()}>
                Connect eBay account
              </button>
              {oauthTabPending && (
                <p className="text-muted text-sm" style={{ marginTop: "0.5rem" }}>
                  Finish signing in with eBay in the new tab, then close it. This page updates
                  automatically when the connection succeeds.
                </p>
              )}
            </>
          )}
          <p className="text-muted text-sm" style={{ marginTop: "0.5rem" }}>
            eBay sold prices use the Finding API via proxy (<code>EBAY_APP_ID</code>), driven by the queue worker (<code>market-sold-comps-queue-worker</code>).
          </p>
        </section>
      )}

      <section className="section-spaced">
        {SHOW_REFRESH_CATALOG_BUTTON && (
          <div className="ingest-actions">
            <button
              type="button"
              disabled={pokemonIngestBusy}
              onClick={() => void refreshPokemonCatalog()}
            >
              {pokemonIngestBusy
                ? "Refreshing catalog…"
                : "Refresh catalog from tcgcsv (TCGPlayer)"}
            </button>
            {pokemonIngestStatus && (
              <p className="ingest-status">{pokemonIngestStatus}</p>
            )}
          </div>
        )}
        {hotIds.length > 0 && (
          <>
          <section className="hot-movers-section" aria-label="Hot 24 — top price movers">
            <h2 className="hot-movers-heading">
              🔥 Hot 24{" "}
              <span className="hot-movers-subheading">
                Largest price change between each card's two most recent TCGplayer updates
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
                              {c.image_url ? (
                                <img src={c.image_url} alt={c.name} loading="lazy" />
                              ) : (
                                <div className="hot-mover-media--empty" />
                              )}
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
                              const meta = soldSourceMeta(soldComp.source);
                              const isEstimate = meta?.variant === "observed" || meta?.variant === "estimate";
                              const isPpt = soldComp.source === "pokemonpricetracker";
                              const staleness = soldStaleness(soldComp.updated_at);
                              return (
                                <div className="hot-mover-price-row">
                                  <span className="hot-mover-price-label">{isPpt ? "PPT* last sold" : `eBay last sold${isEstimate ? " (est)" : ""}`}</span>
                                  <span className={`sold-value${staleness === "aging" ? " sold-value--aging" : staleness === "stale" ? " sold-value--stale" : ""}`}>
                                    {fmtCents(soldComp.average_price_cents)}
                                  </span>
                                </div>
                              );
                            })()}
                          </Link>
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
        <div className="pokemon-dashboard-filters">
        <h3>Filters</h3>
        <p className="filter-intro">
          {showSetBrowser ? (
            <>
              Select a set to browse its cards. Use <strong>Clear filters</strong> to return to the
              newest set.
            </>
          ) : filtersMatchNewestByRelease ? (
            <>
              Default view is{" "}
              <strong>
                {seriesFilterRows.find((r) => r.series === pokemonCardFilters.series)?.label ??
                  pokemonCardFilters.series}
              </strong>{" "}
              /{" "}
              <strong>
                {pokemonCardFilters.series === SUN_AND_MOON_DISPLAY
                  ? stripSmPrefix(pokemonCardFilters.card_set)
                  : pokemonCardFilters.series === XY_DISPLAY
                    ? stripXyPrefix(pokemonCardFilters.card_set)
                    : pokemonCardFilters.card_set}
              </strong> (newest series, then newest set in that
              series, by <strong>set release date</strong> in your catalog), sorted by collector
              number.{" "}
              Choose another series to browse its sets. Use <strong>Clear filters</strong> to return
              here.
            </>
          ) : (
            <>
              Series and set are listed newest-to-oldest by <strong>set release date</strong>.
              Choose another series to browse its sets, or pick a set directly from the dropdown.
              Use <strong>Clear filters</strong> to return to the newest set.
            </>
          )}
        </p>
        <div className="filter-grid">
          <div>
            <label>Name</label>
            <input
              value={pokemonCardFilters.name}
              onChange={(e) => updatePokemonCardFilter("name", e.target.value)}
              placeholder="Card name"
              autoComplete="off"
            />
          </div>
          <div>
            <label>Series</label>
            <select
              value={pokemonCardFilters.series}
              disabled={!pokemonFilterBootstrapped}
              onChange={(e) => updatePokemonSeriesFilter(e.target.value)}
              aria-label="Series (required for set list)"
            >
              <option value="" disabled>
                {seriesFilterRows.length === 0 ? "Loading series…" : "Select a series"}
              </option>
              {seriesFilterRows.map((r) => (
                <option key={r.series} value={r.series}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Set</label>
            <select
              value={pokemonCardFilters.card_set}
              disabled={
                !pokemonFilterBootstrapped ||
                !pokemonCardFilters.series.trim() ||
                cardSetOptionsLoading
              }
              title={
                !pokemonCardFilters.series.trim()
                  ? "Choose a series first to load sets"
                  : cardSetOptionsLoading
                    ? "Loading sets for this series…"
                    : undefined
              }
              onChange={(e) => updatePokemonCardFilter("card_set", e.target.value)}
              aria-busy={cardSetOptionsLoading}
            >
              <option value="">
                {!pokemonCardFilters.series.trim()
                  ? "Choose a series first"
                  : cardSetOptionsLoading
                    ? "Loading sets…"
                    : "All sets in series"}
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
          </div>
          <div>
            <label>Card #</label>
            <input
              value={pokemonCardFilters.card_number}
              onChange={(e) => updatePokemonCardFilter("card_number", e.target.value)}
              placeholder="e.g. 4, 102/88"
              autoComplete="off"
            />
          </div>
          {pokemonCardFilters.series.trim() && (
            <div>
              <label>Sort</label>
              <select
                value={pokemonCardFilters.sort}
                onChange={(e) => updatePokemonSortFilter(e.target.value as CardSortOption)}
                aria-label="Sort cards"
              >
                {pokemonCardFilters.card_set.trim() ? (
                  <option value="card_number">Set number</option>
                ) : (
                  <option value="card_number">Default</option>
                )}
                <option value="price_high">Price: high to low</option>
                <option value="price_low">Price: low to high</option>
              </select>
            </div>
          )}
          <div>
            <label>Collection</label>
            <select
              value={pokemonCardFilters.owned}
              onChange={(e) =>
                updatePokemonCardFilter("owned", e.target.value as OwnedFilterOption)
              }
              aria-label="Filter by collection ownership"
            >
              <option value="all">All cards</option>
              <option value="owned">Owned</option>
              <option value="not_owned">Not owned</option>
            </select>
          </div>
          <div className="filter-actions">
            <button
              type="button"
              className="secondary"
              disabled={!pokemonFiltersActive}
              onClick={() => void resetToDefaultFilters()}
            >
              Clear filters
            </button>
          </div>
        </div>
        </div>

        <details className="price-legend">
          <summary className="price-legend-summary">
            <span className="price-legend-q" aria-hidden>?</span> What do these prices mean?
          </summary>
          <div className="price-legend-body text-sm">
            <dl className="price-legend-terms">
              <dt>Sold avg (eBay)</dt>
              <dd>
                Average of recent <em>actual sales</em> for that card + finish — the best signal of
                what it really sells for. Expand a price for sample size, range, and last sale.
              </dd>
              <dt>TCGplayer market</dt>
              <dd>
                TCGplayer&apos;s own market-price estimate, synced every 6 hours. Expand for
                low / high / direct prices.
              </dd>
              <dt>
                <span className="set-value-rank-badge set-value-rank-badge--legend">
                  <span className="set-value-rank-label">By price</span>
                  <span className="set-value-rank-line">
                    #X<span className="set-value-rank-of"> of Y</span>
                  </span>
                </span>
              </dt>
              <dd>
                This card has the Xth-highest TCGplayer price of the Y cards in the set. Only cards
                priced $1 or more get a badge, and the rank is fixed by price, so it stays the same
                even when you sort by card number.
              </dd>
            </dl>
            <p className="price-legend-row">
              <strong>Source badges:</strong>{" "}
              <span className="sold-source-badge sold-source-badge--sold">eBay sold</span> real eBay
              sold history ·{" "}
              <span className="sold-source-badge sold-source-badge--observed">Observed</span>{" "}
              sales our own listing tracking detected ·{" "}
              <span className="sold-source-badge sold-source-badge--tracker">Tracker</span>{" "}
              ungraded sold average via PokemonPriceTracker ·{" "}
              <span className="sold-source-badge sold-source-badge--estimate">Asking</span>{" "}
              median <em>asking</em> price of active listings — not sold data.
            </p>
            <p className="price-legend-row">
              <strong>Freshness:</strong> <span className="sold-value">normal</span> = updated within
              7 days · <span className="sold-value sold-value--aging">dimmed</span> = 7–21 days ·{" "}
              <span className="sold-value sold-value--stale">dotted underline</span> = over 21 days
              old. Hot 24 cards refresh automatically; other cards keep their last-known sold data.
            </p>
          </div>
        </details>

        {showSetBrowser && (
          setsBrowserQuery.isPending ? (
            <div className="catalog-loading-state">
              <div className="app-loading-spinner" aria-hidden />
              <p className="text-muted text-sm">Loading sets…</p>
            </div>
          ) : (setsBrowserQuery.data?.length ?? 0) === 0 ? (
            <p className="empty-state">No sets found for this series.</p>
          ) : (
            <div className="set-browser-grid">
              {(setsBrowserQuery.data ?? []).map((set: SetBrowserRow) => (
                <button
                  key={set.card_set}
                  type="button"
                  className="set-browser-tile"
                  onClick={() => updatePokemonCardFilter("card_set", set.card_set)}
                >
                  <div className="set-browser-tile-media">
                    {set.pack_image_url ? (
                      <img src={set.pack_image_url} alt={set.card_set} loading="lazy" />
                    ) : (
                      <div className="set-browser-tile-media--empty">
                        {pokemonCardFilters.series === SUN_AND_MOON_DISPLAY
                          ? stripSmPrefix(set.card_set)
                          : pokemonCardFilters.series === XY_DISPLAY
                            ? stripXyPrefix(set.card_set)
                            : set.card_set}
                      </div>
                    )}
                  </div>
                  <p className="set-browser-tile-name">
                    {pokemonCardFilters.series === SUN_AND_MOON_DISPLAY
                      ? stripSmPrefix(set.card_set)
                      : pokemonCardFilters.series === XY_DISPLAY
                        ? stripXyPrefix(set.card_set)
                        : set.card_set}
                  </p>
                  {set.set_release_date && (
                    <p className="set-browser-tile-date">
                      {new Date(set.set_release_date).toLocaleDateString(undefined, {
                        year: "numeric",
                        month: "short",
                      })}
                    </p>
                  )}
                </button>
              ))}
            </div>
          )
        )}
        {!showSetBrowser && (filterOptionsLoading || catalogAwaitingFirstPaint) && (
          <div className="catalog-loading-state">
            {filterOptionsLoading && !catalogAwaitingFirstPaint && (
              <p className="text-muted text-sm">Loading filter options…</p>
            )}
            {catalogAwaitingFirstPaint && (
              <>
                <div className="app-loading-spinner" aria-hidden />
                <p className="text-muted text-sm">Loading cards…</p>
              </>
            )}
          </div>
        )}
        {!showSetBrowser && !catalogAwaitingFirstPaint && visibleGridData !== undefined && (
        <div className="pokemon-card-grid">
          {pokemonCards.map((c) => {
            const finishes = tcgplayerActiveFinishes({
              tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
              tcgplayer_price_cents: c.tcgplayer_price_cents,
            });
            const setValueRankRaw =
              pokemonCardFilters.card_set.trim() && setValueRankById
                ? (setValueRankById.get(c.id) ?? null)
                : null;
            // Only badge cards with a TCGplayer price above the minimum threshold.
            const setValueRank =
              setValueRankRaw != null &&
              (c.tcgplayer_price_cents ?? 0) >= SET_VALUE_RANK_MIN_CENTS
                ? setValueRankRaw
                : null;
            return (
            <article
              key={c.id}
              className="pokemon-card"
              onMouseEnter={() => prefetchCardDetail(c.id)}
              onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
              onFocus={() => prefetchCardDetail(c.id)}
            >
              <Link
                to={`/card/${c.id}`}
                className="pokemon-card-detail-link"
                aria-label={`Open details for ${c.name}`}
              >
              <div className="pokemon-card-media">
                {setValueRank != null && (
                  <span
                    className="set-value-rank-badge"
                    aria-label={`By price: number ${setValueRank} of ${setValueRankTotal} — this card has the ${ordinal(setValueRank)}-highest price in the set`}
                    title={`This card has the ${ordinal(setValueRank)}-highest TCGplayer price of the ${setValueRankTotal} cards in this set. Rank stays the same no matter how you sort.`}
                  >
                    <span className="set-value-rank-label" aria-hidden>
                      By price
                    </span>
                    <span className="set-value-rank-line" aria-hidden>
                      #{setValueRank}
                      <span className="set-value-rank-of"> of {setValueRankTotal}</span>
                    </span>
                  </span>
                )}
                {c.image_url ? (
                  <img src={c.image_url} alt={c.name} loading="lazy" />
                ) : (
                  <div className="pokemon-card-media--empty">No image</div>
                )}
              </div>
              <h3 className="pokemon-card-title">{c.name}</h3>
              <ul className="pokemon-card-meta">
                <li>
                  <strong>Series:</strong> {c.series ?? "—"}
                </li>
                <li>
                  <strong>Set:</strong> {c.card_set ?? "—"}
                </li>
                <li>
                  <strong>#</strong> {formatCardNumberDisplay(c.card_number)}
                </li>
                <li>
                  <strong>Rarity:</strong> {c.rarity ?? "—"}
                </li>
              </ul>
              <p className="pokemon-card-fetched">
                {c.last_sold_comp_at ? (
                  <time dateTime={c.last_sold_comp_at} title={c.last_sold_comp_at}>
                    eBay sold: {formatRelativeAgo(c.last_sold_comp_at)}
                  </time>
                ) : (
                  <span title="No eBay sold data for this card yet">eBay sold: —</span>
                )}
              </p>
              </Link>
              {isCardOwned(c.id, collectionQuantities.data) && (
                <span className="owned-indicator" aria-label="In your collection" title="In your collection" />
              )}
              <div className="pokemon-card-comps-wrap">
                {finishes.length === 0 ? (
                  <p className="text-muted text-sm">
                    No TCGplayer finish prices — eBay comps are not tracked for this card.
                  </p>
                ) : (
                  <p className="pokemon-card-tcgplayer-delta text-sm" aria-label="TCGplayer price change since last catalog ingest">
                    <span className="text-muted">TCGplayer vs last fetch:</span>{" "}
                    {finishes.map((finish, idx) => (
                      <span key={finish}>
                        {idx > 0 && (
                          <span className="pokemon-card-tcgplayer-delta-sep" aria-hidden>
                            {" "}
                            ·{" "}
                          </span>
                        )}
                        <span
                          className={`pokemon-card-tcgplayer-delta-chip ${tcgplayerDeltaToneClass(tcgDeltaCentsForFinish(c, finish))}`}
                        >
                          {tcgDeltaFinishLabel(finish)}{" "}
                          {fmtTcgplayerDelta(tcgDeltaCentsForFinish(c, finish))}
                        </span>
                      </span>
                    ))}
                  </p>
                )}
                <table className="market-pricing-table">
                  <thead>
                    <tr className="comps-head-row">
                      <th scope="col">Finish</th>
                      {MARKETPLACE_COLUMNS.map((col) => (
                        <th key={col.id} scope="col" title={col.title}>
                          {col.label}
                        </th>
                      ))}
                      <th
                        scope="col"
                        title="How many copies of this card + finish are in your collection."
                      >
                        Owned
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {finishes.length === 0 ? (
                      <tr className="comps-finish-row">
                        <td colSpan={3} className="text-muted text-sm">
                          No finishes with TCGplayer prices.
                        </td>
                      </tr>
                    ) : (
                      finishes.map((finish) => {
                      const bkTcg = `${c.id}::${finish}::tcgplayer`;
                      const tcgOpen = !!compBreakdownOpen[bkTcg];
                      const tcgRaw = c.tcgplayer_prices_by_finish as
                        | Record<string, unknown>
                        | null
                        | undefined;
                      const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, finish);
                      const tcgSummary =
                        tcgPrimaryCents(tcgDetail) ??
                        (finish === "Normal" ? c.tcgplayer_price_cents : null);

                      return (
                        <tr key={finish} className="comps-finish-row">
                          <td>{finish}</td>
                          <td>
                            <div className="comp-metric-cell">
                              <button
                                type="button"
                                className="comp-metric-toggle"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  toggleCompBreakdown(bkTcg);
                                }}
                                aria-expanded={tcgOpen}
                                aria-label={
                                  tcgOpen
                                    ? "Hide TCGplayer price breakdown"
                                    : "Show TCGplayer price breakdown"
                                }
                              >
                                <span className="tabular-nums">{fmtCents(tcgSummary)}</span>
                                <span className="comp-metric-chevron" aria-hidden>
                                  {tcgOpen ? "▾" : "▸"}
                                </span>
                              </button>
                              {tcgOpen && (
                                <ul className="comp-breakdown-list">
                                  {tcgDetail ? (
                                    <>
                                      <li>Market: {fmtCents(tcgDetail.market_cents)}</li>
                                      <li>Low: {fmtCents(tcgDetail.low_cents)}</li>
                                      <li>High: {fmtCents(tcgDetail.high_cents)}</li>
                                      <li>Direct: {fmtCents(tcgDetail.direct_cents)}</li>
                                    </>
                                  ) : finish === "Normal" && c.tcgplayer_price_cents != null ? (
                                    <li>
                                      Market (catalog): {fmtCents(c.tcgplayer_price_cents)}
                                    </li>
                                  ) : (
                                    <li className="comp-breakdown-empty">No subtype prices yet</li>
                                  )}
                                </ul>
                              )}
                            </div>
                          </td>
                          <td className="collection-stepper-cell">
                            <CollectionQuantityStepper
                              quantity={
                                collectionQuantities.data?.[collectionKey(c.id, finish)] ?? 0
                              }
                              finishLabel={`${c.name} ${finish}`}
                              onAdjust={(delta) =>
                                collectionAdjust.mutate(
                                  { cardId: c.id, cardType: finish, delta },
                                  { onError: (e) => setError(e.message) },
                                )
                              }
                            />
                          </td>
                        </tr>
                      );
                    })
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          );
          })}
        </div>
        )}
        {!showSetBrowser && !catalogAwaitingFirstPaint && pokemonCardsTotal > 0 && visibleGridData !== undefined && (
          <div className="pagination-bar">
            <span className="tabular-nums">
              {(pokemonCardsPageSafe - 1) * POKEMON_CARDS_PAGE_SIZE + 1}–
              {Math.min(
                pokemonCardsPageSafe * POKEMON_CARDS_PAGE_SIZE,
                pokemonCardsTotal,
              )}{" "}
              of {pokemonCardsTotal}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={pokemonCardsPageSafe <= 1 || catalogAwaitingFirstPaint || gridQuery.isFetching}
              onClick={() => setPokemonCardsPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            {pokemonCardsTotalPages > 1 ? (
              <label className="pagination-page-inline">
                <span className="tabular-nums">Page</span>
                <select
                  id="pokemon-cards-page"
                  className="pagination-page-select"
                  value={pokemonCardsPageSafe}
                  disabled={catalogAwaitingFirstPaint || gridQuery.isFetching}
                  onChange={(e) => setPokemonCardsPage(Number(e.target.value))}
                  aria-label={`Page, ${pokemonCardsTotalPages} total`}
                >
                  {Array.from({ length: pokemonCardsTotalPages }, (_, i) => i + 1).map(
                    (p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ),
                  )}
                </select>
                <span className="tabular-nums">of {pokemonCardsTotalPages}</span>
              </label>
            ) : (
              <span className="tabular-nums">
                Page {pokemonCardsPageSafe} of {pokemonCardsTotalPages}
              </span>
            )}
            <button
              type="button"
              className="secondary"
              disabled={
                pokemonCardsPageSafe >= pokemonCardsTotalPages ||
                catalogAwaitingFirstPaint ||
                gridQuery.isFetching
              }
              onClick={() =>
                setPokemonCardsPage((p) => Math.min(pokemonCardsTotalPages, p + 1))
              }
            >
              Next
            </button>
          </div>
        )}
        {!showSetBrowser && !catalogAwaitingFirstPaint && pokemonCardsTotal === 0 && visibleGridData !== undefined && (
          <p className="empty-state">
            {pokemonFiltersActive
              ? "No cards match the current filters."
              : SHOW_REFRESH_CATALOG_BUTTON
                ? "No catalog cards yet. Use “Refresh catalog from tcgcsv (TCGPlayer)” above (or run migrations, then refresh)."
                : "No catalog cards yet. Run npm run refresh-pokemon-cards in listing-pipeline (or run migrations, then sync)."}
          </p>
        )}
      </section>

      {error && <p className="error">{error}</p>}
    </div>
  );
}
