import { useCallback, useSyncExternalStore } from "react";

/**
 * The colour the user picked for the app (docs/design/collector-redesign).
 *
 * Works like theme.ts: one localStorage key, applied as
 * `html[data-primary="…"]`, which ui/tokens.css turns into the `--cx-*` tokens.
 * index.html sets the attribute inline before first paint (same key, same ids),
 * so there is no flash; `initPrimaryColor()` is the fallback for that script.
 *
 * Changes are broadcast with a CustomEvent (same tab) and `storage` (other tabs).
 */
export type PrimaryColor =
  | "cobalt"
  | "bubblegum"
  | "tangerine"
  | "violet"
  | "aqua"
  | "raspberry";

export type PrimaryColorOption = {
  id: PrimaryColor;
  /** The name shown to people. */
  name: string;
  /** The block colour, for swatches and the browser's theme-color. */
  block: string;
  /** The text colour on the block. */
  onBlock: string;
};

/** In the order the swatches are shown. Values must match ui/tokens.css (tested). */
export const PRIMARY_COLORS: readonly PrimaryColorOption[] = [
  { id: "cobalt", name: "Cobalt", block: "#3339e0", onBlock: "#ffffff" },
  { id: "bubblegum", name: "Bubblegum", block: "#ff85b8", onBlock: "#2b0717" },
  { id: "tangerine", name: "Tangerine", block: "#ff7f3b", onBlock: "#2a0e02" },
  { id: "violet", name: "Violet", block: "#6d28d9", onBlock: "#ffffff" },
  { id: "aqua", name: "Aqua", block: "#54d3d6", onBlock: "#04282b" },
  { id: "raspberry", name: "Raspberry", block: "#b0164f", onBlock: "#ffffff" },
];

export const DEFAULT_PRIMARY_COLOR: PrimaryColor = "cobalt";
export const PRIMARY_COLOR_STORAGE_KEY = "listing-admin-primary";
const EVENT = "cg:primary-color";

function isPrimaryColor(v: unknown): v is PrimaryColor {
  return PRIMARY_COLORS.some((c) => c.id === v);
}

export function primaryColorOption(id: PrimaryColor): PrimaryColorOption {
  return PRIMARY_COLORS.find((c) => c.id === id) ?? PRIMARY_COLORS[0];
}

/** The stored choice, or null when the user has never picked one. */
export function getStoredPrimaryColor(): PrimaryColor | null {
  try {
    const raw = localStorage.getItem(PRIMARY_COLOR_STORAGE_KEY);
    return isPrimaryColor(raw) ? raw : null;
  } catch {
    return null; // private mode
  }
}

/** The colour on screen now. */
export function getPrimaryColor(): PrimaryColor {
  const current = document.documentElement.dataset.primary;
  return isPrimaryColor(current) ? current : DEFAULT_PRIMARY_COLOR;
}

/** True when the text on the colour block is white (so the status bar text is too). */
export function primaryHasLightInk(id: PrimaryColor = getPrimaryColor()): boolean {
  return primaryColorOption(id).onBlock === "#ffffff";
}

function paint(id: PrimaryColor): void {
  const root = document.documentElement;
  root.dataset.primary = id;
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute("content", primaryColorOption(id).block);
}

/** Pick a colour: paints it, stores it and tells every listener. */
export function applyPrimaryColor(id: PrimaryColor): void {
  paint(id);
  try {
    localStorage.setItem(PRIMARY_COLOR_STORAGE_KEY, id);
  } catch {
    // best effort; the event below still updates this tab
  }
  window.dispatchEvent(new CustomEvent<PrimaryColor>(EVENT, { detail: id }));
}

/** Run before React renders. Does not store the default, so a later default can change. */
export function initPrimaryColor(): PrimaryColor {
  const id = getStoredPrimaryColor() ?? DEFAULT_PRIMARY_COLOR;
  paint(id);
  return id;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PRIMARY_COLOR_STORAGE_KEY) return;
    paint(isPrimaryColor(e.newValue) ? e.newValue : DEFAULT_PRIMARY_COLOR);
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** `[color, setColor]`. Every consumer stays in step, in this tab and others. */
export function usePrimaryColor(): [PrimaryColor, (next: PrimaryColor) => void] {
  const color = useSyncExternalStore(subscribe, getPrimaryColor, () => DEFAULT_PRIMARY_COLOR);
  const set = useCallback((next: PrimaryColor) => applyPrimaryColor(next), []);
  return [color, set];
}
