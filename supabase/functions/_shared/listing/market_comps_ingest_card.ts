/**
 * Per-card eBay Browse → market_rss_cards ingest (shared by batch `market-comps-ingest`
 * and on-demand `market-comps-card-fetch`).
 */
import { searchBrowseBinListings, type BrowseBinListing } from "./ebay_market.ts";
import {
  canonicalMarketRssTitle,
  canonicalSealedRssTitle,
  ebayCompSearchQuery,
  ebaySealedSearchQuery,
  isSealedProduct,
  type PokemonCardCompSource,
} from "./market_comps.ts";
import {
  cardHasTcgPricingScope,
  marketCompFinishesExcludedByTcg,
  marketCompFinishesFallback,
  tcgplayerActiveFinishes,
} from "./tcg_finish_scope.ts";
import { nextActiveRefreshAtIso } from "./market_refresh.ts";
import { lowValueExclusionFields } from "./low_value_guard.ts";
import {
  appendShippingRing,
  appendUniquePriceRing,
  averagePriceCents,
  isSameMarketListingUrl,
  priceHistoryFromJson,
  shippingAverageFromHistory,
  shippingHistoryFromJson,
  shippingHistoryToJson,
  type MarketCardType,
} from "./rss_market.ts";
import { serviceClient } from "./supabase_admin.ts";

type ServiceAdmin = ReturnType<typeof serviceClient>;

type DbMarketRow = {
  id: string;
  listing_url: string | null;
  ebay_item_id: string | null;
  price_cents_history: unknown;
  shipping_history: unknown;
  average_price_cents: number | null;
  previous_average_price_cents: number | null;
  shipping_average_free: boolean;
  shipping_average_cents: number | null;
  listed_date: string | null;
  card_name: string | null;
  condition: string | null;
};

/** market_rss_cards columns re-read after insert/update, kept in one place so
 *  the two selects and the DbMarketRow type never drift. */
const MARKET_RSS_CARD_COLS =
  "id, listing_url, ebay_item_id, price_cents_history, shipping_history, average_price_cents, previous_average_price_cents, shipping_average_free, shipping_average_cents, listed_date, card_name, condition";

export type IngestOneCardOptions = {
  browseLimit: number;
  maxListingsPerSearch: number;
  /** Space Browse calls to reduce eBay throttling (0 = no delay). */
  delayMs: number;
  /** When false, skip `market_rss_active_observations` inserts (on-demand detail fetches). */
  recordActiveObservations: boolean;
  /** From `pokemon_card_market_refresh.refresh_tier` for this card. */
  refreshTier: string;
  /**
   * Run the per-finish Browse searches in parallel (ignores delayMs). Safe
   * because each finish writes its own market_rss_cards row. Used by the
   * on-demand card-detail fetch; the batch crawl stays sequential + delayed.
   */
  concurrentFinishes?: boolean;
};

export type IngestOneCardResult = {
  searches: number;
  listingsProcessed: number;
  inserts: number;
  updates: number;
  errors: string[];
};

export type IngestBrowseListingsForFinishResult = {
  listingsProcessed: number;
  inserts: number;
  updates: number;
  errors: string[];
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Write pre-fetched Browse BIN listings for a single (card, finish) pair into
 * market_rss_cards and optionally market_rss_active_observations. Reused by
 * both the dedicated BIN ingest path (ingestOneCardMarketComps) and the sold
 * comps Browse fallback (tryBrowseSoldFallback in market_sold_comps_ingest_card).
 */
export async function ingestBrowseListingsForFinish(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  listings: BrowseBinListing[],
  options: { recordActiveObservations: boolean },
): Promise<IngestBrowseListingsForFinishResult> {
  const { recordActiveObservations } = options;

  let listingsProcessed = 0;
  let inserts = 0;
  let updates = 0;
  const errors: string[] = [];

  const title = isSealedProduct(card)
    ? canonicalSealedRssTitle(card)
    : canonicalMarketRssTitle(card, cardType);
  if (!title) return { listingsProcessed, inserts, updates, errors };

  const cardName = (card.name ?? "").trim();
  const cardNumber = (card.card_number ?? "").trim();
  const cardSet = (card.card_set ?? "").trim();

  const { data: existing, error: findErr } = await admin
    .from("market_rss_cards")
    .select(MARKET_RSS_CARD_COLS)
    .eq("pokemon_card_image_id", card.id)
    .eq("card_type", cardType)
    .maybeSingle();

  if (findErr) {
    errors.push(`${card.id} ${cardType} find: ${findErr.message}`);
    return { listingsProcessed, inserts, updates, errors };
  }

  let row: DbMarketRow | null = existing as DbMarketRow | null;

  const activeObsBatch: {
    pokemon_card_image_id: string;
    market_rss_card_id: string;
    card_type: string;
    ebay_item_id: string;
    observed_at: string;
    price_cents: number;
  }[] = [];

  for (const listing of listings) {
    listingsProcessed++;
    const nowIso = new Date().toISOString();
    const price = listing.priceCents;
    const ship = listing.shipping;

    if (!row) {
      const prices = appendUniquePriceRing([], price);
      const shippingH = appendShippingRing([], ship);
      const shipAvg = shippingAverageFromHistory(shippingH);

      const { data: ins, error: insErr } = await admin
        .from("market_rss_cards")
        .insert({
          rss_title: title,
          card_name: cardName || null,
          card_number: cardNumber || null,
          card_set: cardSet || null,
          pokemon_card_image_id: card.id,
          card_type: cardType,
          listed_date: listing.listedDate,
          price_cents_history: prices,
          shipping_history: shippingHistoryToJson(shippingH),
          shipping_average_free: shipAvg.free,
          shipping_average_cents: shipAvg.free ? null : shipAvg.cents,
          average_price_cents: averagePriceCents(prices),
          previous_average_price_cents: null,
          quantity: 1,
          ebay_item_id: listing.itemId,
          listing_url: listing.itemWebUrl,
          condition: listing.condition,
          last_ingest_at: nowIso,
        })
        .select(MARKET_RSS_CARD_COLS)
        .single();

      if (insErr) {
        errors.push(`${card.id} ${cardType} insert: ${insErr.message}`);
        break;
      }
      row = ins as DbMarketRow;
      inserts++;
      if (recordActiveObservations) {
        activeObsBatch.push({
          pokemon_card_image_id: card.id,
          market_rss_card_id: row.id,
          card_type: String(cardType),
          ebay_item_id: listing.itemId,
          observed_at: nowIso,
          price_cents: price,
        });
      }
      continue;
    }

    const sameListing = isSameMarketListingUrl(
      { listing_url: row.listing_url, ebay_item_id: row.ebay_item_id },
      listing.itemWebUrl,
      listing.itemId,
    );

    if (sameListing) {
      const { error: upErr } = await admin.from("market_rss_cards").update({
        updated_at: nowIso,
        last_ingest_at: nowIso,
        listing_url: listing.itemWebUrl,
        ebay_item_id: listing.itemId,
        quantity: 1,
        listed_date: listing.listedDate ?? row.listed_date,
        condition: listing.condition ?? row.condition,
      }).eq("id", row.id);
      if (upErr) {
        errors.push(`${row.id} same-listing: ${upErr.message}`);
      } else {
        updates++;
        row = {
          ...row,
          listing_url: listing.itemWebUrl,
          ebay_item_id: listing.itemId,
          listed_date: listing.listedDate ?? row.listed_date,
          condition: listing.condition ?? row.condition,
        };
        if (recordActiveObservations) {
          activeObsBatch.push({
            pokemon_card_image_id: card.id,
            market_rss_card_id: row.id,
            card_type: String(cardType),
            ebay_item_id: listing.itemId,
            observed_at: nowIso,
            price_cents: price,
          });
        }
      }
      continue;
    }

    const prevAvg = row.average_price_cents;
    const prices = appendUniquePriceRing(
      priceHistoryFromJson(row.price_cents_history),
      price,
    );
    const shippingH = appendShippingRing(
      shippingHistoryFromJson(row.shipping_history),
      ship,
    );
    const avg = averagePriceCents(prices);
    const shipAvg = shippingAverageFromHistory(shippingH);

    const { error: upErr } = await admin.from("market_rss_cards").update({
      updated_at: nowIso,
      last_ingest_at: nowIso,
      listing_url: listing.itemWebUrl,
      ebay_item_id: listing.itemId,
      card_name: cardName || row.card_name,
      quantity: 1,
      listed_date: listing.listedDate ?? row.listed_date,
      // New linked listing → its condition replaces the prior one (the price
      // columns above already re-key onto this listing). Keep the old value
      // only when eBay omits condition on the incoming listing.
      condition: listing.condition ?? row.condition,
      price_cents_history: prices,
      shipping_history: shippingHistoryToJson(shippingH),
      shipping_average_free: shipAvg.free,
      shipping_average_cents: shipAvg.free ? null : shipAvg.cents,
      previous_average_price_cents: prevAvg ?? null,
      average_price_cents: avg,
    }).eq("id", row.id);

    if (upErr) {
      errors.push(`${row.id} update: ${upErr.message}`);
    } else {
      updates++;
      row = {
        ...row,
        listing_url: listing.itemWebUrl,
        ebay_item_id: listing.itemId,
        price_cents_history: prices,
        shipping_history: shippingHistoryToJson(shippingH),
        average_price_cents: avg,
        previous_average_price_cents: prevAvg ?? null,
        shipping_average_free: shipAvg.free,
        shipping_average_cents: shipAvg.free ? null : shipAvg.cents,
        listed_date: listing.listedDate ?? row.listed_date,
        card_name: cardName || row.card_name,
        condition: listing.condition ?? row.condition,
      };
      if (recordActiveObservations) {
        activeObsBatch.push({
          pokemon_card_image_id: card.id,
          market_rss_card_id: row.id,
          card_type: String(cardType),
          ebay_item_id: listing.itemId,
          observed_at: nowIso,
          price_cents: price,
        });
      }
    }
  }

  if (recordActiveObservations && activeObsBatch.length > 0) {
    const { error: obsInsErr } = await admin
      .from("market_rss_active_observations")
      .insert(activeObsBatch);
    if (obsInsErr) {
      errors.push(`active observations insert: ${obsInsErr.message}`);
    }
  }

  return { listingsProcessed, inserts, updates, errors };
}

/**
 * Run Browse BIN comp ingest for a single catalog card (all finishes with valid queries).
 */
export async function ingestOneCardMarketComps(
  admin: ServiceAdmin,
  token: string,
  card: PokemonCardCompSource,
  options: IngestOneCardOptions,
): Promise<IngestOneCardResult> {
  const {
    browseLimit,
    maxListingsPerSearch,
    delayMs,
    recordActiveObservations,
    refreshTier,
    concurrentFinishes = false,
  } = options;

  let searches = 0;
  let listingsProcessed = 0;
  let inserts = 0;
  let updates = 0;
  const errors: string[] = [];

  const activeFinishes = cardHasTcgPricingScope(card)
    ? tcgplayerActiveFinishes(card)
    : marketCompFinishesFallback();
  const excludedBin = cardHasTcgPricingScope(card)
    ? marketCompFinishesExcludedByTcg(activeFinishes)
    : [];
  if (excludedBin.length > 0) {
    const { error: delM } = await admin
      .from("market_rss_cards")
      .delete()
      .eq("pokemon_card_image_id", card.id)
      .in("card_type", excludedBin);
    if (delM) errors.push(`cleanup market_rss_cards: ${delM.message}`);
    const { error: delO } = await admin
      .from("market_rss_active_observations")
      .delete()
      .eq("pokemon_card_image_id", card.id)
      .in("card_type", excludedBin);
    if (delO) {
      errors.push(`cleanup market_rss_active_observations: ${delO.message}`);
    }
  }

  const sealed = isSealedProduct(card);
  const searchTargets: { cardType: MarketCardType; query: string }[] = [];
  for (const cardType of activeFinishes) {
    // Sealed products have no finish variants — only a single "Normal" comp.
    if (sealed && cardType !== "Normal") continue;
    const q = sealed
      ? ebaySealedSearchQuery(card)
      : ebayCompSearchQuery(card, cardType as MarketCardType);
    if (q) searchTargets.push({ cardType: cardType as MarketCardType, query: q });
  }

  if (searchTargets.length === 0) {
    const nowIso = new Date().toISOString();
    const { error: upRefErr } = await admin
      .from("pokemon_card_market_refresh")
      .upsert(
        {
          pokemon_card_image_id: card.id,
          last_active_ingest_at: nowIso,
          next_active_refresh_at: nextActiveRefreshAtIso(refreshTier),
          updated_at: nowIso,
          ...lowValueExclusionFields(card.tcgplayer_price_cents ?? null),
        },
        { onConflict: "pokemon_card_image_id" },
      );
    if (upRefErr) {
      errors.push(`pokemon_card_market_refresh: ${upRefErr.message}`);
    }
    return { searches, listingsProcessed, inserts, updates, errors };
  }

  const runFinish = async (
    cardType: MarketCardType,
    query: string,
  ): Promise<IngestBrowseListingsForFinishResult> => {
    let browse: Awaited<ReturnType<typeof searchBrowseBinListings>>;
    try {
      browse = await searchBrowseBinListings(token, query, browseLimit);
    } catch (e) {
      return {
        listingsProcessed: 0,
        inserts: 0,
        updates: 0,
        errors: [`${card.id} ${cardType}: ${(e as Error).message}`],
      };
    }

    if (browse.error) {
      return {
        listingsProcessed: 0,
        inserts: 0,
        updates: 0,
        errors: [`${card.id} ${cardType}: browse ${browse.status}: ${browse.error}`],
      };
    }

    const items = browse.items.slice(0, maxListingsPerSearch);
    return await ingestBrowseListingsForFinish(
      admin,
      card,
      cardType,
      items,
      { recordActiveObservations },
    );
  };

  let finishResults: IngestBrowseListingsForFinishResult[];
  if (concurrentFinishes) {
    searches = searchTargets.length;
    finishResults = await Promise.all(
      searchTargets.map((t) => runFinish(t.cardType, t.query)),
    );
  } else {
    finishResults = [];
    for (const t of searchTargets) {
      if (delayMs > 0 && searches > 0) await sleep(delayMs);
      searches++;
      finishResults.push(await runFinish(t.cardType, t.query));
    }
  }

  for (const finishResult of finishResults) {
    listingsProcessed += finishResult.listingsProcessed;
    inserts += finishResult.inserts;
    updates += finishResult.updates;
    errors.push(...finishResult.errors);
  }

  const { error: upRefErr } = await admin
    .from("pokemon_card_market_refresh")
    .upsert(
      {
        pokemon_card_image_id: card.id,
        last_active_ingest_at: new Date().toISOString(),
        next_active_refresh_at: nextActiveRefreshAtIso(refreshTier),
        updated_at: new Date().toISOString(),
        ...lowValueExclusionFields(card.tcgplayer_price_cents ?? null),
      },
      { onConflict: "pokemon_card_image_id" },
    );
  if (upRefErr) {
    errors.push(`pokemon_card_market_refresh: ${upRefErr.message}`);
  }

  return { searches, listingsProcessed, inserts, updates, errors };
}
