import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * POST-10 portfolio value-over-time. Reads portfolio_value_snapshots
 * (one row/COLLECTION/day, written by the portfolio-snapshot Edge Function) —
 * never computed client-side, unlike POST-08's current-value join.
 *
 * Collection-scoped since 20261040000000 (collaborative binders): the table's
 * key moved from (user_id, snapshot_date) to (collection_id, snapshot_date), so
 * the chart describes the SAME population as the total rendered above it once
 * the page is showing a binder. There is deliberately no `user_id` fallback for
 * a null id the way the item-table hooks have one — the column no longer
 * exists, so an unresolved collection means "no series yet", not "the whole
 * account's series". Callers pass `useActiveCollection(userId).collectionId`,
 * which resolves to the personal collection's real id once
 * `useMyCollections` lands.
 */

export type PortfolioSnapshotPoint = {
  snapshotDate: string;
  totalValueCents: number;
  singlesValueCents: number;
  sealedValueCents: number;
  /**
   * The stored graded band. Null on snapshots written before the column
   * existed (Phase 4, `20260726000000_graded_collection.sql`) — consumers must
   * treat null as "unknown", NOT as zero, or a pre-Phase-4 day plots a graded
   * band that vanishes and reappears mid-series.
   */
  gradedValueCents: number | null;
};

type SnapshotRow = {
  snapshot_date: string;
  total_value_cents: number;
  singles_value_cents: number;
  sealed_value_cents: number;
  graded_value_cents: number | null;
};

/** One row a day, so a year stays well under PostgREST's 1000-row cap. */
export const PORTFOLIO_HISTORY_DAYS = 365;

export function usePortfolioHistory(collectionId: string | null | undefined) {
  return useQuery({
    queryKey: ["portfolio-history", collectionId ?? "none", PORTFOLIO_HISTORY_DAYS],
    enabled: Boolean(collectionId),
    queryFn: async (): Promise<PortfolioSnapshotPoint[]> => {
      const since = new Date();
      since.setDate(since.getDate() - PORTFOLIO_HISTORY_DAYS);
      const sinceDate = since.toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("portfolio_value_snapshots")
        .select(
          "snapshot_date, total_value_cents, singles_value_cents, sealed_value_cents, graded_value_cents",
        )
        .eq("collection_id", collectionId as string)
        .gte("snapshot_date", sinceDate)
        .order("snapshot_date", { ascending: true });
      if (error) throw new Error(error.message);
      return ((data ?? []) as SnapshotRow[]).map((r) => ({
        snapshotDate: r.snapshot_date,
        totalValueCents: r.total_value_cents,
        singlesValueCents: r.singles_value_cents,
        sealedValueCents: r.sealed_value_cents,
        gradedValueCents: r.graded_value_cents,
      }));
    },
  });
}
