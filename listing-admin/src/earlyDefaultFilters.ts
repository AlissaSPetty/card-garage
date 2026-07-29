// Early-boot default-filter fetch (2026-07-19). An inline classic <script> in
// index.html starts the newest_default_grid_group_filters RPC the moment HTML
// arrives — overlapping the ~350ms round trip with JS download/parse/React
// mount — and stashes the promise on window.__earlyDefaultFilters. The
// promise resolves to the RPC's JSON rows, or null on ANY failure (non-2xx,
// network error, unreplaced env placeholder), so consumers fall back to a
// normal supabase.rpc call. Keep the RPC name/shape in sync with the inline
// script in index.html.

declare global {
  interface Window {
    __earlyDefaultFilters?: Promise<unknown> | undefined;
  }
}

/**
 * Take (consume-once) the early-boot RPC promise. Returns null when absent or
 * already consumed — later dashboard remounts do their own fresh RPC call.
 */
export function takeEarlyDefaultFilters(): Promise<unknown> | null {
  if (typeof window === "undefined") return null;
  const p = window.__earlyDefaultFilters;
  window.__earlyDefaultFilters = undefined;
  return p && typeof p.then === "function" ? p : null;
}
