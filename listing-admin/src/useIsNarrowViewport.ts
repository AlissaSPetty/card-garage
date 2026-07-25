import { useEffect, useState } from "react";

/**
 * Viewport-width switch for components that render a genuinely different tree
 * on phones rather than reflowing one tree with CSS.
 *
 * Used by `CollectionQuickViewWidget` (2026-07-24): its desktop build is the
 * 3-column body and its mobile build is the design-3a tabbed card — two
 * different DOMs, so a media query alone can't pick between them.
 *
 * Defaults to `false` (desktop) when `matchMedia` is unavailable (jsdom without
 * a stub, or any non-browser render), so nothing crashes in tests.
 */
export function useIsNarrowViewport(maxWidthPx = 640): boolean {
  const query = `(max-width: ${maxWidthPx}px)`;
  const [matches, setMatches] = useState(() => matchesNow(query));

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    // addListener is the Safari <14 fallback; both are no-ops on modern engines.
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, [query]);

  return matches;
}

function matchesNow(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

export default useIsNarrowViewport;
