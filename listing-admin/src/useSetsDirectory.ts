import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { setKind, type SetKind } from "./setKinds";
import { fetchSeriesGroups, type SeriesGroup } from "./seriesGroups";
import { supabase } from "./supabaseClient";

export type DirectorySet = {
  cardSet: string;
  kind: SetKind;
  /** Series group key and name, "" when the catalog has none yet. */
  seriesKey: string;
  seriesName: string;
  releaseDate: string | null;
  /** False when only boxes are listed so far. */
  hasCards: boolean;
};

type SetRow = { series: string | null; card_set: string; sort_newest: string | null };

async function fetchSetRows(): Promise<{ withCards: SetRow[]; withBoxes: SetRow[]; announced: SetRow[] }> {
  const today = new Date().toISOString().slice(0, 10);
  const [cards, boxes, announced] = await Promise.all([
    supabase.from("pokemon_card_set_summary").select("series, card_set, sort_newest"),
    supabase.rpc("list_distinct_sealed_card_sets", { p_series: "" } as never),
    // An announced set often has no numbered card and no box yet, so neither list has it.
    supabase
      .from("pokemon_card_images")
      .select("series, card_set, sort_newest:set_release_date")
      .gt("set_release_date", today)
      .limit(1000),
  ]);
  if (cards.error) throw cards.error;
  if (boxes.error) throw boxes.error;
  if (announced.error) throw announced.error;
  return {
    withCards: (cards.data ?? []) as SetRow[],
    withBoxes: ((boxes.data ?? []) as Omit<SetRow, "series">[]).map((r) => ({ ...r, series: null })),
    announced: (announced.data ?? []) as unknown as SetRow[],
  };
}

export function buildDirectory(
  rows: { withCards: readonly SetRow[]; withBoxes: readonly SetRow[]; announced: readonly SetRow[] },
  groups: readonly SeriesGroup[],
): DirectorySet[] {
  const groupOf = new Map(groups.flatMap((g) => g.seriesValues.map((v) => [v, g] as const)));
  const out = new Map<string, DirectorySet>();
  const add = (row: SetRow, hasCards: boolean) => {
    const cardSet = row.card_set?.trim();
    if (!cardSet) return;
    const group = row.series ? groupOf.get(row.series) : undefined;
    const seen = out.get(cardSet);
    if (!seen) {
      out.set(cardSet, {
        cardSet,
        kind: setKind(cardSet, group?.tier ?? null, group?.groupKey ?? ""),
        seriesKey: group?.groupKey ?? "",
        seriesName: group?.displayName ?? "",
        releaseDate: row.sort_newest,
        hasCards,
      });
      return;
    }
    if (hasCards) seen.hasCards = true;
    // Boxes can carry a rolling date, so they never move a set that has cards.
    if (row.sort_newest && (!seen.releaseDate || (!seen.hasCards && row.sort_newest > seen.releaseDate))) {
      seen.releaseDate = row.sort_newest;
    }
    if (!seen.seriesKey && group) {
      seen.seriesKey = group.groupKey;
      seen.seriesName = group.displayName;
      seen.kind = setKind(cardSet, group.tier, group.groupKey);
    }
  };
  for (const r of rows.withCards) add(r, true);
  for (const r of rows.announced) add(r, false);
  for (const r of rows.withBoxes) add(r, false);
  return [...out.values()].sort(
    (a, b) =>
      (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") || a.cardSet.localeCompare(b.cardSet),
  );
}

/** Every set there is, cards or boxes, newest first. Also feeds the filter sheet's pickers. */
export function useSetsDirectory() {
  const groupsQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-groups"],
    staleTime: 1000 * 60 * 30,
    queryFn: fetchSeriesGroups,
  });
  const setsQuery = useQuery({
    queryKey: ["sets-directory"],
    staleTime: 1000 * 60 * 15,
    queryFn: fetchSetRows,
  });
  const sets = useMemo(
    () => (setsQuery.data ? buildDirectory(setsQuery.data, groupsQuery.data ?? []) : []),
    [setsQuery.data, groupsQuery.data],
  );
  return {
    sets,
    groups: groupsQuery.data ?? [],
    isPending: setsQuery.isPending || groupsQuery.isPending,
    // Without the series names the list still works, so only the sets decide.
    isError: setsQuery.isError,
    refetch: () => {
      void setsQuery.refetch();
      if (groupsQuery.isError) void groupsQuery.refetch();
    },
  };
}
