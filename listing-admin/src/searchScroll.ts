/**
 * Navigation state the header search dropdown (SiteHeader.tsx) passes when a
 * suggestion or a "View more" row is picked: SearchPage.tsx reads it, keyed on
 * `location.key`, and scrolls its results section into view instead of
 * leaving the user at the page top. Router state (not a URL param) on
 * purpose: a shared link or a later filter change never carries it.
 *
 * Router state does live on the history ENTRY, so Back/Forward onto a pick's
 * entry would present it again; SearchPage acts on it only for PUSH/REPLACE
 * navigations (`useNavigationType() !== "POP"`), which is what makes it a
 * one-shot intent for the navigation that created it.
 */
export type SearchScrollState = { scrollToResults: true };

export const SCROLL_TO_RESULTS_STATE: SearchScrollState = { scrollToResults: true };

export function wantsScrollToResults(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as { scrollToResults?: unknown }).scrollToResults === true
  );
}

/** Smooth unless the user asked the OS for reduced motion. */
export function resultsScrollBehavior(): ScrollBehavior {
  const reduce =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduce ? "auto" : "smooth";
}

/**
 * True on touch-first devices, where a pick also dismisses the on-screen
 * keyboard — whose closing animation resizes the visual viewport AFTER the
 * immediate scroll ran (SearchPage re-asserts once on that resize).
 */
export function isCoarsePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}
