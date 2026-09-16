import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_URL_TTL_SECONDS, useSetImages } from "./useSetImages";

/**
 * The read side of set logos. Two things carry the risk here: the bucket is
 * PRIVATE, so a path is worthless until it is signed (and signing can fail per
 * path), and both `logo_path` and `symbol_path` are nullable — 68 of ~217 sets
 * have no row at all. Every assertion below is about the hook telling the truth
 * in those partial cases: a set appears in the map only when it has a URL a
 * caller can actually render.
 *
 * The DB query fetches ALL rows (no .in() filter) to avoid a PostgREST parsing
 * issue where set names containing ")" — e.g. "Base Set (Shadowless)" — close
 * the in.(…) expression prematurely and produce a URI Malformed error.
 */

type Row = { card_set: string; logo_path: string | null; symbol_path: string | null };

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  selectError: null as { message: string } | null,
  /** `{ bucket, paths, expiresIn }` per createSignedUrls call. */
  signCalls: [] as { bucket: string; paths: string[]; expiresIn: number }[],
  /** Paths that must come back unsigned (Storage returned a per-item error). */
  unsignable: new Set<string>(),
  signError: null as { message: string } | null,
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: () => {
      const builder = {
        select: () => builder,
        order: () => builder,
        range: (from: number, to: number) =>
          Promise.resolve(
            state.selectError
              ? { data: null, error: state.selectError }
              : { data: state.rows.slice(from, to + 1), error: null },
          ),
      };
      return builder;
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: (paths: string[], expiresIn: number) => {
          state.signCalls.push({ bucket, paths, expiresIn });
          if (state.signError) return Promise.resolve({ data: null, error: state.signError });
          return Promise.resolve({
            data: paths.map((path) =>
              state.unsignable.has(path)
                ? { path, signedUrl: null, error: "Object not found" }
                : { path, signedUrl: `https://signed.test/${path}`, error: null },
            ),
            error: null,
          });
        },
      }),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  state.rows = [];
  state.selectError = null;
  state.signCalls = [];
  state.unsignable = new Set();
  state.signError = null;
});

describe("useSetImages", () => {
  it("returns an empty map and issues no request when there are no sets", async () => {
    const { result } = renderHook(() => useSetImages([]), { wrapper });

    await Promise.resolve();
    expect(result.current.size).toBe(0);
    expect(state.signCalls).toHaveLength(0);

    // Stable identity: a fresh Map each render would break any caller that
    // keys a useMemo on it.
    const first = result.current;
    expect(result.current).toBe(first);
  });

  it("returns both URLs when a set has a logo and a symbol", async () => {
    state.rows = [{ card_set: "Base Set 2", logo_path: "p/base4-logo.webp", symbol_path: "p/base4-symbol.webp" }];
    const { result } = renderHook(() => useSetImages(["Base Set 2"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get("Base Set 2")).toEqual({
      logoUrl: "https://signed.test/p/base4-logo.webp",
      symbolUrl: "https://signed.test/p/base4-symbol.webp",
    });

    // Private bucket + a TTL well past the 5-day staleTime, so a cached URL is
    // never served after it has expired.
    expect(state.signCalls.every((c) => c.bucket === "pokemon-sets")).toBe(true);
    expect(state.signCalls.every((c) => c.expiresIn === SIGNED_URL_TTL_SECONDS)).toBe(true);
    expect(SIGNED_URL_TTL_SECONDS).toBeGreaterThan(5 * 24 * 60 * 60);
  });

  it("omits logoUrl when logo_path is null", async () => {
    state.rows = [{ card_set: "Undaunted", logo_path: null, symbol_path: "p/hgss3-symbol.webp" }];
    const { result } = renderHook(() => useSetImages(["Undaunted"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get("Undaunted")).toEqual({
      symbolUrl: "https://signed.test/p/hgss3-symbol.webp",
    });
    expect(result.current.get("Undaunted")).not.toHaveProperty("logoUrl");
  });

  it("omits symbolUrl when symbol_path is null", async () => {
    state.rows = [{ card_set: "Jungle", logo_path: "p/base2-logo.webp", symbol_path: null }];
    const { result } = renderHook(() => useSetImages(["Jungle"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get("Jungle")).toEqual({ logoUrl: "https://signed.test/p/base2-logo.webp" });
    expect(result.current.get("Jungle")).not.toHaveProperty("symbolUrl");
  });

  it("handles set names containing parentheses without URI errors", async () => {
    // "Base Set (Shadowless)" contains ")" which broke PostgREST's .in.(…)
    // filter syntax. Fetching all rows avoids this entirely.
    state.rows = [
      { card_set: "Base Set (Shadowless)", logo_path: "p/base1-logo.webp", symbol_path: null },
    ];
    const { result } = renderHook(
      () => useSetImages(["Base Set (Shadowless)"]),
      { wrapper },
    );

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get("Base Set (Shadowless)")?.logoUrl).toBe(
      "https://signed.test/p/base1-logo.webp",
    );
  });

  it("drops a set whose only path fails to sign, and keeps the rest of the batch", async () => {
    state.rows = [
      { card_set: "Gone", logo_path: "p/missing-logo.webp", symbol_path: null },
      { card_set: "Fossil", logo_path: "p/base3-logo.webp", symbol_path: null },
    ];
    state.unsignable = new Set(["p/missing-logo.webp"]);

    const { result } = renderHook(() => useSetImages(["Gone", "Fossil"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(1));
    // An entry with no renderable URL would read to a caller as "this set has
    // an image", so the set is absent rather than present-and-empty.
    expect(result.current.has("Gone")).toBe(false);
    expect(result.current.get("Fossil")?.logoUrl).toBe("https://signed.test/p/base3-logo.webp");
  });

  it("degrades to an empty map when the whole signing call fails", async () => {
    state.rows = [{ card_set: "Fossil", logo_path: "p/base3-logo.webp", symbol_path: null }];
    state.signError = { message: "storage unavailable" };

    const { result } = renderHook(() => useSetImages(["Fossil"]), { wrapper });

    await waitFor(() => expect(state.signCalls.length).toBeGreaterThan(0));
    expect(result.current.size).toBe(0);
  });

  it("excludes a row whose paths are both null", async () => {
    state.rows = [
      { card_set: "Pathless", logo_path: null, symbol_path: null },
      { card_set: "Jungle", logo_path: "p/base2-logo.webp", symbol_path: null },
    ];
    const { result } = renderHook(() => useSetImages(["Pathless", "Jungle"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.has("Pathless")).toBe(false);
    // Nothing unsignable was asked for either — a null path is not a request.
    expect(state.signCalls.flatMap((c) => c.paths)).toEqual(["p/base2-logo.webp"]);
  });

  it("de-duplicates repeated card_set inputs and returns one result per set", async () => {
    state.rows = [{ card_set: "Jungle", logo_path: "p/base2-logo.webp", symbol_path: null }];
    const { result } = renderHook(
      () => useSetImages(["Jungle", "Jungle", "Jungle"]),
      { wrapper },
    );

    await waitFor(() => expect(result.current.size).toBe(1));
    // The path is signed exactly once (de-duplicated before signing).
    expect(state.signCalls.flatMap((c) => c.paths)).toEqual(["p/base2-logo.webp"]);
  });

  it("signs a shared image path only once across sets", async () => {
    // "Base Set (Shadowless)" deliberately reuses the Base Set logo.
    state.rows = [
      { card_set: "Base Set", logo_path: "p/base1-logo.webp", symbol_path: null },
      { card_set: "Base Set (Shadowless)", logo_path: "p/base1-logo.webp", symbol_path: null },
    ];
    const { result } = renderHook(
      () => useSetImages(["Base Set", "Base Set (Shadowless)"]),
      { wrapper },
    );

    await waitFor(() => expect(result.current.size).toBe(2));
    expect(state.signCalls.flatMap((c) => c.paths)).toEqual(["p/base1-logo.webp"]);
    expect(result.current.get("Base Set (Shadowless)")?.logoUrl).toBe(
      "https://signed.test/p/base1-logo.webp",
    );
  });

  it("returns an empty map when a set has no row at all", async () => {
    state.rows = [];
    const { result } = renderHook(() => useSetImages(["Unmapped Set"]), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(0));
    expect(state.signCalls).toHaveLength(0);
  });
});
