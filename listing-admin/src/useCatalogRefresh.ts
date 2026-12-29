import { useEffect, useId, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LISTING_CATALOG_STATUS_QUERY_KEY, type CatalogStatusRow } from "./listingCatalogStatus";
import { supabase } from "./supabaseClient";

/** When the nightly catalog update finishes, reads the lists under `queryKeys` again. */
export function useCatalogRefresh(queryKeys: readonly string[]) {
  const queryClient = useQueryClient();
  const keys = useRef(queryKeys);
  useEffect(() => {
    keys.current = queryKeys;
  });
  // Its own name: the last page’s channel is still closing when the next page opens one.
  const instance = useId();
  useEffect(() => {
    let running =
      queryClient.getQueryData<CatalogStatusRow | null>(LISTING_CATALOG_STATUS_QUERY_KEY)
        ?.ingest_running ?? false;
    const channel = supabase
      .channel(`listing_catalog_meta_changes:${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "listing_catalog_meta" }, (payload) => {
        const next = (payload.new as { tcgcsv_ingest_running?: boolean } | null)?.tcgcsv_ingest_running;
        if (typeof next !== "boolean") return;
        const finished = running && !next;
        running = next;
        if (!finished) return;
        void queryClient.invalidateQueries({ queryKey: LISTING_CATALOG_STATUS_QUERY_KEY });
        for (const key of keys.current) void queryClient.invalidateQueries({ queryKey: [key] });
      })
      .subscribe();
    return () => void supabase.removeChannel(channel);
  }, [queryClient, instance]);
}
