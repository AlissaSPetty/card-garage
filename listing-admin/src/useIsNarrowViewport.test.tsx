import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useIsNarrowViewport } from "./useIsNarrowViewport";

/**
 * The viewport switch behind `CollectionQuickViewWidget`'s desktop/mobile
 * split — if it misreports, the wrong build renders entirely. jsdom has no
 * matchMedia, so every case here installs a fake MediaQueryList.
 */

type FakeMql = MediaQueryList & {
  /** Flip `matches` and notify whichever listener API the hook subscribed with. */
  emit: (matches: boolean) => void;
  listenerCount: () => number;
};

/**
 * `modern: false` drops addEventListener to exercise the Safari <14 path.
 *
 * One MediaQueryList per query string, reused across calls: the hook reads
 * `matchMedia` twice per query (once in the `useState` initializer, once in the
 * effect that subscribes), and these tests care about the query's state, not
 * how many objects the browser handed back.
 */
function makeMatchMedia(initialMatches: boolean, { modern = true } = {}) {
  const byQuery = new Map<string, FakeMql>();
  const queries: string[] = [];

  const matchMedia = (query: string) => {
    queries.push(query);
    const existing = byQuery.get(query);
    if (existing) return existing;

    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const mql = {
      matches: initialMatches,
      media: query,
      onchange: null,
      dispatchEvent: () => false,
      emit(matches: boolean) {
        // `matches` is readonly on the real MediaQueryList type; the fake owns it.
        (mql as { matches: boolean }).matches = matches;
        for (const l of [...listeners]) l({ matches } as MediaQueryListEvent);
      },
      listenerCount: () => listeners.size,
    } as unknown as FakeMql;

    if (modern) {
      Object.assign(mql, {
        addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.add(l),
        removeEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
        // Present but must go unused when addEventListener exists.
        addListener: () => {
          throw new Error("addListener used despite addEventListener being available");
        },
        removeListener: () => {},
      });
    } else {
      Object.assign(mql, {
        addEventListener: undefined,
        removeEventListener: undefined,
        addListener: (l: (e: MediaQueryListEvent) => void) => listeners.add(l),
        removeListener: (l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
      });
    }

    byQuery.set(query, mql);
    return mql;
  };

  vi.stubGlobal("matchMedia", matchMedia);
  const mqlFor = (px: number) => {
    const mql = byQuery.get(`(max-width: ${px}px)`);
    if (!mql) throw new Error(`nothing subscribed to (max-width: ${px}px)`);
    return mql;
  };
  return { mqlFor, queries };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useIsNarrowViewport", () => {
  it("reports the query's state at mount", () => {
    makeMatchMedia(true);
    const { result } = renderHook(() => useIsNarrowViewport());
    expect(result.current).toBe(true);
  });

  it("reports false when the viewport is wide", () => {
    makeMatchMedia(false);
    const { result } = renderHook(() => useIsNarrowViewport());
    expect(result.current).toBe(false);
  });

  // The guard that keeps jsdom (and any non-browser render) on the desktop
  // build instead of crashing on a missing matchMedia.
  it("falls back to desktop when matchMedia is unavailable", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useIsNarrowViewport());
    expect(result.current).toBe(false);
  });

  it("follows change events in both directions", () => {
    const { mqlFor } = makeMatchMedia(false);
    const { result } = renderHook(() => useIsNarrowViewport());
    expect(result.current).toBe(false);

    act(() => mqlFor(640).emit(true));
    expect(result.current).toBe(true);

    act(() => mqlFor(640).emit(false));
    expect(result.current).toBe(false);
  });

  it("uses the legacy addListener API when addEventListener is absent", () => {
    const { mqlFor } = makeMatchMedia(false, { modern: false });
    const { result, unmount } = renderHook(() => useIsNarrowViewport());

    act(() => mqlFor(640).emit(true));
    expect(result.current).toBe(true);

    unmount();
    expect(mqlFor(640).listenerCount()).toBe(0);
  });

  it("unsubscribes on unmount", () => {
    const { mqlFor } = makeMatchMedia(true);
    const { unmount } = renderHook(() => useIsNarrowViewport());
    expect(mqlFor(640).listenerCount()).toBe(1);

    unmount();
    expect(mqlFor(640).listenerCount()).toBe(0);
  });

  it("builds the query from the breakpoint argument", () => {
    const { queries } = makeMatchMedia(false);
    const { rerender } = renderHook(({ px }) => useIsNarrowViewport(px), {
      initialProps: { px: 640 },
    });
    expect(queries).toContain("(max-width: 640px)");

    // A changed breakpoint re-subscribes rather than reusing the old query.
    rerender({ px: 480 });
    expect(queries).toContain("(max-width: 480px)");
  });

  it("moves its subscription when the breakpoint changes", () => {
    const { mqlFor } = makeMatchMedia(true);
    const { result, rerender } = renderHook(({ px }) => useIsNarrowViewport(px), {
      initialProps: { px: 640 },
    });
    expect(result.current).toBe(true);
    expect(mqlFor(640).listenerCount()).toBe(1);

    rerender({ px: 480 });
    expect(mqlFor(640).listenerCount()).toBe(0);
    expect(mqlFor(480).listenerCount()).toBe(1);

    // The stale query no longer drives state; the new one does.
    act(() => mqlFor(640).emit(false));
    expect(result.current).toBe(true);
    act(() => mqlFor(480).emit(false));
    expect(result.current).toBe(false);
  });
});
