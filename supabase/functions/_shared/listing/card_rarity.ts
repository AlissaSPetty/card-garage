/**
 * Rarity for crawl rows that came from an RPC whose RETURNS TABLE has no
 * `rarity` column (market_comps_next_cards / market_comps_next_deal_cards).
 *
 * sealed-unit-identity: listingMismatchReason() derives the tight sealed test
 * (blank number AND rarity null AND not a code card) from `rarity`, so every
 * ingest path must carry it — a numberless single judged with rarity unknown
 * would get the sealed unit/accessory rules on one path and not on another.
 * Rather than drop+recreate the two RPCs to widen their result type, the BIN
 * crawl re-reads `rarity` by id after the RPC.
 *
 * Fail-closed: a read error is returned, never swallowed — the caller fails
 * the batch (the cron retries next tick) instead of judging titles with an
 * unknown rarity. A row the read does not return keeps `rarity: null`
 * (the card was deleted between the RPC and the read; there is nothing to
 * ingest for it anyway).
 */

/** Max ids per `.in()` call — keeps the PostgREST URL short (uuid = 36 chars). */
export const RARITY_IN_CHUNK = 120;

type RarityReadAdmin = {
  from: (table: string) => {
    select: (cols: string) => {
      in: (
        col: string,
        values: string[],
      ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
    };
  };
};

export async function attachCardRarity<T extends { id: string }>(
  // Loosely typed on purpose: the supabase-js client's generics overflow the
  // checker (TS2589) when matched against a structural type.
  adminClient: { from: (table: string) => unknown },
  cards: T[],
): Promise<{ cards: (T & { rarity: string | null })[]; error: null } | { cards: null; error: string }> {
  const admin = adminClient as RarityReadAdmin;
  const rarityById = new Map<string, string | null>();
  for (let i = 0; i < cards.length; i += RARITY_IN_CHUNK) {
    const ids = cards.slice(i, i + RARITY_IN_CHUNK).map((c) => c.id);
    const { data, error } = await admin
      .from("pokemon_card_images")
      .select("id, rarity")
      .in("id", ids);
    if (error) return { cards: null, error: `rarity read: ${error.message}` };
    for (const r of (data ?? []) as { id: string; rarity: string | null }[]) {
      rarityById.set(r.id, r.rarity ?? null);
    }
  }
  return {
    cards: cards.map((c) => ({ ...c, rarity: rarityById.get(c.id) ?? null })),
    error: null,
  };
}
