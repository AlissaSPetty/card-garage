// Shared, briefly-memoized read of the `newest_default_grid_group_filters` RPC
// (2026-12-20). Home (latest-release feature), Sets (latest tile) and the
// catalog grid (PokemonDashboard default filters) all need the same one-row
// answer. Before this, index.html's early-boot prefetch was consumed ONLY by
// PokemonDashboard — which is no longer on `/` since the UI overhaul — so a
// cold home load fired the RPC twice (prefetch + HomePage's own call) and the
// prefetch was wasted. Every caller now goes through here:
//
//   1. the first call adopts the index.html prefetch (takeEarlyDefaultFilters)
//      when it is present and succeeded;
//   2. otherwise it makes one supabase.rpc call;
//   3. the in-flight/settled promise is shared for MEMO_TTL_MS so concurrent
//      and near-in-time callers (Home → Sets drill-in → grid) reuse it.
//
// A rejected promise is evicted immediately so the next caller retries. The
// newest set changes at most once per catalog ingest, so a 5-minute memo is
// far inside the data's own freshness.

import { takeEarlyDefaultFilters } from "./earlyDefaultFilters";
import { supabase } from "./supabaseClient";

export const NEWEST_DEFAULT_FILTERS_MEMO_TTL_MS = 5 * 60 * 1000;

let memo: { at: number; promise: Promise<unknown> } | null = null;

/**
 * Resolve the RPC's raw rows (`[{ series_group, card_set }]`), or reject with
 * the PostgREST error. Callers keep their own row parsing / fallbacks.
 */
export function fetchNewestDefaultGridGroupFilters(): Promise<unknown> {
  const now = Date.now();
  if (memo && now - memo.at < NEWEST_DEFAULT_FILTERS_MEMO_TTL_MS) return memo.promise;

  const promise = (async () => {
    // null on absent / already-taken / failed prefetch → normal RPC.
    const early = await takeEarlyDefaultFilters();
    if (early != null) return early;
    const res = await supabase.rpc("newest_default_grid_group_filters");
    if (res.error) throw res.error;
    return res.data as unknown;
  })();

  const entry = { at: now, promise };
  memo = entry;
  promise.catch(() => {
    if (memo === entry) memo = null;
  });
  return promise;
}

/** Test hook: drop the memo so each test starts cold. */
export function resetNewestDefaultFiltersMemo(): void {
  memo = null;
}
