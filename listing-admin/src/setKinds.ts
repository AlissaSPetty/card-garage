import { stripSetCodePrefix } from "./catalogTile";
import type { SeriesTier } from "./seriesGroups";

export type SetKind = "main" | "special" | "promos";

/** "ME05: Pitch Black" and "SM - Team Up" are "Pitch Black" and "Team Up". */
export function setDisplayName(cardSet: string): string {
  return stripSetCodePrefix(cardSet).replace(/^(SM|XY)\s*-\s*/i, "").trim() || cardSet;
}

/** "Delta Reign Booster Box" inside Delta Reign is just "Booster Box". */
export function boxDisplayName(name: string, cardSet: string | null | undefined): string {
  if (!cardSet) return name;
  const set = setDisplayName(cardSet);
  if (!name.toLowerCase().startsWith(`${set.toLowerCase()} `)) return name;
  return name.slice(set.length).replace(/^[\s:-]+/, "").trim() || name;
}

const PROMO = /\bpromos?\b|mcdonald|burger king|\bpop series\b|league|prize pack|championship|professor program|e-reader sample/i;
/** Numbered expansions: "ME05: …", "SWSH12: …", "SM - …", "XY Base Set". */
const NUMBERED = /^[A-Z]{2,5}\d+:|^(SM|XY)\s*-\s|^(SM|XY) Base Set$/i;
/** Extra cards that come inside another set, never a set of their own. */
const SUBSET = /trainer gallery|galarian gallery|radiant collection|shiny vault|classic collection|\benergies$/i;
/** From XY on every regular expansion carries a number, so one without is a special set. */
const NUMBERED_ERAS = new Set(["me", "sv", "swsh", "sm", "xy"]);

/**
 * Which tab of "Past sets" a set belongs to. The catalog only knows main eras from
 * promo collections, so special sets are told apart by how tcgcsv names them.
 */
export function setKind(cardSet: string, tier: SeriesTier | null, groupKey: string): SetKind {
  if (PROMO.test(cardSet)) return "promos";
  if (SUBSET.test(cardSet)) return "special";
  if (tier === "secondary") return "special";
  if (NUMBERED.test(cardSet)) return "main";
  if (tier === "main" && !NUMBERED_ERAS.has(groupKey)) return "main";
  return "special";
}
