import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { SealedHotTab } from "./catalogFilters";
import { FilterChips, FilterSheet, countFilters, type CatalogFilters, type FilterSection } from "./FilterSheet";
import { readFilters, writeFilters } from "./filterParams";
import { nextPage, ownedTakenOut, useFillEmptyPages } from "./fillEmptyPages";
import { OwnedLoadError } from "./OwnedLoadError";
import { fetchSealedDashboardGrid, SEALED_PRODUCTS_PAGE_SIZE } from "./pokemonDashboardGridFetch";
import { ProductTile } from "./ProductTile";
import { setDisplayName } from "./setKinds";
import { fromSortValue, SORTS, toBoxSort, toSortValue, type SortKey } from "./sortOptions";
import {
  BackTrail, Btn, Chip, ChipRow, EmptyState, ErrorState, FilterButton, Hero, Page, SkeletonTiles, SortBar, TileGrid,
} from "./ui";
import { useCatalogRefresh } from "./useCatalogRefresh";
import { useOwnedStepper } from "./useOwnedStepper";
import { listKey, useOwnedIds } from "./useSetData";
import { useSetsDirectory } from "./useSetsDirectory";
import "./sets.css";

const SORT_KEYS: SortKey[] = ["release", "price"];
const TYPES: { key: SealedHotTab; label: string }[] = [
  { key: "booster_box", label: "Booster boxes" },
  { key: "elite_trainer_box", label: "Trainer boxes" },
  { key: "booster_bundle", label: "Bundles" },
  { key: "single_pack", label: "Packs" },
  { key: "collection_tin", label: "Collection boxes and tins" },
  { key: "retail_stores", label: "Retail stores" },
];

/** Every sealed product: /sets/boxes?set=&series=&type=&owned=&sort= */
export default function BoxesPage({ session }: { session: Session | null }) {
  const userId = session?.user?.id;
  const [params, setParams] = useSearchParams();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { sets, groups, isPending: setsPending } = useSetsDirectory();
  const owned = useOwnedIds(userId);
  const stepper = useOwnedStepper(userId);
  useCatalogRefresh(["boxes"]);

  const read = readFilters(params, "boxes");
  const filters = userId ? read : { ...read, owned: "all" as const };
  const sections: FilterSection[] = ["series", "cardSet", ...(userId ? (["owned"] as const) : [])];
  const sort = fromSortValue(params.get("sort"), SORT_KEYS, { key: "release", dir: "desc" });
  const setFilters = (f: CatalogFilters) =>
    setParams((p) => writeFilters(p, f), { replace: true, preventScrollReset: true });

  const seriesValues = groups.find((g) => g.groupKey === filters.series)?.seriesValues;
  const ownedIds = filters.owned === "all" ? [] : owned.ids;
  const query = useInfiniteQuery({
    queryKey: [...listKey("boxes", filters.owned), filters.series, filters.cardSet, filters.boxType, filters.owned, ownedIds.join(","), sort.key, sort.dir],
    // A series is a group of raw names, so it has to wait for the groups.
    enabled: !(filters.series && setsPending) && !(filters.owned !== "all" && (owned.isPending || owned.isError)),
    initialPageParam: 1,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: ({ pageParam, signal }) =>
      fetchSealedDashboardGrid({
        page: pageParam,
        filters: {
          name: "",
          category: filters.boxType,
          series: "",
          card_set: filters.cardSet,
          sort: toBoxSort(sort.key, sort.dir),
        },
        seriesValues: filters.series ? (seriesValues ?? [filters.series]) : undefined,
        owned: filters.owned === "have" ? "owned" : filters.owned === "missing" ? "not_owned" : "all",
        ownedCardIds: ownedIds,
        signal,
      }),
    getNextPageParam: (last, pages) => nextPage(last, pages, SEALED_PRODUCTS_PAGE_SIZE),
  });
  const boxes = useMemo(() => uniqueById(query.data?.pages.flatMap((p) => p.rows) ?? []), [query.data]);
  // Above ID_CHUNK owned ids the server’s total still counts them, so it can’t be shown.
  const someTakenOut = query.data?.pages.some(ownedTakenOut) ?? false;
  const total = someTakenOut ? null : (query.data?.pages[0]?.total ?? null);
  const filling = useFillEmptyPages(query);
  const ownedFailed = Boolean(userId) && owned.isError;
  /** "Have" and "Missing" mean nothing until we know what is owned. */
  const cantFilter = ownedFailed && filters.owned !== "all";
  const setName = filters.cardSet ? setDisplayName(filters.cardSet) : null;

  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Sets", to: "/sets" }]} />}
          title="Boxes and packs"
          sub={setName ? `From ${setName}` : sort.key === "release" && sort.dir === "desc" ? "Every sealed product, newest first" : "Every sealed product"}
        />
      }
    >
      <ChipRow label="Kind of box" scroll>
        <Chip pressed={Boolean(filters.cardSet)} onClick={() => setSheetOpen(true)}>
          {setName ?? "Any set"}
        </Chip>
        {TYPES.map((t) => (
          <Chip
            key={t.key}
            pressed={filters.boxType === t.key}
            onClick={() => setFilters({ ...filters, boxType: filters.boxType === t.key ? "all" : t.key })}
          >
            {t.label}
          </Chip>
        ))}
      </ChipRow>
      <div className="hs-bar">
        <SortBar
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
        <FilterButton count={countFilters(filters, sections)} onClick={() => setSheetOpen(true)} />
      </div>
      <FilterChips value={filters} onChange={setFilters} sections={sections} options={{ series: groups, sets }} />

      {ownedFailed && <OwnedLoadError onRetry={owned.refetch} />}
      {cantFilter ? null : boxes.length > 0 ? (
        <TileGrid phoneCols={2}>
          {boxes.map((b, i) => (
            <ProductTile
              key={b.id}
              row={b}
              box
              square
              sub={b.card_set ? setDisplayName(b.card_set) : undefined}
              action={stepper(b)}
              loading={i < 4 ? "eager" : "lazy"}
            />
          ))}
        </TileGrid>
      ) : query.isError ? (
        <ErrorState title="We can’t load the boxes" onRetry={() => void query.refetch()}>
          This is on us. Try again in a moment.
        </ErrorState>
      ) : query.isPending || filling ? (
        <SkeletonTiles count={6} phoneCols={2} label="Loading boxes" />
      ) : query.hasNextPage ? (
        <p className="cx-sub hs-more">You have all the boxes we’ve checked so far.</p>
      ) : someTakenOut ? (
        <EmptyState title="You have them all">Everything that matches is in your collection.</EmptyState>
      ) : (
        <EmptyState
          title="No boxes match"
          action={<Btn onClick={() => setParams({}, { replace: true })}>Clear filters</Btn>}
        >
          Try another set or kind of box.
        </EmptyState>
      )}
      {!cantFilter && !(boxes.length === 0 && filling) && (
        <ShowMore query={query} shown={boxes.length} total={total} />
      )}

      <FilterSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        value={filters}
        onChange={setFilters}
        sections={[...sections, "boxType"]}
        options={{ series: groups, sets }}
        count={query.isFetching || cantFilter ? null : total}
      />
    </Page>
  );
}

/** Prices move between two pages of a price sort, so a row can come back twice. */
export function uniqueById<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...new Map(rows.map((r) => [r.id, r])).values()];
}

export function ShowMore({
  query,
  shown,
  total,
}: {
  query: { hasNextPage: boolean; isError: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; fetchNextPage: () => unknown };
  shown: number;
  total: number | null;
}) {
  // With nothing on screen the page shows the error itself.
  if (!query.hasNextPage || (shown === 0 && query.isError)) return null;
  return (
    <div className="hs-more">
      {query.isFetchNextPageError && <p role="alert">Those didn’t load. Try again.</p>}
      <Btn variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
        {query.isFetchingNextPage ? "Loading…" : "Show more"}
      </Btn>
      {total != null && total <= 1000 && (
        <p className="cx-sub">
          {shown} of {total}
        </p>
      )}
    </div>
  );
}
