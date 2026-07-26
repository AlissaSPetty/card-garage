/**
 * Shared guard against PostgREST's URL-length ceiling.
 *
 * A PostgREST filter travels in the request URL, so a single `.in("id", ids)`
 * over a whole collection blows the gateway's URI limit and fails the request
 * outright. Measured against local Supabase on 2026-07-26: **200 ids OK, 250
 * ids `URI too long`**. Because a collection's owned-id list feeds several
 * queries whose failure takes a whole page down (`/collection`'s valuation, the
 * dashboard's Collection Quick View widget, the catalog grid's owned filter),
 * every id-list filter must be chunked.
 *
 * Hosted gateway limits may differ from local Kong, so keep the headroom
 * generous. `collection/useCollectionInsights.ts` uses the same constant.
 */
export const ID_CHUNK = 120;

/** PostgREST caps a response at 1000 rows; page until a short page comes back. */
export const ROWS_PAGE_SIZE = 1000;

/**
 * Run `fetchPage` over `ids` in `ID_CHUNK`-sized batches, paging each batch to
 * the end, and concatenate the results.
 *
 * Rows must come back in a stable order for the `.range()` paging to be sound,
 * so every caller passes an `.order()` on a unique-ish column.
 */
export async function chunkedIn<T>(
  ids: readonly string[],
  fetchPage: (chunk: string[], from: number, to: number) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    for (let from = 0; ; from += ROWS_PAGE_SIZE) {
      const page = await fetchPage(chunk, from, from + ROWS_PAGE_SIZE - 1);
      out.push(...page);
      if (page.length < ROWS_PAGE_SIZE) break;
    }
  }
  return out;
}
