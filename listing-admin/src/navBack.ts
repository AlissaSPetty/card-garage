/**
 * Back-navigation helpers.
 *
 * `navigate(-1)` is a no-op (or leaves the app entirely) when the current entry
 * is the first one in the session — which is exactly what happens on a card page
 * opened straight from a shared/SEO link. React Router's BrowserRouter stamps an
 * `idx` onto `window.history.state`; it is 0 for a direct load and increments for
 * every in-app push, so `idx > 0` means there is an in-app entry to go back to.
 */
export function hasAppHistory(): boolean {
  if (typeof window === "undefined") return false;
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" && idx > 0;
}
