import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Set logo/symbol images for a list of sets.
 *
 * `public.pokemon_set_images` (migration 20261055000000) keys on `card_set` —
 * the tcgcsv group name, which is this catalog's set identity — and stores
 * Storage PATHS, not URLs. The `pokemon-sets` bucket is PRIVATE by operator
 * decision (2026-09-15), so a path has to be signed before it can be rendered;
 * `20261058000000` adds the `storage.objects` SELECT policy that lets anon and
 * authenticated callers sign, because logged-out browsing is live.
 *
 * Two properties every caller should rely on:
 *
 *  - **Absence is normal.** Only 149 of the ~217 distinct sets have a row at
 *    all, and a row may carry only a logo or only a symbol. A set with no image
 *    (or whose signing failed) simply has no entry in the returned Map — the
 *    caller renders its fallback. This hook never throws at the caller.
 *  - **Signed URLs expire.** `SIGNED_URL_TTL_SECONDS` is a week and `staleTime`
 *    is five days, so a cached URL is always re-minted with ~2 days of validity
 *    left. The key is excluded from IndexedDB persistence in `main.tsx` for the
 *    same reason: a URL restored from disk carries an unknown age.
 */

export const SET_IMAGES_QUERY_PREFIX = "set-images";

/** One week — the Storage maximum worth asking for here; see staleTime below. */
export const SIGNED_URL_TTL_SECONDS = 604800;

export type SetImageUrls = {
  logoUrl?: string;
  symbolUrl?: string;
};

export type SetImageMap = ReadonlyMap<string, SetImageUrls>;

/**
 * Stable identity for the "nothing yet" case: returning a fresh `new Map()` on
 * every render would break any `useMemo`/`useEffect` a caller keys on the map.
 */
export const EMPTY_SET_IMAGES: SetImageMap = new Map<string, SetImageUrls>();

type SetImageRow = {
  card_set: string;
  logo_path: string | null;
  symbol_path: string | null;
};

type SignedUrlItem = { path?: string | null; signedUrl?: string | null; error?: string | null };

export function setImagesQueryKey(cardSets: readonly string[]) {
  return [SET_IMAGES_QUERY_PREFIX, cardSets] as const;
}

// pokemon_set_images has ~217 rows — small enough to fetch in full.
// Fetching all rows avoids a .in() filter, which breaks for card_set values
// that contain ")" (e.g. "Base Set (Shadowless)") because PostgREST parses
// the closing paren as the end of the in.(…) expression.
async function fetchAllSetImageRows(): Promise<SetImageRow[]> {
  // 217 rows max — well under the 1000-row PostgREST default, so a single
  // request covers the whole table with no paging needed.
  const { data, error } = await supabase
    .from("pokemon_set_images")
    .select("card_set, logo_path, symbol_path")
    .order("card_set")
    .range(0, 999);
  if (error) throw new Error(error.message);
  return (data ?? []) as SetImageRow[];
}

/**
 * Sign a de-duplicated path list in ONE request and return path -> URL.
 *
 * De-duplication matters: several sets legitimately share an image (e.g. "Base
 * Set" and "Base Set (Shadowless)" both map to base1-logo.webp), and signing the
 * same path twice only inflates the request.
 */
async function signPaths(paths: string[]): Promise<Map<string, string>> {
  const byPath = new Map<string, string>();
  if (paths.length === 0) return byPath;

  try {
    const { data, error } = await supabase.storage
      .from("pokemon-sets")
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
    // A failure here is cosmetic — the caller falls back to no image — so it is
    // swallowed rather than failing the whole query (which would also poison the
    // cache entry for every set in the batch).
    // Note: storage-js's handleOperation re-throws non-StorageErrors (e.g.
    // URIError from encodeURI on a malformed path), so we wrap in try/catch
    // rather than relying on the { data, error } return alone.
    if (error) return byPath;
    for (const item of (data ?? []) as SignedUrlItem[]) {
      if (item?.path && item.signedUrl && !item.error) byPath.set(item.path, item.signedUrl);
    }
  } catch {
    // Any unexpected signing failure is cosmetic — render without the image.
  }
  return byPath;
}

export async function fetchSetImages(cardSets: string[]): Promise<Map<string, SetImageUrls>> {
  const wanted = new Set(cardSets);
  const allRows = await fetchAllSetImageRows();
  const rows = allRows.filter((r) => wanted.has(r.card_set));

  const logoPaths = [...new Set(rows.map((r) => r.logo_path).filter((p): p is string => !!p))];
  const symbolPaths = [...new Set(rows.map((r) => r.symbol_path).filter((p): p is string => !!p))];

  const [logoUrlByPath, symbolUrlByPath] = await Promise.all([
    signPaths(logoPaths),
    signPaths(symbolPaths),
  ]);

  const result = new Map<string, SetImageUrls>();
  for (const row of rows) {
    const entry: SetImageUrls = {};
    const logoUrl = row.logo_path ? logoUrlByPath.get(row.logo_path) : undefined;
    const symbolUrl = row.symbol_path ? symbolUrlByPath.get(row.symbol_path) : undefined;
    if (logoUrl) entry.logoUrl = logoUrl;
    if (symbolUrl) entry.symbolUrl = symbolUrl;
    // A row whose paths are both null (or whose signing failed) carries no
    // renderable image, so it must not appear in the map — a present-but-empty
    // entry would read to a caller as "this set has an image".
    if (entry.logoUrl || entry.symbolUrl) result.set(row.card_set, entry);
  }
  return result;
}

/**
 * The underlying React Query result for `cardSets`' signed logo/symbol URLs.
 * Most callers just want the map (`useSetImages` below) — reach for this one
 * when you specifically need to know whether the fetch has resolved yet, e.g.
 * to avoid treating "no data loaded yet" as "this set has no image" (see
 * SetsDirectoryPage's "hide sets with no image" filter).
 *
 * Duplicates in `cardSets` are collapsed and the key is sorted, so a grid page
 * that lists the same set on twenty tiles is one cache entry and one fetch.
 */
export function useSetImagesQuery(cardSets: readonly string[]) {
  const dedupedSets = [...new Set(cardSets)].sort();

  return useQuery<Map<string, SetImageUrls>>({
    queryKey: setImagesQueryKey(dedupedSets),
    enabled: dedupedSets.length > 0,
    // Comfortably inside SIGNED_URL_TTL_SECONDS, so a served URL always has
    // ~2 days of life left even at the very end of its staleTime.
    staleTime: 5 * 24 * 60 * 60 * 1000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
    queryFn: () => fetchSetImages(dedupedSets).catch(() => new Map<string, SetImageUrls>()),
  });
}

/** Signed logo/symbol URLs for `cardSets`, keyed by `card_set`. */
export function useSetImages(cardSets: readonly string[]): SetImageMap {
  const { data } = useSetImagesQuery(cardSets);
  return data ?? EMPTY_SET_IMAGES;
}
