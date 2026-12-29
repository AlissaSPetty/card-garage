import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { isSingleCard } from "../catalogKind";
import { ROWS_PAGE_SIZE } from "../idChunks";
import { binderMembersOptions, type BinderMember } from "../useBinder";
import { myCollectionsKey, type MyCollection } from "../useMyCollections";
import type { BinderCounts } from "./model";

export type BinderCover = { name: string; imageUrl: string | null; isBox: boolean };

type Contents = {
  counts: Record<string, BinderCounts>;
  covers: Record<string, BinderCover>;
  /** Owned binders someone else is in. RLS returns other people's rows to the owner only. */
  sharedIds: string[];
};

type CatalogBits = {
  name: string;
  image_url: string | null;
  card_number: string | null;
  rarity: string | null;
};

/** Beyond this many rows the counts would cost more than they are worth, so they are left out. */
const MAX_PAGES = 8;

type QtyRow = { collection_id: string; quantity: number };

async function pagedQty(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<QtyRow[] | null> {
  const out: QtyRow[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const from = i * ROWS_PAGE_SIZE;
    const { data, error } = await page(from, from + ROWS_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as QtyRow[];
    out.push(...rows);
    if (rows.length < ROWS_PAGE_SIZE) return out;
  }
  return null;
}

async function fetchContents(ids: string[], userId: string): Promise<Contents> {
  const cards = (from: number, to: number) =>
    supabase
      .from("user_collection_cards")
      .select("collection_id, quantity")
      .in("collection_id", ids)
      .gt("quantity", 0)
      .order("id")
      .range(from, to);
  const graded = (from: number, to: number) =>
    supabase
      .from("user_graded_cards")
      .select("collection_id, quantity")
      .in("collection_id", ids)
      .gt("quantity", 0)
      .order("id")
      .range(from, to);

  const [raw, slabs, unnumbered, covers, others] = await Promise.all([
    pagedQty(cards),
    pagedQty(graded),
    supabase
      .from("user_collection_cards")
      .select("collection_id, quantity, pokemon_card_images!inner(name, card_number, rarity)")
      .in("collection_id", ids)
      .gt("quantity", 0)
      .or("card_number.is.null,card_number.eq.", { referencedTable: "pokemon_card_images" }),
    // The most valuable card in each binder, one row per binder.
    supabase
      .from("user_collections")
      .select(
        "id, user_collection_cards(quantity, pokemon_card_images!inner(name, image_url, card_number, rarity, tcgplayer_price_cents))",
      )
      .in("id", ids)
      .gt("user_collection_cards.quantity", 0)
      .order("pokemon_card_images(tcgplayer_price_cents)", {
        referencedTable: "user_collection_cards",
        ascending: false,
        nullsFirst: false,
      })
      .limit(1, { referencedTable: "user_collection_cards" }),
    supabase
      .from("collection_members")
      .select("collection_id")
      .in("collection_id", ids)
      .neq("user_id", userId),
  ]);
  for (const r of [unnumbered, covers, others]) if (r.error) throw new Error(r.error.message);

  const counts: Record<string, BinderCounts> = {};
  if (raw && slabs) {
    for (const id of ids) counts[id] = { cards: 0, boxes: 0 };
    for (const r of [...raw, ...slabs]) {
      if (counts[r.collection_id]) counts[r.collection_id].cards += r.quantity;
    }
    type Row = QtyRow & { pokemon_card_images: CatalogBits };
    for (const r of (unnumbered.data ?? []) as unknown as Row[]) {
      const c = counts[r.collection_id];
      if (!c || isSingleCard(r.pokemon_card_images)) continue;
      c.cards -= r.quantity;
      c.boxes += r.quantity;
    }
  }

  const coverById: Record<string, BinderCover> = {};
  type CoverRow = { id: string; user_collection_cards: { pokemon_card_images: CatalogBits }[] };
  for (const r of (covers.data ?? []) as unknown as CoverRow[]) {
    const card = r.user_collection_cards[0]?.pokemon_card_images;
    if (card) {
      coverById[r.id] = { name: card.name, imageUrl: card.image_url, isBox: !isSingleCard(card) };
    }
  }

  return {
    counts,
    covers: coverById,
    sharedIds: [...new Set(((others.data ?? []) as { collection_id: string }[]).map((r) => r.collection_id))],
  };
}

export type BinderSummaries = {
  counts: Record<string, BinderCounts>;
  covers: Record<string, BinderCover>;
  /** Missing until known. A binder nobody else is in gets an empty list. */
  members: Record<string, BinderMember[]>;
};

/**
 * What the binder lists show next to each name. Everything is optional: the
 * names and the buttons work without it, and a failed read only leaves it out.
 */
export function useBinderSummaries(
  userId: string,
  collections: readonly MyCollection[] | undefined,
): BinderSummaries {
  const ids = useMemo(() => (collections ?? []).map((c) => c.id).sort(), [collections]);
  const { data } = useQuery({
    // Under my-collections: never persisted to IndexedDB, refreshed with the list.
    queryKey: [...myCollectionsKey(userId), "summaries", ids.join(",")],
    queryFn: () => fetchContents(ids, userId),
    enabled: ids.length > 0,
    staleTime: 10_000,
  });

  const sharedIds = useMemo(() => {
    const out = new Set(data?.sharedIds ?? []);
    for (const c of collections ?? []) if (c.role !== "owner") out.add(c.id);
    return [...out];
  }, [data, collections]);
  const rosters = useQueries({ queries: sharedIds.map((id) => binderMembersOptions(id)) });

  const members: Record<string, BinderMember[]> = {};
  if (data) for (const c of collections ?? []) if (c.role === "owner") members[c.id] = [];
  sharedIds.forEach((id, i) => {
    const list = rosters[i]?.data;
    if (list) members[id] = list;
    else delete members[id];
  });
  return { counts: data?.counts ?? {}, covers: data?.covers ?? {}, members };
}
