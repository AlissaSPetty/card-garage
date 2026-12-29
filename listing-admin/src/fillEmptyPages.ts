import { useEffect } from "react";
import type { DashboardGridQueryResult } from "./pokemonDashboardGridFetch";

/**
 * "Missing" with a big collection takes owned rows out after each page is read
 * (pokemonDashboardGridFetch.ts), so a page can come back short or empty while
 * there is more to find. These decide from what was read, not from what is left.
 */

/** Empty pages read in a row before we stop and show the Show more button. */
export const EMPTY_PAGES_IN_A_ROW = 5;

/** `fetched` is missing on older saved results; then the total alone decides. */
export function nextPage(
  last: DashboardGridQueryResult,
  pages: readonly DashboardGridQueryResult[],
  pageSize: number,
): number | undefined {
  if (last.fetched != null && last.fetched < pageSize) return undefined;
  return pages.length * pageSize < last.total ? pages.length + 1 : undefined;
}

/** True when owned rows were taken out, so `total` counts cards that aren’t shown. */
export function ownedTakenOut(r: DashboardGridQueryResult | undefined): boolean {
  return r?.fetched != null && r.fetched > r.rows.length;
}

/** Keeps reading while pages come back empty, a few at a time. True while it does. */
export function useFillEmptyPages(query: {
  data: { pages: DashboardGridQueryResult[] } | undefined;
  hasNextPage: boolean;
  isError: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
  fetchNextPage: () => unknown;
}): boolean {
  const pages = query.data?.pages ?? [];
  let empty = 0;
  while (empty < pages.length && pages[pages.length - 1 - empty].rows.length === 0) empty++;
  const filling =
    query.hasNextPage && !query.isError && !query.isPlaceholderData && empty % EMPTY_PAGES_IN_A_ROW !== 0;
  const { isFetching, fetchNextPage } = query;
  useEffect(() => {
    if (filling && !isFetching) void fetchNextPage();
  }, [filling, isFetching, empty, fetchNextPage]);
  return filling;
}
