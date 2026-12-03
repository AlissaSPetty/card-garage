import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  LAUNCH_WEEK_LAST_DAY,
  releaseDayKey,
  releaseWeekReferenceCents,
  addDaysToDayKey,
  type ReleaseSnapshot,
} from "./priceDiscovery";

/**
 * Card detail "Down 38% since release week" line (price-discovery plan A.3).
 *
 * One read of the TCGplayer series of `card_price_history` (the contract view
 * the price-history chart also reads; anon-readable since 20260810000000) for
 * snapshots ingested before the end of launch week, newest first, limit 200 —
 * enough for carry-forward from presale. The price-history CHART stays paid
 * (a UI-level gate by explicit decision); this is one derived number per
 * finish, shown to everyone (operator decision 2026-12-01, gate 2.1).
 *
 * Returns the release-week reference price per finish (canonical finish
 * names: Normal / Holo / Reverse Holo). A finish with no snapshot before the
 * end of its reference window is absent.
 */

export function releaseMovementQueryKey(cardId: string) {
  return ["release-movement", cardId] as const;
}

type HistoryRow = { card_type: string; price_cents: number | null; observed_at: string };

export async function fetchReleaseReferenceByFinish(
  cardId: string,
  releaseDate: string,
  asOf: number = Date.now(),
): Promise<Record<string, number>> {
  const rel = releaseDayKey(releaseDate);
  if (rel == null) return {};
  const cutoff = `${addDaysToDayKey(rel, LAUNCH_WEEK_LAST_DAY + 1)}T00:00:00Z`;
  const { data, error } = await supabase
    .from("card_price_history")
    .select("card_type, price_cents, observed_at")
    .eq("card_id", cardId)
    .eq("series", "tcgplayer")
    .lt("observed_at", cutoff)
    .order("observed_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const byFinish = new Map<string, ReleaseSnapshot[]>();
  for (const r of (data ?? []) as HistoryRow[]) {
    const list = byFinish.get(r.card_type) ?? [];
    list.push({ observed_at: r.observed_at, price_cents: r.price_cents });
    byFinish.set(r.card_type, list);
  }
  const out: Record<string, number> = {};
  for (const [finish, snaps] of byFinish) {
    const ref = releaseWeekReferenceCents(snaps, releaseDate, asOf);
    if (ref != null) out[finish] = ref;
  }
  return out;
}

/**
 * `enabled` should be true only while the card is in its price-discovery
 * window and past day 0 — outside it the line is not shown, so don't fetch.
 */
export function useReleaseMovement(
  cardId: string | undefined,
  releaseDate: string | null | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: releaseMovementQueryKey(cardId ?? ""),
    queryFn: () => fetchReleaseReferenceByFinish(cardId as string, releaseDate as string),
    enabled: Boolean(cardId && releaseDate && enabled),
    staleTime: 60 * 60 * 1000,
  });
}
