import { SEALED_CATEGORY_CHIPS } from "./catalogFilters";
import { NO_FILTERS, type CatalogFilters } from "./FilterSheet";

const NAMES = {
  series: "series",
  cardSet: "set",
  boxType: "type",
  rarity: "rarity",
  cardNumber: "number",
  owned: "owned",
  trend: "trend",
} as const;

const oneOf = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Filters live in the URL, so Back, reload and a shared link keep them. */
export function readFilters(p: URLSearchParams, show: CatalogFilters["show"]): CatalogFilters {
  return {
    show,
    series: (p.get(NAMES.series) ?? "").trim(),
    cardSet: (p.get(NAMES.cardSet) ?? "").trim(),
    boxType: oneOf(p.get(NAMES.boxType), SEALED_CATEGORY_CHIPS.map((c) => c.key), NO_FILTERS.boxType as never),
    rarity: p.getAll(NAMES.rarity).filter(Boolean),
    cardNumber: (p.get(NAMES.cardNumber) ?? "").trim(),
    owned: oneOf(p.get(NAMES.owned), ["have", "missing"], "all" as never),
    trend: oneOf(p.get(NAMES.trend), ["up", "down"], "any" as never),
  };
}

/** Leaves every other param alone, and leaves out filters that are off. */
export function writeFilters(p: URLSearchParams, f: CatalogFilters): URLSearchParams {
  const next = new URLSearchParams(p);
  for (const [key, name] of Object.entries(NAMES) as [keyof typeof NAMES, string][]) {
    next.delete(name);
    const value = f[key];
    if (Array.isArray(value)) value.forEach((v) => next.append(name, v));
    else if (value.trim() && value !== NO_FILTERS[key]) next.set(name, value.trim());
  }
  return next;
}
