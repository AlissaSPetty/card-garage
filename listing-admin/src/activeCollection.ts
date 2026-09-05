import { useCallback, useEffect, useMemo, useState } from "react";
import { useMyCollections, type MyCollection } from "./useMyCollections";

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
      // `storage` fires in OTHER tabs only (the writing tab gets the
      // CustomEvent above). A null key means the whole store was cleared —
      // e.g. sign-out in another tab — which must also reset us to personal.
      if (e.key === STORAGE_KEY) setId(e.newValue);
      else if (e.key === null) setId(readActiveCollectionId());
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

/**
 * The collection every collection read/write must be scoped to.
 *
 * TWO fields, deliberately, because reads and writes need different questions
 * answered and conflating them is how a binder write lands in the personal
 * collection:
 *
 *   * `collectionId` — the concrete collection to FILTER reads by. Null means
 *     "not resolved / no explicit pick", and the reads then fall back to their
 *     historical `user_id`-scoped form (see the hook docs). Both a personal id
 *     and a binder id are legal values here.
 *
 *   * `binderId` — non-null ONLY when the target is a shared, non-personal
 *     binder. It is the RPC selector: the personal collection is served by
 *     `collection_adjust_quantity()` / `collection_add_lot(p_collection_id =>
 *     null)`, a binder by `binder_adjust_quantity()`. `binder_adjust_quantity`
 *     REFUSES a personal collection (ZB042) and `collection_add_lot` refuses a
 *     non-personal one (ZB030), so getting this wrong fails loudly rather than
 *     silently writing to the wrong place.
 */
export type CollectionTarget = {
  collectionId: string | null;
  binderId: string | null;
};

/** The pre-binder default: the caller's personal collection, unscoped reads. */
export const PERSONAL_COLLECTION_TARGET: CollectionTarget = {
  collectionId: null,
  binderId: null,
};

export type ActiveCollection = CollectionTarget & {
  /** The resolved membership row, once `useMyCollections` has loaded. */
  collection: MyCollection | null;
  /** True when the target is the personal collection (also true when unknown). */
  isPersonal: boolean;
  /** True while the membership list is still loading — see the pessimism note. */
  isResolving: boolean;
};

/**
 * Resolves the stored active-collection id against the user's actual
 * memberships. Every component that mounts a collection read/write hook calls
 * this and threads the result down; `useMyCollections` is a single shared
 * TanStack query (30 s staleTime, already mounted by the header's
 * BinderSwitcher), so the extra call sites cost no extra round trips.
 *
 * Resolution rules, each of which matches what BinderSwitcher already
 * DISPLAYS, so the picker and the data can never disagree:
 *
 *   * no stored id                → personal
 *   * stored id we are no longer a member of (stale localStorage, removed
 *     from a binder, deleted binder) → personal
 *   * stored id == the personal collection's own id (V1's BinderSwitcher wrote
 *     the id rather than null when you picked "My Collection") → personal
 *   * otherwise                   → that binder
 *
 * While the list is still loading we are deliberately PESSIMISTIC: a non-null
 * stored id is treated as a binder. Reads are correct either way (the id names
 * a real collection), and a write mis-routed this way hits the RPC's own
 * personal-collection refusal, which `useCollectionAdjust` recovers from — the
 * opposite default would silently drop a binder write into the personal
 * collection during the load window, which is exactly the bug this exists to
 * fix.
 */
export function useActiveCollection(userId: string | undefined): ActiveCollection {
  const [activeId] = useActiveCollectionId();
  const { data, isLoading } = useMyCollections(userId);

  return useMemo<ActiveCollection>(() => {
    if (!userId) {
      return { ...PERSONAL_COLLECTION_TARGET, collection: null, isPersonal: true, isResolving: false };
    }
    if (!data) {
      return {
        collectionId: activeId,
        binderId: activeId,
        collection: null,
        isPersonal: activeId == null,
        isResolving: isLoading,
      };
    }
    const match = activeId == null ? null : data.find((c: MyCollection) => c.id === activeId) ?? null;
    const personal = data.find((c: MyCollection) => c.is_default) ?? null;
    const resolved = match ?? personal;
    const isPersonal = resolved == null || resolved.is_default;
    return {
      collectionId: resolved?.id ?? null,
      binderId: isPersonal ? null : (resolved?.id ?? null),
      collection: resolved,
      isPersonal,
      isResolving: false,
    };
  }, [userId, activeId, data, isLoading]);
}

/**
 * Query-key segment for a collection scope. A literal is used rather than the
 * bare null so a key never collapses to a shorter array, and so the two
 * meanings ("personal / unscoped" vs. a real id) are visible in devtools.
 */
export function collectionKeyPart(collectionId: string | null | undefined): string {
  return collectionId ?? "personal";
}
