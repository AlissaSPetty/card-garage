/**
 * "123/456" passthrough, "—" for blank/null. Shared by CardDetailPage's
 * header/name-block/tags and SetCompletionBox's top-3 list so both format
 * card numbers identically.
 */
export function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}
