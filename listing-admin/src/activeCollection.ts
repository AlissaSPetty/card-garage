import { useCallback, useEffect, useState } from "react";

/**
 * App-wide active collection_id, synced cross-tab.
 *
 * Extends the collectionScope.ts pattern (localStorage + same-tab CustomEvent)
 * with a `storage` event listener so switching binders in tab A propagates to
 * tab B on the same device — prevents a user from adding a card in tab B
 * thinking it's going to the binder they picked in tab A.
 *
 * On login, callers should call writeActiveCollectionId with the user's
 * favorite collection id (or personal collection id if no favorite).
 */

export type ActiveCollectionId = string | null;

const STORAGE_KEY = "listing-admin-active-collection";
const EVENT = "cg:active-collection";

export function readActiveCollectionId(): ActiveCollectionId {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeActiveCollectionId(id: ActiveCollectionId): void {
  try {
    if (id === null) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, id);
    }
  } catch {
    // private mode / quota — best effort
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ActiveCollectionId>(EVENT, { detail: id }));
  }
}

/**
 * Reactive accessor. Returns `[activeId, setActiveId]`.
 * `setActiveId` persists AND broadcasts cross-tab.
 */
export function useActiveCollectionId(): [
  ActiveCollectionId,
  (id: ActiveCollectionId) => void,
] {
  const [id, setId] = useState<ActiveCollectionId>(readActiveCollectionId);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<ActiveCollectionId>).detail;
      setId(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setId(e.newValue);
    };
    window.addEventListener(EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const set = useCallback((next: ActiveCollectionId) => {
    setId(next);
    writeActiveCollectionId(next);
  }, []);

  return [id, set];
}
