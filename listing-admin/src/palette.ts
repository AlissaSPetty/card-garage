export type Palette = "citron" | "lilac" | "cherry";

export const PALETTES: readonly Palette[] = ["citron", "lilac", "cherry"] as const;

export const DEFAULT_PALETTE: Palette = "citron";

const STORAGE_KEY = "listing-admin-palette";

function isPalette(v: unknown): v is Palette {
  return v === "citron" || v === "lilac" || v === "cherry";
}

export function getStoredPalette(): Palette | null {
  if (typeof window === "undefined") return null;
  const s = localStorage.getItem(STORAGE_KEY);
  return isPalette(s) ? s : null;
}

/** Set the active palette on <html> and persist it. */
export function applyPaletteToDocument(palette: Palette): void {
  document.documentElement.dataset.palette = palette;
  localStorage.setItem(STORAGE_KEY, palette);
}

/**
 * Run before React render to avoid a palette flash. Uses the stored palette,
 * else the default (citron). The default palette is also the effective one
 * when no `data-palette` attribute is present, so writing it is idempotent.
 */
export function initPaletteFromStorage(): Palette {
  if (typeof window === "undefined") return DEFAULT_PALETTE;
  const palette = getStoredPalette() ?? DEFAULT_PALETTE;
  document.documentElement.dataset.palette = palette;
  return palette;
}
