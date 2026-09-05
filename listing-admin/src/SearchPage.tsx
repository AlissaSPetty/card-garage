import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Theme } from "./theme";
import CatalogGrid from "./CatalogGrid";
import { useCatalogView } from "./useCatalogView";
import {
  EMPTY_POKEMON_CARD_FILTERS,
  SEALED_DEFAULT_SORT,
  fetchPokemonDashboardGrid,
  fetchSealedDashboardGrid,
  usesSearchRelevanceOrder,
  type CardSortOption,
  type SealedSortOption,
  type OwnedFilterOption,
  type TrendFilterOption,
} from "./pokemonDashboardGridFetch";
import { SORT_LABELS, SEALED_PRODUCT_CARD_TYPE } from "./catalogTile";
import {
  SINGLES_SORT_CHIPS,
  SEALED_SORT_CHIPS,
  SINGLES_DEFAULT_SORT,
  renderSortChip,
  SEALED_CATEGORY_TABS,
  type SealedHotTab,
  seriesFilterRowsFromRpc,
  sealedSetNamesFromRpc,
  filterOptionsByReleaseDate,
} from "./catalogFilters";
import {
  fetchSeriesGroups,
  seriesGroupsByTier,
  seriesValuesForGroup,
  setLabelForGroup,
  type SeriesGroup,
} from "./seriesGroups";
import { supabase } from "./supabaseClient";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import { useSignInPrompt } from "./SignInPrompt";
import { useIsOperator } from "./useIsOperator";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { tierAllowsGradedPrices } from "./tierConfig";
import { logZeroResultSearch } from "./searchTelemetry";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

// Search results show a compact 8 per page, per section, before paginating —
// smaller than the dashboard's full-page grid (both fetches take a pageSize).
const SEARCH_PAGE_SIZE = 8;

// Set-dropdown label: drop any leading prefix up to and including the first
// ":" (e.g. "ME05: Pitch Black" → "Pitch Black"). Display only — the option
// value stays the full set name the grid filters on. Falls back to the
// original if stripping would leave nothing.
function stripSetColonPrefix(name: string): string {
  const i = name.indexOf(":");
  if (i < 0) return name;
  return name.slice(i + 1).trim() || name;
}

const OWNED_CHIPS: OwnedFilterOption[] = ["all", "owned", "not_owned"];
const OWNED_LABELS: Record<OwnedFilterOption, string> = {
  all: "All",
  owned: "Owned",
  not_owned: "Not owned",
};
const TREND_CHIPS: TrendFilterOption[] = ["all", "up", "down"];
const TREND_LABELS: Record<TrendFilterOption, string> = {
  all: "All trends",
  up: "Up",
  down: "Down",
};

/**
 * Dedicated search results page. The global site-header search routes here as
 * /search?q=<term> (it no longer seeds the dashboard's own browse filters).
 * Public/logged-out capable, matching the catalog's free posture. Shows singles
 * cards and sealed products in two independently-paginated sections, each
 * rendering the shared <CatalogGrid>, and each carries the SAME Series/Set/
 * Card#/Owned/Trend/Category filters and sort chips the dashboard toolbar does
 * (shared primitives in catalogFilters.tsx). The ?q= term is the base name
 * search; the omnibox parse + relevance sort apply inside fetchPokemonDashboard-
 * Grid, and the section filters AND on top of it.
 */
export default function SearchPage({ session }: Props) {
  // Read-only here: the global site header owns the search input on /search
  // (it acts as the single search bar), routing the term in via ?q=.
  const [searchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const trimmed = q.trim();
  const enabled = trimmed.length > 0;

  const { view, setView } = useCatalogView();
  const [singlesPage, setSinglesPage] = useState(1);
  const [sealedPage, setSealedPage] = useState(1);
  // Cards and sealed are shown one at a time behind a segmented toggle (both
  // queries still run so the tab counts are live) — stacking both sections
  // buried the sealed results below the fold. Defaults to Cards; the choice
  // persists across searches so a sealed shopper isn't bounced back each query.
  const [activeTab, setActiveTab] = useState<"cards" | "sealed">("cards");

  const sessionUserId = session?.user?.id;
  const { isOperator } = useIsOperator(sessionUserId);
  const { tier: subscriptionTier } = useSubscriptionTier(sessionUserId);
  const gradedHintsAllowed = tierAllowsGradedPrices(subscriptionTier) || isOperator;

  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = sessionUserId ? undefined : collectionSignInPrompt.open;
  // Scoped to the app's active collection (collaborative binders), same as the
  // dashboard grid — the two render the identical tiles and must add to the
  // same binder.
  const activeCollection = useActiveCollection(sessionUserId);
  const collectionQuantities = useCollectionQuantities(
    sessionUserId,
    activeCollection.collectionId,
  );
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, "", activeCollection);
  // Same write posture the dashboard grid uses — the two render identical
  // tiles, so they must refuse identically. Only a resolved, archived binder
  // blocks; see `collectionWriteGate.ts`.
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
  const [error, setError] = useState<string | null>(null);

  const ownedCardIds = useMemo(() => {
    const qty = collectionQuantities.data;
    if (!qty) return [];
    const seen = new Set<string>();
    for (const key of Object.keys(qty)) {
      if (qty[key] > 0) seen.add(key.split("::")[0]);
    }
    return Array.from(seen);
  }, [collectionQuantities.data]);

  // ── Singles section filters ────────────────────────────────────────────────
  const [singlesSeries, setSinglesSeries] = useState(""); // series GROUP key
  const [singlesSet, setSinglesSet] = useState("");
  const [singlesCardNumber, setSinglesCardNumber] = useState("");
  // The page is search-driven, so the initial sort is relevance (newest-set-
  // first); picking a Series/Set switches to the browse default, and the chips
  // pick an explicit order.
  const [singlesSort, setSinglesSort] = useState<CardSortOption>("relevance");
  const [singlesOwned, setSinglesOwned] = useState<OwnedFilterOption>("all");
  const [trendFilter, setTrendFilter] = useState<TrendFilterOption>("all");

  // ── Sealed section filters ─────────────────────────────────────────────────
  const [sealedSeries, setSealedSeries] = useState("");
  const [sealedSet, setSealedSet] = useState("");
  const [sealedCategory, setSealedCategory] = useState<SealedHotTab>("all");
  const [sealedSort, setSealedSort] = useState<SealedSortOption>(SEALED_DEFAULT_SORT);
  const [sealedOwned, setSealedOwned] = useState<OwnedFilterOption>("all");

  // ── Filter option data ──────────────────────────────────────────────────────
  const seriesGroupsQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-groups"],
    staleTime: 1000 * 60 * 30,
    queryFn: fetchSeriesGroups,
  });
  const seriesGroups = useMemo<SeriesGroup[]>(() => seriesGroupsQuery.data ?? [], [seriesGroupsQuery.data]);
  const mainSeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "main"), [seriesGroups]);
  const secondarySeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "secondary"), [seriesGroups]);
  const seriesBootstrapped = seriesGroupsQuery.isFetched;

  const selectedSeriesValues = useMemo(
    () => seriesValuesForGroup(seriesGroups, singlesSeries.trim()),
    [seriesGroups, singlesSeries],
  );
  const mainGroupSelectValue = mainSeriesGroups.some((g) => g.groupKey === singlesSeries.trim())
    ? singlesSeries.trim()
    : "";
  const secondaryGroupSelectValue = secondarySeriesGroups.some((g) => g.groupKey === singlesSeries.trim())
    ? singlesSeries.trim()
    : "";

  const singlesSetOptionsQuery = useQuery({
    queryKey: ["search-singles-set-options", singlesSeries.trim()],
    staleTime: 1000 * 60 * 30,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const t = singlesSeries.trim();
      const { data, error: e } = t
        ? await supabase.rpc("list_distinct_pokemon_card_sets_for_series_group", { p_group_key: t } as never)
        : await supabase.rpc("list_distinct_pokemon_card_sets");
      if (e) throw e;
      return filterOptionsByReleaseDate(data, "card_set");
    },
  });
  const singlesSetOptions = singlesSetOptionsQuery.data ?? [];

  const sealedSeriesOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-series-options"],
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_sealed_series");
      if (e) throw e;
      return seriesFilterRowsFromRpc(data);
    },
  });
  const sealedSetOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-set-options", sealedSeries.trim()],
    staleTime: 1000 * 60 * 30,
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

  // ── Filter mutators (mirror the dashboard's sort transitions) ───────────────
  const pickSinglesSeries = (value: string) => {
    setSinglesSeries(value);
    setSinglesSet("");
    // Picking a browse scope leaves relevance behind for the price default.
    setSinglesSort((prev) => (prev === "relevance" ? SINGLES_DEFAULT_SORT : prev));
    setSinglesPage(1);
  };
  const pickSinglesSet = (value: string) => {
    setSinglesSet(value);
    setSinglesSort((prev) => (prev === "relevance" ? SINGLES_DEFAULT_SORT : prev));
    setSinglesPage(1);
  };

  const resetSinglesFilters = () => {
    setSinglesSeries("");
    setSinglesSet("");
    setSinglesCardNumber("");
    setSinglesSort("relevance");
    setSinglesOwned("all");
    setTrendFilter("all");
    setSinglesPage(1);
  };
  const resetSealedFilters = () => {
    setSealedSeries("");
    setSealedSet("");
    setSealedCategory("all");
    setSealedSort(SEALED_DEFAULT_SORT);
    setSealedOwned("all");
    setSealedPage(1);
  };

  const singlesFilterCount =
    (singlesSeries.trim() !== "" ? 1 : 0) +
    (singlesSet.trim() !== "" ? 1 : 0) +
    (singlesCardNumber.trim() !== "" ? 1 : 0) +
    (singlesSort !== "relevance" ? 1 : 0) +
    (singlesOwned !== "all" ? 1 : 0) +
    (trendFilter !== "all" ? 1 : 0);
  const sealedFilterCount =
    (sealedSeries.trim() !== "" ? 1 : 0) +
    (sealedSet.trim() !== "" ? 1 : 0) +
    (sealedCategory !== "all" ? 1 : 0) +
    (sealedSort !== SEALED_DEFAULT_SORT ? 1 : 0) +
    (sealedOwned !== "all" ? 1 : 0);

  // Reset each section to page 1 when the query or its filters change.
  useEffect(() => {
    setSinglesPage(1);
  }, [trimmed, singlesSeries, singlesSet, singlesCardNumber, singlesSort, singlesOwned]);
  useEffect(() => {
    setSealedPage(1);
  }, [trimmed, sealedSeries, sealedSet, sealedCategory, sealedSort]);

  // A group filter with no set can only be applied once the group's raw series
  // values are known — mirrors the dashboard's seriesValuesResolved gate.
  const singlesSeriesValuesResolved =
    !singlesSeries.trim() || singlesSet.trim() !== "" || selectedSeriesValues.length > 0;

  const singlesQuery = useQuery({
    queryKey: [
      "search-singles",
      trimmed,
      singlesPage,
      singlesSeries,
      singlesSet,
      singlesCardNumber,
      singlesSort,
      singlesOwned,
      singlesOwned !== "all" ? ownedCardIds : [],
    ],
    enabled: enabled && singlesSeriesValuesResolved,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPokemonDashboardGrid({
        page: singlesPage,
        pageSize: SEARCH_PAGE_SIZE,
        filters: {
          ...EMPTY_POKEMON_CARD_FILTERS,
          name: trimmed,
          card_number: singlesCardNumber,
          series: singlesSeries,
          card_set: singlesSet,
          sort: singlesSort,
          owned: singlesOwned,
        },
        seriesValues: selectedSeriesValues,
        hotIds: [],
        ownedCardIds,
        signal,
      }),
  });

  const sealedQuery = useQuery({
    queryKey: ["search-sealed", trimmed, sealedPage, sealedSeries, sealedSet, sealedCategory, sealedSort],
    enabled,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchSealedDashboardGrid({
        page: sealedPage,
        pageSize: SEARCH_PAGE_SIZE,
        filters: {
          name: trimmed,
          category: sealedCategory,
          series: sealedSeries,
          card_set: sealedSet,
          sort: sealedSort,
        },
        signal,
      }),
  });

  useEffect(() => {
    if (singlesQuery.error) setError((singlesQuery.error as Error).message);
    else if (sealedQuery.error) setError((sealedQuery.error as Error).message);
  }, [singlesQuery.error, sealedQuery.error]);

  // Per-section zero-result logging — a settled, non-placeholder empty result
  // for a real query is the only signal an operator gets that search failed.
  useEffect(() => {
    if (!enabled) return;
    if (singlesQuery.isFetching || !singlesQuery.isSuccess || singlesQuery.isPlaceholderData) return;
    if ((singlesQuery.data?.total ?? 0) > 0) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: singlesSeries.trim() !== "",
      hadSetFilter: singlesSet.trim() !== "",
      catalogMode: "singles",
    });
  }, [enabled, trimmed, singlesSeries, singlesSet, singlesQuery.isFetching, singlesQuery.isSuccess, singlesQuery.isPlaceholderData, singlesQuery.data]);
  useEffect(() => {
    if (!enabled) return;
    if (sealedQuery.isFetching || !sealedQuery.isSuccess || sealedQuery.isPlaceholderData) return;
    if ((sealedQuery.data?.total ?? 0) > 0) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: sealedSeries.trim() !== "",
      hadSetFilter: sealedSet.trim() !== "",
      catalogMode: "sealed",
    });
  }, [enabled, trimmed, sealedSeries, sealedSet, sealedQuery.isFetching, sealedQuery.isSuccess, sealedQuery.isPlaceholderData, sealedQuery.data]);

  // Owned/Trend chips filter the current page client-side (the queries are
  // server-paginated), matching the dashboard.
  const singlesRows = (singlesQuery.data?.rows ?? []).filter((c) => {
    if (trendFilter === "all") return true;
    const sign = c.tcgplayer_card_price_delta_sign ?? 0;
    if (trendFilter === "up") return sign > 0;
    if (trendFilter === "down") return sign < 0;
    return true;
  });
  const sealedRows = (sealedQuery.data?.rows ?? []).filter((c) => {
    if (sealedOwned === "all") return true;
    const owned = (collectionQuantities.data?.[collectionKey(c.id, SEALED_PRODUCT_CARD_TYPE)] ?? 0) > 0;
    return sealedOwned === "owned" ? owned : !owned;
  });

  const singlesTotal = singlesQuery.data?.total ?? 0;
  const singlesPages = Math.max(1, Math.ceil(singlesTotal / SEARCH_PAGE_SIZE));
  const sealedTotal = sealedQuery.data?.total ?? 0;
  const sealedPages = Math.max(1, Math.ceil(sealedTotal / SEARCH_PAGE_SIZE));

  const singlesSortLabel =
    singlesSort === "relevance" &&
    !usesSearchRelevanceOrder({ ...EMPTY_POKEMON_CARD_FILTERS, name: trimmed, card_set: singlesSet })
      ? "best match"
      : SORT_LABELS[singlesSort];

  function OwnedChips({ value, onChange }: { value: OwnedFilterOption; onChange: (v: OwnedFilterOption) => void }) {
    return (
      <div className="db-chip-row" role="group" aria-label="Owned filter">
        {OWNED_CHIPS.map((k) => (
          <button
            key={k}
            type="button"
            className={`db-chip${value === k ? " db-chip--active" : ""}`}
            onClick={() => onChange(k)}
          >
            {OWNED_LABELS[k]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <main className="search-page">
        {!enabled ? (
          <p className="text-muted search-page-hint">
            Type a card name or number (e.g. “Charizard 199/165”) to search the catalog.
          </p>
        ) : (
          <>
            <h1 className="search-page-title">
              Results for <span className="search-page-q">“{trimmed}”</span>
            </h1>

            {/* Segmented toggle — keeps sealed above the fold as a labelled,
                counted tab instead of buried under the cards grid. */}
            <div className="db-catalog-mode-row db-catalog-mode-row--left">
              <div className="db-catalog-mode-toggle" role="tablist" aria-label="Result type">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "cards"}
                  className={activeTab === "cards" ? "active" : ""}
                  onClick={() => setActiveTab("cards")}
                >
                  Cards{singlesQuery.data !== undefined ? ` · ${singlesTotal}` : ""}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "sealed"}
                  className={activeTab === "sealed" ? "active" : ""}
                  onClick={() => setActiveTab("sealed")}
                >
                  Sealed products{sealedQuery.data !== undefined ? ` · ${sealedTotal}` : ""}
                </button>
              </div>
            </div>

            {/* ── Cards ────────────────────────────────────────────────────── */}
            {activeTab === "cards" && (
            <section className="search-section" aria-label="Cards">
              <h2 className="search-section-title">Cards</h2>

              <div className="db-filter-bar sp-filter-bar">
                <div className="db-filter-row">
                  <div className="db-filter-field">
                    <div className="db-filter-label">Series</div>
                    <select
                      value={mainGroupSelectValue}
                      disabled={!seriesBootstrapped}
                      onChange={(e) => pickSinglesSeries(e.target.value)}
                      aria-label="Series"
                    >
                      <option value="">
                        {mainSeriesGroups.length === 0 ? "Loading series…" : "All series"}
                      </option>
                      {mainSeriesGroups.map((g) => (
                        <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Set</div>
                    <select
                      value={singlesSet}
                      disabled={!seriesBootstrapped || singlesSetOptionsQuery.isPending}
                      onChange={(e) => pickSinglesSet(e.target.value)}
                      aria-label="Set"
                      aria-busy={singlesSetOptionsQuery.isPending}
                    >
                      <option value="">
                        {singlesSetOptionsQuery.isPending
                          ? "Loading sets…"
                          : singlesSeries.trim()
                            ? "All sets in series"
                            : "All sets"}
                      </option>
                      {singlesSetOptions.map((s) => (
                        <option key={s} value={s}>{stripSetColonPrefix(setLabelForGroup(singlesSeries.trim(), s))}</option>
                      ))}
                    </select>
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Card #</div>
                    <input
                      value={singlesCardNumber}
                      onChange={(e) => setSinglesCardNumber(e.target.value)}
                      placeholder="e.g. 4, 102/88"
                      autoComplete="off"
                    />
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Promos &amp; specials</div>
                    <select
                      value={secondaryGroupSelectValue}
                      disabled={!seriesBootstrapped}
                      onChange={(e) => pickSinglesSeries(e.target.value)}
                      aria-label="Promos and specials"
                    >
                      <option value="">
                        {secondarySeriesGroups.length === 0 ? "Loading…" : "All collections"}
                      </option>
                      {secondarySeriesGroups.map((g) => (
                        <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="db-chip-filter-row">
                <OwnedChips value={singlesOwned} onChange={setSinglesOwned} />
                <div className="db-chip-divider" />
                <div className="db-chip-row" role="group" aria-label="Trend filter">
                  {TREND_CHIPS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`db-chip${trendFilter === k ? " db-chip--active" : ""}`}
                      onClick={() => setTrendFilter(k)}
                    >
                      {TREND_LABELS[k]}
                    </button>
                  ))}
                </div>
                <div className="db-chip-divider" />
                <span className="db-chip-row-label">Sort</span>
                <div className="db-chip-row" role="group" aria-label="Sort">
                  {SINGLES_SORT_CHIPS.map((chip) => renderSortChip(chip, singlesSort, setSinglesSort))}
                </div>
                <div className="db-chip-row-spacer" />
                <button
                  type="button"
                  className="db-reset-filters"
                  disabled={singlesFilterCount === 0}
                  onClick={resetSinglesFilters}
                  title="Reset every card filter and the sort"
                >
                  <span className="db-reset-filters-icon" aria-hidden>↺</span>
                  Reset filters &amp; sort
                  {singlesFilterCount > 0 && <span className="db-reset-filters-count">{singlesFilterCount}</span>}
                </button>
              </div>

              <CatalogGrid
                rows={singlesRows}
                isSealedMode={false}
                isLoading={singlesQuery.isPending}
                isFetching={singlesQuery.isFetching}
                dataDefined={singlesQuery.data !== undefined}
                emptyTitle={`No cards found for “${trimmed}”`}
                emptyBody="Check the spelling, or try widening the series, set or filters."
                page={Math.min(singlesPage, singlesPages)}
                totalPages={singlesPages}
                totalRaw={singlesTotal}
                pageSize={SEARCH_PAGE_SIZE}
                onPageChange={setSinglesPage}
                view={view}
                onViewChange={setView}
                sortLabel={singlesSortLabel}
                showSortLabel
                cardSetFilter={singlesSet}
                gradedHintsAllowed={gradedHintsAllowed}
                collectionQuantities={collectionQuantities.data}
                quickAdjustLot={quickAdjustLot}
                stepperRequireAuth={stepperRequireAuth}
                stepperBlockedReason={cardWriteGate.reason}
                onError={setError}
              />
            </section>
            )}

            {/* ── Sealed products ──────────────────────────────────────────── */}
            {activeTab === "sealed" && (
            <section className="search-section" aria-label="Sealed products">
              <h2 className="search-section-title">Sealed products</h2>

              <div className="db-filter-bar sp-filter-bar">
                <div className="db-filter-row">
                  <div className="db-filter-field">
                    <div className="db-filter-label">Series</div>
                    <select
                      value={sealedSeries}
                      disabled={sealedSeriesOptionsQuery.isPending}
                      onChange={(e) => { setSealedSeries(e.target.value); setSealedSet(""); }}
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
                      onChange={(e) => setSealedSet(e.target.value)}
                      aria-label="Set"
                      aria-busy={sealedSetOptionsQuery.isPending}
                    >
                      <option value="">
                        {sealedSetOptionsQuery.isPending ? "Loading sets…" : "All sets"}
                      </option>
                      {sealedSetOptions.map((s) => (
                        <option key={s} value={s}>{stripSetColonPrefix(s)}</option>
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
                          onClick={() => setSealedCategory(tab.key)}
                        >
                          {tab.title}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="db-chip-filter-row">
                <OwnedChips value={sealedOwned} onChange={setSealedOwned} />
                <div className="db-chip-divider" />
                <span className="db-chip-row-label">Sort</span>
                <div className="db-chip-row" role="group" aria-label="Sort">
                  {SEALED_SORT_CHIPS.map((chip) => renderSortChip(chip, sealedSort, setSealedSort))}
                </div>
                <div className="db-chip-row-spacer" />
                <button
                  type="button"
                  className="db-reset-filters"
                  disabled={sealedFilterCount === 0}
                  onClick={resetSealedFilters}
                  title="Reset every sealed filter and the sort"
                >
                  <span className="db-reset-filters-icon" aria-hidden>↺</span>
                  Reset filters &amp; sort
                  {sealedFilterCount > 0 && <span className="db-reset-filters-count">{sealedFilterCount}</span>}
                </button>
              </div>

              <CatalogGrid
                rows={sealedRows}
                isSealedMode
                isLoading={sealedQuery.isPending}
                isFetching={sealedQuery.isFetching}
                dataDefined={sealedQuery.data !== undefined}
                emptyTitle={`No sealed products found for “${trimmed}”`}
                emptyBody="Sealed product names lead with their set — try the set name or widen the filters."
                page={Math.min(sealedPage, sealedPages)}
                totalPages={sealedPages}
                totalRaw={sealedTotal}
                pageSize={SEARCH_PAGE_SIZE}
                onPageChange={setSealedPage}
                view={view}
                onViewChange={setView}
                sortLabel={SORT_LABELS[sealedSort]}
                showSortLabel
                cardSetFilter=""
                gradedHintsAllowed={false}
                collectionQuantities={collectionQuantities.data}
                quickAdjustLot={quickAdjustLot}
                stepperRequireAuth={stepperRequireAuth}
                stepperBlockedReason={cardWriteGate.reason}
                onError={setError}
              />
            </section>
            )}
          </>
        )}

        {error && <p className="error">{error}</p>}
        {collectionSignInPrompt.element}
      </main>
    </div>
  );
}
