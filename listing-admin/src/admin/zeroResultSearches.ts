/** Searches that found nothing (admin_search_zero_results), for /admin. Pure. */

export type ZeroResultSearch = {
  query_sample: string;
  query_normalized: string;
  /** The search box read part of the text as a card number. */
  parse_split_a_number: boolean;
  /** One row per text: a search that failed in both modes keeps the last one logged. */
  catalog_mode: "singles" | "sealed";
  hits: number;
  last_seen_at: string;
};

export const ZERO_RESULT_DAYS = 14;
export const ZERO_RESULT_LIMIT = 50;

/**
 * Leaves out text someone was still typing: a row whose text begins a longer
 * one in the same mode. Hits are not merged. Pass every fetched row, since the
 * longer text can rank below the display limit.
 */
export function visibleZeroResults(rows: readonly ZeroResultSearch[]): ZeroResultSearch[] {
  return rows
    .filter(
      (row) =>
        !rows.some(
          (other) =>
            other.catalog_mode === row.catalog_mode &&
            other.query_normalized.length > row.query_normalized.length &&
            other.query_normalized.startsWith(row.query_normalized),
        ),
    )
    .sort((a, b) => b.hits - a.hits || Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at));
}
