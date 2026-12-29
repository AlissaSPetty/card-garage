import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { ShowMore, uniqueById } from "./BoxesPage";
import { useCardRarities } from "./cardRarities";
import { countFilters, FilterChips, FilterSheet, type CatalogFilters, type FilterSection } from "./FilterSheet";
import { readFilters, writeFilters } from "./filterParams";
import { nextPage, ownedTakenOut, useFillEmptyPages } from "./fillEmptyPages";
import { OwnedLoadError } from "./OwnedLoadError";
import { fetchPokemonDashboardGrid, POKEMON_CARDS_PAGE_SIZE } from "./pokemonDashboardGridFetch";
import { ProductTile } from "./ProductTile";
import { setDisplayName } from "./setKinds";
import { fromSortValue, SORTS, toSortValue, type SortKey } from "./sortOptions";
import {
  BackTrail, Btn, EmptyState, ErrorState, FilterButton, Hero, Page, SkeletonTiles, SortBar, TileGrid,
} from "./ui";
import { useCatalogRefresh } from "./useCatalogRefresh";
import { listKey, useOwnedIds } from "./useSetData";
import { useSetsDirectory } from "./useSetsDirectory";
import { useTileSold } from "./useTileSold";
import "./sets.css";

const SORT_KEYS: SortKey[] = ["release", "price", "name", "number", "move"];

/** Every card there is: /catalog?series=&set=&rarity=&number=&owned=&trend=&sort= */
export default function CatalogPage({ session }: { session: Session | null }) {
  const userId = session?.user?.id;
  const [params, setParams] = useSearchParams();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { sets, groups, isPending: setsPending } = useSetsDirectory();
  const rarities = useCardRarities().data?.options;
  const owned = useOwnedIds(userId);
  useCatalogRefresh(["every-card"]);

  const read = readFilters(params, "cards");
  const filters = userId ? read : { ...read, owned: "all" as const };
  const sections: FilterSection[] = [
    "series", "cardSet", "rarity", "cardNumber", ...(userId ? (["owned"] as const) : []), "trend",
  ];
  const sort = fromSortValue(params.get("sort"), SORT_KEYS, { key: "release", dir: "desc" });
  const setFilters = (f: CatalogFilters) =>
    setParams((p) => writeFilters(p, f), { replace: true, preventScrollReset: true });

  const seriesValues = groups.find((g) => g.groupKey === filters.series)?.seriesValues;
  const ownedIds = filters.owned === "all" ? [] : owned.ids;
  const query = useInfiniteQuery({
    queryKey: [
      ...listKey("every-card", filters.owned), filters.series, filters.cardSet, filters.rarity.join("|"), filters.cardNumber,
      filters.trend, filters.owned, ownedIds.join(","), sort.key, sort.dir,
    ],
    enabled: !(filters.series && setsPending) && !(filters.owned !== "all" && (owned.isPending || owned.isError)),
    initialPageParam: 1,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: ({ pageParam, signal }) =>
      fetchPokemonDashboardGrid({
        page: pageParam,
        filters: {
          name: "",
          series: filters.series,
          card_set: filters.cardSet,
          card_number: filters.cardNumber,
          rarityValues: filters.rarity,
          sort: toSortValue(sort.key, sort.dir),
          owned: filters.owned === "have" ? "owned" : filters.owned === "missing" ? "not_owned" : "all",
        },
        seriesValues: filters.series ? (seriesValues ?? [filters.series]) : undefined,
        hotIds: [],
        ownedCardIds: ownedIds,
        trend: filters.trend === "any" ? "all" : filters.trend,
        signal,
      }),
    getNextPageParam: (last, pages) => nextPage(last, pages, POKEMON_CARDS_PAGE_SIZE),
  });
  const cards = useMemo(() => uniqueById(query.data?.pages.flatMap((p) => p.rows) ?? []), [query.data]);
  // Above ID_CHUNK owned ids the server’s total still counts them, so it can’t be shown.
  const someTakenOut = query.data?.pages.some(ownedTakenOut) ?? false;
  const total = someTakenOut ? null : (query.data?.pages[0]?.total ?? null);
  const filling = useFillEmptyPages(query);
  const ownedFailed = Boolean(userId) && owned.isError;
  /** "Have" and "Missing" mean nothing until we know what is owned. */
  const cantFilter = ownedFailed && filters.owned !== "all";
  const sold = useTileSold(cards);

  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Sets", to: "/sets" }]} />}
          title="Every card"
          sub={
            filters.cardSet
              ? `From ${setDisplayName(filters.cardSet)}`
              : sort.key === "release" && sort.dir === "desc"
                ? "Newest first"
                : undefined
          }
        />
      }
    >
      <div className="hs-bar">
        <Link to="/search" className="cx-link cx-head-link">
          Search by name
        </Link>
        <FilterButton count={countFilters(filters, sections)} onClick={() => setSheetOpen(true)} />
      </div>
      <FilterChips value={filters} onChange={setFilters} sections={sections} options={{ series: groups, sets }} />
      <SortBar
        sticky
        options={SORT_KEYS.map((k) => SORTS[k])}
        value={sort.key}
        dir={sort.dir}
        onChange={(key, dir) =>
          setParams(
            (p) => {
              p.set("sort", toSortValue(key, dir));
              return p;
            },
            { replace: true, preventScrollReset: true },
          )
        }
      />

      {ownedFailed && <OwnedLoadError onRetry={owned.refetch} />}
      {cantFilter ? null : cards.length > 0 ? (
        <TileGrid>
          {cards.map((c, i) => (
            <ProductTile
              key={c.id}
              row={c}
              sub={c.card_set ? setDisplayName(c.card_set) : undefined}
              extra={sold(c)}
              loading={i < 6 ? "eager" : "lazy"}
            />
          ))}
        </TileGrid>
      ) : query.isError ? (
        <ErrorState title="We can’t load the cards" onRetry={() => void query.refetch()}>
          This is on us. Try again in a moment.
        </ErrorState>
      ) : query.isPending || filling ? (
        <SkeletonTiles count={9} label="Loading cards" />
      ) : query.hasNextPage ? (
        <p className="cx-sub hs-more">You have all the cards we’ve checked so far.</p>
      ) : someTakenOut ? (
        <EmptyState title="You have them all">Everything that matches is in your collection.</EmptyState>
      ) : (
        <EmptyState
          title="No cards match"
          action={<Btn onClick={() => setParams({}, { replace: true })}>Clear filters</Btn>}
        >
          Try fewer filters.
        </EmptyState>
      )}
      {!cantFilter && !(cards.length === 0 && filling) && (
        <ShowMore query={query} shown={cards.length} total={total} />
      )}

      <FilterSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        value={filters}
        onChange={setFilters}
        sections={sections}
        options={{ series: groups, sets, rarities }}
        count={query.isFetching || cantFilter ? null : total}
      />
    </Page>
  );
}
