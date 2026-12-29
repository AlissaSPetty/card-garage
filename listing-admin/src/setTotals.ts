import { useCallback } from "react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { fetchListingCatalogStatus, LISTING_CATALOG_STATUS_QUERY_KEY } from "./listingCatalogStatus";
import { chunkedIn } from "./idChunks";
import { setTotal, type OwnedRow, type SetTotal } from "./setProgress";
import { supabase } from "./supabaseClient";

/**
 * Checklist size and value for many sets. There is no per-set summary to read, so this adds
 * up the sets' own cards with setTotal(), the same function the set page uses. Sets asked
 * for around the same time share a request.
 */
const SETS_PER_REQUEST = 8;
const MAX_REQUESTS = 2;
const GATHER_MS = 60;

type TotalRow = Omit<OwnedRow, "id"> & { tcgplayer_price_cents: number | null };
type Waiting = { name: string; resolve: (t: SetTotal) => void; reject: (e: unknown) => void };

let waiting: Waiting[] = [];
let running = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

async function fetchBatch(batch: readonly Waiting[]) {
  const rows = await chunkedIn<TotalRow>(batch.map((w) => w.name), async (names, from, to) => {
    const { data, error } = await supabase
      .from("pokemon_card_images")
      .select("card_set, card_number, rarity, name, tcgplayer_price_cents")
      .in("card_set", names)
      .order("id")
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as TotalRow[];
  });
  const bySet = new Map<string, TotalRow[]>(batch.map((w) => [w.name, []]));
  for (const r of rows) bySet.get(r.card_set ?? "")?.push(r);
  for (const w of batch) w.resolve(setTotal(bySet.get(w.name)!));
}

function next() {
  while (running < MAX_REQUESTS && waiting.length > 0) {
    const batch = waiting.splice(0, SETS_PER_REQUEST);
    running += 1;
    void fetchBatch(batch)
      .catch((e) => batch.forEach((w) => w.reject(e)))
      .finally(() => {
        running -= 1;
        next();
      });
  }
}

export function loadSetTotal(name: string): Promise<SetTotal> {
  return new Promise((resolve, reject) => {
    waiting.push({ name, resolve, reject });
    timer ??= setTimeout(() => {
      timer = null;
      next();
    }, GATHER_MS);
  });
}

export type SetTotals = {
  /** Sets that have an answer. */
  data: Record<string, SetTotal>;
  /** Sets that could not be read. */
  failed: ReadonlySet<string>;
  done: number;
  isPending: boolean;
};

const DAY_MS = 1000 * 60 * 60 * 24;

export function useSetTotals(names: readonly string[]): SetTotals {
  // Prices change once a night, and the generation changes with them, so a total kept on
  // the device for a day still matches what the set page adds up.
  const status = useQuery({
    queryKey: LISTING_CATALOG_STATUS_QUERY_KEY,
    queryFn: fetchListingCatalogStatus,
    enabled: names.length > 0,
  });
  const generation = status.data?.generation ?? 0;
  const combine = useCallback(
    (results: UseQueryResult<SetTotal>[]): SetTotals => {
      const data: Record<string, SetTotal> = {};
      const failed = new Set<string>();
      results.forEach((r, i) => {
        if (r.data) data[names[i]] = r.data;
        else if (r.isError) failed.add(names[i]);
      });
      const done = Object.keys(data).length + failed.size;
      return { data, failed, done, isPending: done < names.length };
    },
    [names],
  );
  return useQueries({
    queries: names.map((name) => ({
      queryKey: ["set-total", generation, name],
      enabled: !status.isPending,
      staleTime: DAY_MS,
      queryFn: () => loadSetTotal(name),
    })),
    combine,
  });
}
