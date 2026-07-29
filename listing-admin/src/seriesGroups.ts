import { supabase } from "./supabaseClient";

/**
 * Series groups (2026-07-29) — the source for the dashboard's TWO Series
 * dropdowns: "Series" (the mainline eras — Scarlet & Violet, Mega Evolution,
 * Sun & Moon, …) and "Promos & specials" (Burger King Promos, Jumbo Cards,
 * Trainer Kits, …), which sits at the far end of the filter row after Card #.
 *
 * The grouping lives in the `pokemon_series_group` table (migration
 * 20260929000000), NOT in this file: `pokemon_card_images.series` is derived
 * mechanically from the tcgcsv group name, so it mixes era codes (ME, SV) with
 * one-entry-per-set legacy values (FOSSIL, EX EMERALD) and rolling promo
 * collections. That table also replaced three hardcoded constants that used to
 * live here — SUN_AND_MOON_SERIES_VALUES, XY_SERIES_VALUES and
 * PROMO_PARENT_SERIES — which were the same "collapse raw series into a
 * display era" job solved twice by hand.
 *
 * A group's `seriesValues` are the raw DB values it covers; the grid filters
 * with `series in (…)`, which is what the old virtual Sun & Moon / XY
 * groupings did and keeps the (series, …) indexes in play.
 */

export type SeriesTier = "main" | "secondary";

export type SeriesGroup = {
  groupKey: string;
  displayName: string;
  tier: SeriesTier;
  sortNewest: string | null;
  /** Raw pokemon_card_images.series values this group covers. */
  seriesValues: string[];
};

type SeriesGroupRpcRow = {
  group_key?: unknown;
  display_name?: unknown;
  tier?: unknown;
  sort_newest?: unknown;
  series_values?: unknown;
};

/** Rows arrive pre-ordered (main newest-first, secondary alphabetical). */
export function seriesGroupsFromRpc(data: unknown): SeriesGroup[] {
  if (!Array.isArray(data)) return [];
  const out: SeriesGroup[] = [];
  for (const raw of data as SeriesGroupRpcRow[]) {
    const groupKey = typeof raw?.group_key === "string" ? raw.group_key.trim() : "";
    if (!groupKey) continue;
    const seriesValues = Array.isArray(raw.series_values)
      ? raw.series_values.filter((v): v is string => typeof v === "string" && v.trim() !== "")
      : [];
    out.push({
      groupKey,
      displayName:
        typeof raw.display_name === "string" && raw.display_name.trim()
          ? raw.display_name
          : groupKey,
      // Anything the RPC can't classify comes back 'secondary' already; the
      // guard here only covers a malformed row.
      tier: raw.tier === "main" ? "main" : "secondary",
      sortNewest: typeof raw.sort_newest === "string" ? raw.sort_newest : null,
      seriesValues,
    });
  }
  return out;
}

export async function fetchSeriesGroups(): Promise<SeriesGroup[]> {
  const { data, error } = await supabase.rpc("list_pokemon_series_groups");
  if (error) throw error;
  return seriesGroupsFromRpc(data);
}

export function seriesGroupsByTier(
  groups: SeriesGroup[],
  tier: SeriesTier,
): SeriesGroup[] {
  return groups.filter((g) => g.tier === tier);
}

export function findSeriesGroup(
  groups: SeriesGroup[],
  groupKey: string,
): SeriesGroup | undefined {
  const key = groupKey.trim();
  if (!key) return undefined;
  return groups.find((g) => g.groupKey === key);
}

/**
 * Raw series values to filter the grid by for a picked group. Empty when the
 * group list hasn't loaded yet OR the key is unknown — callers must treat an
 * empty result as "not resolved" rather than "no filter", or a group pick
 * would silently widen to the whole catalog.
 */
export function seriesValuesForGroup(groups: SeriesGroup[], groupKey: string): string[] {
  return findSeriesGroup(groups, groupKey)?.seriesValues ?? [];
}

/**
 * Set-label cleanup inside a group. Only Sun & Moon and XY strip a prefix, and
 * only because every one of their set names repeats the era ("SM - Lost
 * Thunder" inside a dropdown already labelled Sun & Moon) — that is exactly
 * what stripSmPrefix/stripXyPrefix did before groups existed.
 *
 * Deliberately NOT generalized to every group: "ME05: Pitch Black" and "SV10:
 * Destined Rivals" carry a set NUMBER in the prefix that sellers navigate by,
 * so stripping it there would lose information rather than noise.
 */
export function setLabelForGroup(groupKey: string, cardSet: string): string {
  if (groupKey === "sm") return cardSet.replace(/^SM\s*-\s*/i, "").replace(/^SM\s+/i, "").trim();
  if (groupKey === "xy") return cardSet.replace(/^XY\s*-\s*/i, "").replace(/^XY\s+/i, "").trim();
  return cardSet;
}
