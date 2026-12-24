import { useQuery } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { supabase } from "../supabaseClient";
import { LoadError, useLoadError } from "./LoadError";
import { ZERO_RESULT_DAYS, ZERO_RESULT_LIMIT, visibleZeroResults, type ZeroResultSearch } from "./zeroResultSearches";

/** Catalog searches that returned nothing, most repeated first. */
export default function ZeroResultSearchesPanel() {
  const query = useQuery({
    queryKey: ["admin-zero-result-searches"],
    queryFn: async () => {
      const since = new Date(Date.now() - ZERO_RESULT_DAYS * 86_400_000).toISOString();
      const { data, error } = await supabase
        .from("admin_search_zero_results")
        .select("query_sample, query_normalized, parse_split_a_number, catalog_mode, hits, last_seen_at")
        .gte("last_seen_at", since)
        .order("hits", { ascending: false })
        .order("last_seen_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as ZeroResultSearch[];
    },
    refetchInterval: 120_000,
  });
  const error = useLoadError(query);
  const rows = query.data && visibleZeroResults(query.data);

  return (
    <section>
      <h2 id="zero-results-title">Searches that found nothing</h2>
      <p className="text-muted text-xs">Last {ZERO_RESULT_DAYS} days. Partial words are hidden.</p>
      <LoadError error={error} />
      {!rows ? (
        !error && <p className="text-muted text-sm">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm">No failed searches in the last {ZERO_RESULT_DAYS} days.</p>
      ) : (
        <>
          {rows.length > ZERO_RESULT_LIMIT && (
            <p className="text-muted text-xs">
              Showing the {ZERO_RESULT_LIMIT} most repeated of {rows.length.toLocaleString("en-US")}.
            </p>
          )}
          <div className="admin-table-wrap">
            <table aria-labelledby="zero-results-title">
              <thead>
                <tr>
                  <th scope="col">Search</th>
                  <th scope="col">Where</th>
                  <th scope="col">Times</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, ZERO_RESULT_LIMIT).map((row) => (
                  <tr key={row.query_normalized}>
                    <td className="admin-search-text">
                      {row.query_sample}
                      {row.parse_split_a_number && <div className="text-muted text-xs">Read as a card number</div>}
                    </td>
                    <td>{row.catalog_mode === "sealed" ? "Sealed" : "Cards"}</td>
                    <td>{row.hits.toLocaleString("en-US")}</td>
                    <td className="admin-time-cell text-xs" title={row.last_seen_at}>
                      {relativeTime(row.last_seen_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
