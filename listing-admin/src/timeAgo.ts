/**
 * Human-readable relative time helper.
 *
 * Returns spelled-out strings ("2 hours ago", "3 days ago") suited for
 * "last synced" labels. Distinct from priceFormat.formatRelativeAgo which
 * returns abbreviated forms ("2h ago") used in the sold-comp sub-lines.
 *
 * Pure function — no Supabase/React imports, Vitest-testable.
 */
export function timeAgo(date: Date | string | null | undefined): string {
  if (date == null || date === "") return "—";
  const then = (date instanceof Date ? date : new Date(date as string)).getTime();
  if (Number.isNaN(then)) return "—";
  const sec = Math.round((Date.now() - then) / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec} seconds ago`;
  const min = Math.floor(sec / 60);
  if (min === 1) return "1 minute ago";
  if (min < 60) return `${min} minutes ago`;
  const h = Math.floor(min / 60);
  if (h === 1) return "1 hour ago";
  if (h < 24) return `${h} hours ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "1 day ago";
  if (d < 14) return `${d} days ago`;
  const w = Math.floor(d / 7);
  if (w === 1) return "1 week ago";
  if (d < 60) return `${w} weeks ago`;
  const mo = Math.floor(d / 30);
  if (mo === 1) return "1 month ago";
  if (d < 365) return `${mo} months ago`;
  const yr = Math.floor(d / 365);
  if (yr === 1) return "1 year ago";
  return `${yr} years ago`;
}
