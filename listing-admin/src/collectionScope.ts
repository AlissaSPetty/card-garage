import { useCallback, useEffect, useState } from "react";

/**
 * Shared "My Collection → Singles / Sealed" sub-view preference.
 *
 * The collection scope used to be ephemeral `useState` inside CollectionPage.
 * The global SiteHeader's My Collection dropdown needs to drive the same value
 * from a different part of the tree (and while CollectionPage is already
 * mounted), so it lives here: persisted to localStorage AND broadcast via a
 * window CustomEvent so an already-mounted CollectionPage updates live. This
 * mirrors the shape of the dashboard's cached-default-filters helpers.
 */
export type CollectionScopePref = "all" | "singles" | "sealed";

const STORAGE_KEY = "listing-admin-collection-scope";
const EVENT = "cg:collection-scope";

function isPref(v: unknown): v is CollectionScopePref {
  return v === "all" || v === "singles" || v === "sealed";
}

export function readCollectionScope(): CollectionScopePref {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isPref(raw)) return raw;
  } catch {
    // private mode / quota — fall through to the default
  }
  return "all";
}

export function writeCollectionScope(next: CollectionScopePref): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // best-effort; the in-memory broadcast below still updates open tabs' UI
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<CollectionScopePref>(EVENT, { detail: next }));
  }
}

/**
 * Reactive accessor. Returns `[scope, setScope]`; `setScope` persists AND
 * broadcasts, so every consumer (the header dropdown and the CollectionPage
 * segmented control) stays in sync.
 */
export function useCollectionScope(): [
  CollectionScopePref,
  (next: CollectionScopePref) => void,
] {
  const [scope, setScope] = useState<CollectionScopePref>(readCollectionScope);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<CollectionScopePref>).detail;
      if (isPref(detail)) setScope(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && isPref(e.newValue)) setScope(e.newValue);
    };
    window.addEventListener(EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const set = useCallback((next: CollectionScopePref) => {
    setScope(next);
    writeCollectionScope(next);
  }, []);

  return [scope, set];
}
