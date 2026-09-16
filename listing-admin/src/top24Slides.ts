// Pure slide-math for the Home Top 24 carousel (UI overhaul Phase 3, D6).
// Kept framework-free so the paging boundaries, clamping, and keyboard mapping
// are unit-testable without rendering the component.

/** Exactly six items per slide at every breakpoint (the grid wraps 6 → 3×2 →
 *  2×3; the *count* never changes — see the Top24Carousel CSS). */
export const TOP24_ITEMS_PER_SLIDE = 6;
/** Four slides max — the widget is "Top 24", so 4 × 6. */
export const TOP24_MAX_SLIDES = 4;
export const TOP24_MAX_ITEMS = TOP24_ITEMS_PER_SLIDE * TOP24_MAX_SLIDES; // 24

/**
 * How many slides `itemCount` items fill, capped at TOP24_MAX_SLIDES. Zero
 * items = zero slides (the carousel renders its empty state instead of a lone
 * blank slide). Fewer than 24 items fill only the slides they need — paging
 * never runs past real data (never fabricate a slide).
 */
export function slideCount(itemCount: number): number {
  if (itemCount <= 0) return 0;
  const capped = Math.min(itemCount, TOP24_MAX_ITEMS);
  return Math.min(TOP24_MAX_SLIDES, Math.ceil(capped / TOP24_ITEMS_PER_SLIDE));
}

/** Keep a stored slide index inside `[0, count-1]` (or 0 when there are no
 *  slides). Used both to clamp after the item list shrinks — e.g. the domain
 *  changed and fewer movers exist — and to guard keyboard/button jumps. */
export function clampSlideIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(index, count - 1));
}

/** The (up to six) items shown on `slideIndex`. Slices the already-capped list;
 *  a partial final slide returns fewer than six. */
export function slideItems<T>(items: readonly T[], slideIndex: number): T[] {
  const start = slideIndex * TOP24_ITEMS_PER_SLIDE;
  return items.slice(start, start + TOP24_ITEMS_PER_SLIDE);
}

export function canGoPrev(index: number): boolean {
  return index > 0;
}

export function canGoNext(index: number, count: number): boolean {
  return index < count - 1;
}

/**
 * Resolve a keyboard event to the next slide index, or null when the key is not
 * a navigation key (so the caller leaves the event alone). Arrows step and stop
 * at the ends (prev/next are disabled there); Home/End jump to the first/last.
 */
export function nextSlideForKey(
  key: string,
  index: number,
  count: number,
): number | null {
  switch (key) {
    case "ArrowRight":
      return canGoNext(index, count) ? index + 1 : index;
    case "ArrowLeft":
      return canGoPrev(index) ? index - 1 : index;
    case "Home":
      return 0;
    case "End":
      return clampSlideIndex(count - 1, count);
    default:
      return null;
  }
}

/**
 * Map a horizontal swipe (start → end clientX) to a slide step. A swipe LEFT
 * (negative delta) advances; RIGHT goes back. Returns the clamped target index,
 * or the same index when the swipe was under `threshold` or would run past an
 * end.
 */
export function swipeTarget(
  deltaX: number,
  index: number,
  count: number,
  threshold = 40,
): number {
  if (Math.abs(deltaX) < threshold) return index;
  const step = deltaX < 0 ? 1 : -1;
  return clampSlideIndex(index + step, count);
}
