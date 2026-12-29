/**
 * The one URL for a set: cards and boxes together, at `/set`.
 *
 * `series` is optional and only a hint for old readers of the URL; a set is
 * identified by its name alone. `/sets?set=…` redirects here.
 */
export function setPath(cardSet: string, series?: string | null): string {
  const p = new URLSearchParams();
  p.set("set", cardSet);
  if (series) p.set("series", series);
  return `/set?${p.toString()}`;
}
