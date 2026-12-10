/**
 * Navigation state the header search dropdown (SiteHeader.tsx) passes when a
 * suggestion or a "View more" row is picked: SearchPage.tsx reads it, keyed on
 * `location.key`, and scrolls its results section into view instead of
 * leaving the user at the page top. Router state (not a URL param) on
 * purpose: it is a one-shot intent for THIS navigation, so a shared link or a
 * later filter change never re-triggers the scroll.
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
