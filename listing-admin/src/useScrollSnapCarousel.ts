import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

/**
 * Horizontal scroll-snap carousel mechanics, shared so the Home "Latest release"
 * strip (LatestSetCarousel) and the "Top 24 movers" strip (Top24Carousel) are
 * literally the same carousel — same paging, arrows, dots and keyboard nav
 * (issue #40, "Top 24 should use the same carousel as latest release").
 *
 * Paging is derived from the native scroll position (scrollWidth / clientWidth)
 * rather than fixed slides, so the number of visible items per page follows the
 * viewport width and item widths are owned by the caller's CSS. Touch/trackpad
 * swipe is the browser's native scroll — no swipe handlers needed.
 *
 * Attach `viewportRef` to the scrolling `<ul>` track and `onKeyDown` to it;
 * render arrows against `page`/`pageCount` with `goToPage`, and dots when
 * `pageCount > 1`. Pass the item count so paging re-measures when it changes.
 */
export function useScrollSnapCarousel(itemCount: number) {
  const viewportRef = useRef<HTMLUListElement>(null);
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el || el.clientWidth === 0) return;
    const pages = Math.max(1, Math.round(el.scrollWidth / el.clientWidth));
    setPageCount(pages);
    setPage(Math.min(pages - 1, Math.round(el.scrollLeft / el.clientWidth)));
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    measure();
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [measure, itemCount]);

  const goToPage = useCallback(
    (p: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(p, pageCount - 1));
      el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
    },
    [pageCount],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") { e.preventDefault(); goToPage(page + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); goToPage(page - 1); }
      else if (e.key === "Home") { e.preventDefault(); goToPage(0); }
      else if (e.key === "End") { e.preventDefault(); goToPage(pageCount - 1); }
    },
    [goToPage, page, pageCount],
  );

  return { viewportRef, page, pageCount, goToPage, onKeyDown };
}
