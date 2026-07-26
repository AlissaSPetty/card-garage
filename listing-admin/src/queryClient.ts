import { QueryClient } from "@tanstack/react-query";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { PersistedClient } from "@tanstack/query-persist-client-core";
import { get, set, del } from "idb-keyval";

// v2: v1 entries were written before the Map/Set-aware serializer below, so any
// query that cached a Map is sitting in IndexedDB as `{}`. Bumping the key
// orphans those rather than rehydrating a broken shape.
const CACHE_KEY = "listing-admin-react-query-cache-v2";

/**
 * The persister stores the dehydrated cache as JSON, and JSON.stringify
 * flattens a Map or a Set to `{}` — a queryFn that returns one (the
 * `collection-*` insight queries all do) gets a bare object back after a
 * reload and the first `.get()`/`.has()` call throws. Tag them on the way out
 * and revive them on the way in so cached data round-trips intact.
 */
const MAP_TAG = "__cg_map__";
const SET_TAG = "__cg_set__";

function serializeCache(client: PersistedClient): string {
  return JSON.stringify(client, (_key, val) => {
    if (val instanceof Map) return { [MAP_TAG]: Array.from(val.entries()) };
    if (val instanceof Set) return { [SET_TAG]: Array.from(val.values()) };
    return val;
  });
}

function deserializeCache(text: string): PersistedClient {
  return JSON.parse(text, (_key, val) => {
    if (val == null || typeof val !== "object") return val;
    const tagged = val as Record<string, unknown>;
    if (Array.isArray(tagged[MAP_TAG])) return new Map(tagged[MAP_TAG] as [unknown, unknown][]);
    if (Array.isArray(tagged[SET_TAG])) return new Set(tagged[SET_TAG] as unknown[]);
    return val;
  });
}

/** Exported for the round-trip regression test only. */
export const __testables = { serializeCache, deserializeCache };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 1000 * 60 * 60 * 24,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export const queryPersister = createAsyncStoragePersister({
  serialize: serializeCache,
  deserialize: deserializeCache,
  storage: {
    getItem: async (key: string) => {
      const v = await get<string>(`${CACHE_KEY}:${key}`);
      return v ?? null;
    },
    setItem: async (key: string, value: string) => {
      await set(`${CACHE_KEY}:${key}`, value);
    },
    removeItem: async (key: string) => {
      await del(`${CACHE_KEY}:${key}`);
    },
  },
});
