import { chunkedIn } from "./idChunks";
import { supabase } from "./supabaseClient";

/**
 * `retail_price_source` for sealed rows read from `pokemon_sealed_products_browse`.
 *
 * The view lists its columns explicitly and predates the provenance column
 * (20261120000000), so the source comes from the anon-readable base table. Only
 * rows that have an MSRP are looked up. Fail-soft: MSRP provenance is a label,
 * so an error yields an empty map (plain "MSRP") rather than failing the grid.
 */
export async function fetchRetailPriceSources(
  rows: readonly { id: string; retail_price_cents?: number | null }[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const ids = rows.filter((r) => r.retail_price_cents != null).map((r) => r.id);
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  try {
    const found = await chunkedIn(ids, async (chunk, from, to) => {
      let q = supabase
        .from("pokemon_card_images")
        .select("id, retail_price_source")
        .in("id", chunk)
        .order("id")
        .range(from, to);
      if (signal) q = q.abortSignal(signal);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data ?? []) as { id: string; retail_price_source: string | null }[];
    });
    for (const r of found) if (r.retail_price_source) out.set(r.id, r.retail_price_source);
  } catch (e) {
    if (signal?.aborted) throw e;
    console.warn("retail_price_source lookup failed", e);
  }
  return out;
}
