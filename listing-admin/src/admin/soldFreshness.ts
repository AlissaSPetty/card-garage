/** Sold-comp freshness by source for /admin. Pure. */

export type SoldSourceStat = {
  source: string;
  total: number;
  fresh_7d: number;
  aging_21d: number;
  stale_21d: number;
  /** sample_size = 0 rows: no price was ever found for this card+finish. */
  empty_placeholders: number;
  /** Rows with a real price not refreshed in 21d, the actionable signal. */
  priced_stale_21d: number;
  most_recent_updated_at: string | null;
};

/** admin_sold_source_summary's name for a null source: rows where nothing was found. */
const NO_SOURCE = "legacy";

const SOURCE_LABEL: Record<string, string> = {
  finding_api: "eBay Finding API",
  observed: "Observed (our data)",
  pokemonpricetracker: "PokemonPriceTracker",
  pricecharting: "PriceCharting",
  browse_estimate: "Browse Estimate (ask price)",
  marketplace_insights: "Marketplace Insights",
  [NO_SOURCE]: "No sold data found",
};

export function soldSourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? source;
}

/** Counts priced sources only. `stalePct` is unrounded; null when nothing is priced. */
export function summarizeFreshness(rows: SoldSourceStat[]): { priced: number; stalePct: number | null } {
  const named = rows.filter((r) => r.source !== NO_SOURCE);
  const priced = named.reduce((sum, r) => sum + r.total - r.empty_placeholders, 0);
  const stale = named.reduce((sum, r) => sum + r.priced_stale_21d, 0);
  return { priced, stalePct: priced > 0 ? (stale / priced) * 100 : null };
}
