/**
 * Ingest side of deal-listing identity:
 *   * parseBrowseItemSummaries() carries title / leafCategoryIds[0] / conditionId;
 *   * ingestBrowseListingsForFinish() writes only the listings that pass
 *     listingMismatchReason(), in REVERSE Best Match order, so the first
 *     passing listing is both the linked listing and ring-last
 *     (= market_deal_finder.bin_price_cents);
 *   * zero passing → Best Match #1 alone, with its non-null reason;
 *   * all three write branches (insert / same-listing / update) write the four
 *     identity columns;
 *   * the sold worker's Browse fallback (tryBrowseSoldFallback) goes through
 *     the same path.
 *
 * Supabase is an in-memory PostgREST-shaped fake; eBay is stubbed at the
 * ebay_market module boundary (no network).
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called");
  },
}));

// ebay_env.ts dereferences a bare `Deno` global (see priceChartingFallback.test.ts).
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

const searchStub = jest.fn();
jest.mock("../../supabase/functions/_shared/listing/ebay_market.ts", () => {
  const actual = jest.requireActual("../../supabase/functions/_shared/listing/ebay_market.ts");
  return {
    ...actual,
    ebayClientCredentialsToken: async () => "test-token",
    searchBrowseBinListings: (...args: unknown[]) => searchStub(...args),
  };
});

import {
  parseBrowseItemSummaries,
  type BrowseBinListing,
} from "../../supabase/functions/_shared/listing/ebay_market";
import { ingestBrowseListingsForFinish } from "../../supabase/functions/_shared/listing/market_comps_ingest_card";
import { tryBrowseSoldFallback } from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

type Row = Record<string, unknown>;

/** In-memory fake for the calls ingestBrowseListingsForFinish makes. */
function makeAdmin(initial: Row[] = []) {
  const rows: Row[] = initial.map((r) => ({ ...r }));
  const writes: { op: "insert" | "update"; table: string; values: Row }[] = [];
  const inserts: Record<string, Row[]> = {};
  let nextId = 1;

  const from = (table: string) => {
    if (table !== "market_rss_cards") {
      return {
        insert: async (v: Row | Row[]) => {
          (inserts[table] ??= []).push(...(Array.isArray(v) ? v : [v]));
          return { error: null };
        },
      };
    }
    return {
      select: () => {
        const filters: [string, unknown][] = [];
        const chain = {
          eq: (c: string, v: unknown) => {
            filters.push([c, v]);
            return chain;
          },
          maybeSingle: async () => ({
            data: rows.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null,
            error: null,
          }),
        };
        return chain;
      },
      insert: (values: Row) => ({
        select: () => ({
          single: async () => {
            const row = { id: `row-${nextId++}`, ...values };
            rows.push(row);
            writes.push({ op: "insert", table, values });
            return { data: { ...row }, error: null };
          },
        }),
      }),
      update: (values: Row) => ({
        eq: async (_c: string, id: unknown) => {
          const row = rows.find((r) => r.id === id);
          if (row) Object.assign(row, values);
          writes.push({ op: "update", table, values });
          return { error: null };
        },
      }),
    };
  };
  // deno-lint-ignore no-explicit-any -- fake client, only the calls under test
  const admin = { from, rpc: async () => ({ data: true, error: null }) } as any;
  return { admin, rows, writes, inserts };
}

const CARD: PokemonCardCompSource = {
  id: "card-1",
  name: "Umbreon V",
  card_set: "SWSH07: Evolving Skies",
  card_number: "094/203",
  tcgplayer_price_cents: 1000,
  tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
};

const listing = (
  n: number,
  title: string | undefined,
  priceCents: number,
): BrowseBinListing => ({
  itemId: `v1|${n}|0`,
  itemWebUrl: `https://www.ebay.com/itm/${n}`,
  priceCents,
  shipping: "free",
  listedDate: "2026-12-01",
  condition: "Ungraded",
  title,
  leafCategoryId: "183454",
  conditionId: "4000",
});

const GOOD = "Umbreon V 094/203 Evolving Skies NM";
const PLAYED = "Umbreon V 094/203 Evolving Skies DMG";
const WRONG = "Umbreon VMAX 215/203 Evolving Skies";

const IDENTITY_KEYS = ["listing_title", "leaf_category_id", "condition_id", "listing_mismatch_reason"];

describe("parseBrowseItemSummaries identity fields", () => {
  it("reads title, leafCategoryIds[0], conditionId", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{
        itemId: "v1|1|0",
        itemWebUrl: "https://www.ebay.com/itm/1",
        price: { value: "12.34" },
        title: "  Umbreon V 094/203  ",
        leafCategoryIds: ["183454", "999"],
        conditionId: "4000",
        condition: "Ungraded",
      }],
    });
    expect(item.title).toBe("Umbreon V 094/203");
    expect(item.leafCategoryId).toBe("183454");
    expect(item.conditionId).toBe("4000");
  });

  it("tolerates absence (null, not a throw)", () => {
    const [item] = parseBrowseItemSummaries({
      itemSummaries: [{
        itemId: "v1|1|0",
        itemWebUrl: "https://www.ebay.com/itm/1",
        price: { value: "1.00" },
        leafCategoryIds: [],
      }],
    });
    expect(item.title).toBeNull();
    expect(item.leafCategoryId).toBeNull();
    expect(item.conditionId).toBeNull();
  });
});

describe("ingestBrowseListingsForFinish — identity filter + reverse order", () => {
  it("links the FIRST passing listing, which is also ring-last (bin_cents)", async () => {
    const { admin, rows, writes } = makeAdmin();
    const res = await ingestBrowseListingsForFinish(
      admin,
      CARD,
      "Normal",
      [
        listing(1, PLAYED, 300), // Best Match #1 — fails (played)
        listing(2, GOOD, 900), // first passing → must end linked + ring-last
        listing(3, WRONG, 400), // fails (number_mismatch)
        listing(4, GOOD, 950), // passing
      ],
      { recordActiveObservations: false },
    );
    expect(res.errors).toEqual([]);
    expect(res.listingsProcessed).toBe(2);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.ebay_item_id).toBe("v1|2|0");
    expect(row.listing_url).toBe("https://www.ebay.com/itm/2");
    const ring = row.price_cents_history as number[];
    expect(ring[ring.length - 1]).toBe(900);
    expect(ring).not.toContain(300);
    expect(ring).not.toContain(400);
    expect(row.listing_title).toBe(GOOD);
    expect(row.listing_mismatch_reason).toBeNull();
    // Processing order: #4 inserted first, #2 last.
    expect(writes.map((w) => w.values.ebay_item_id)).toEqual(["v1|4|0", "v1|2|0"]);
  });

  it("zero passing → only Best Match #1, with its non-null reason and fresh timestamps", async () => {
    const { admin, rows, writes } = makeAdmin();
    const before = Date.now();
    await ingestBrowseListingsForFinish(
      admin,
      CARD,
      "Normal",
      [listing(1, PLAYED, 300), listing(2, WRONG, 400)],
      { recordActiveObservations: false },
    );
    expect(writes).toHaveLength(1);
    const row = rows[0];
    expect(row.ebay_item_id).toBe("v1|1|0");
    expect(row.listing_title).toBe(PLAYED);
    expect(row.listing_mismatch_reason).toBe("played");
    expect(row.price_cents_history).toEqual([300]);
    expect(Date.parse(row.last_ingest_at as string)).toBeGreaterThanOrEqual(before - 1000);
  });

  it("a listing with no title is not judged (passes) and stores null title", async () => {
    const { admin, rows } = makeAdmin();
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [listing(1, undefined, 500)], {
      recordActiveObservations: false,
    });
    expect(rows[0].listing_title).toBeNull();
    expect(rows[0].listing_mismatch_reason).toBeNull();
  });

  it("insert branch writes all four identity columns", async () => {
    const { admin, writes } = makeAdmin();
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [listing(1, GOOD, 500)], {
      recordActiveObservations: false,
    });
    expect(writes[0].op).toBe("insert");
    expect(writes[0].values).toMatchObject({
      listing_title: GOOD,
      leaf_category_id: "183454",
      condition_id: "4000",
      listing_mismatch_reason: null,
    });
    // rss_title stays our canonical string, never the eBay title.
    expect(writes[0].values.rss_title).toBe("Pokemon TCG Umbreon V SWSH07: Evolving Skies 094/203");
  });

  it("same-listing branch writes all four identity columns", async () => {
    const { admin, writes } = makeAdmin([{
      id: "existing",
      pokemon_card_image_id: CARD.id,
      card_type: "Normal",
      listing_url: "https://www.ebay.com/itm/1",
      ebay_item_id: "v1|1|0",
      price_cents_history: [500],
      shipping_history: ["free"],
      average_price_cents: 500,
      previous_average_price_cents: null,
      shipping_average_free: true,
      shipping_average_cents: null,
      listed_date: null,
      card_name: "Umbreon V",
    }]);
    // Zero passing + Best Match #1 is the already-linked listing.
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [listing(1, PLAYED, 500)], {
      recordActiveObservations: false,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    // Same-listing branch re-appends the current price (sold-listing-identity);
    // an unchanged price leaves the ring as it was.
    expect(writes[0].values.price_cents_history).toEqual([500]);
    for (const k of IDENTITY_KEYS) expect(writes[0].values).toHaveProperty(k);
    expect(writes[0].values).toMatchObject({
      listing_title: PLAYED,
      leaf_category_id: "183454",
      condition_id: "4000",
      listing_mismatch_reason: "played",
    });
  });

  it("update branch writes all four identity columns (and clears a stale reason)", async () => {
    const { admin, writes, rows } = makeAdmin([{
      id: "existing",
      pokemon_card_image_id: CARD.id,
      card_type: "Normal",
      listing_url: "https://www.ebay.com/itm/77",
      ebay_item_id: "v1|77|0",
      price_cents_history: [500],
      shipping_history: ["free"],
      average_price_cents: 500,
      previous_average_price_cents: null,
      shipping_average_free: true,
      shipping_average_cents: null,
      listed_date: null,
      card_name: "Umbreon V",
      listing_mismatch_reason: "played",
    }]);
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [listing(1, GOOD, 800)], {
      recordActiveObservations: false,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    expect(writes[0].values).toHaveProperty("price_cents_history"); // update branch
    expect(writes[0].values).toMatchObject({
      listing_title: GOOD,
      leaf_category_id: "183454",
      condition_id: "4000",
      listing_mismatch_reason: null,
    });
    expect(rows[0].listing_mismatch_reason).toBeNull();
    expect(rows[0].price_cents_history).toEqual([500, 800]);
  });

  const existingRow = (itemNo: number, priceCents: number): Row => ({
    id: "existing",
    pokemon_card_image_id: CARD.id,
    card_type: "Normal",
    listing_url: `https://www.ebay.com/itm/${itemNo}`,
    ebay_item_id: `v1|${itemNo}|0`,
    price_cents_history: [priceCents],
    shipping_history: ["free"],
    average_price_cents: priceCents,
    previous_average_price_cents: null,
    shipping_average_free: true,
    shipping_average_cents: null,
    listed_date: null,
    card_name: "Umbreon V",
    listing_title: GOOD,
    listing_mismatch_reason: null,
  });

  it("existing row linked to a LOWER-ranked passing result relinks to the best passing one (ring-last = it)", async () => {
    const { admin, rows, writes } = makeAdmin([existingRow(4, 950)]);
    await ingestBrowseListingsForFinish(
      admin,
      CARD,
      "Normal",
      [listing(1, PLAYED, 300), listing(2, GOOD, 900), listing(3, WRONG, 400), listing(4, GOOD, 950)],
      { recordActiveObservations: false },
    );
    // #4 first (same-listing branch: already linked; re-appends its current
    // price), then #2 through the update branch: relinks and appends its price last.
    expect(writes.map((w) => [w.op, w.values.ebay_item_id, "price_cents_history" in w.values])).toEqual([
      ["update", "v1|4|0", true],
      ["update", "v1|2|0", true],
    ]);
    expect(rows[0].ebay_item_id).toBe("v1|2|0");
    expect(rows[0].listing_url).toBe("https://www.ebay.com/itm/2");
    const ring = rows[0].price_cents_history as number[];
    expect(ring[ring.length - 1]).toBe(900);
    expect(rows[0].listing_mismatch_reason).toBeNull();
  });

  it("re-priced linked listing: same-listing branch appends the NEW price ring-last + recomputes averages", async () => {
    const { admin, rows, writes } = makeAdmin([{
      ...existingRow(4, 950),
      price_cents_history: [700, 950],
      shipping_history: ["free", "free"],
      average_price_cents: 825,
      previous_average_price_cents: 700,
    }]);
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [{ ...listing(4, GOOD, 880), shipping: 150 }], {
      recordActiveObservations: false,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    expect(rows[0].ebay_item_id).toBe("v1|4|0");
    expect(rows[0].price_cents_history).toEqual([700, 950, 880]);
    expect(rows[0].average_price_cents).toBe(843);
    expect(rows[0].previous_average_price_cents).toBe(825);
    expect(rows[0].shipping_history).toEqual(["free", "free", 150]);
    expect(rows[0].shipping_average_free).toBe(false);
    expect(rows[0].shipping_average_cents).toBe(150);
  });

  it("re-priced back to an earlier price: dedup keeps the newest occurrence LAST", async () => {
    const { admin, rows } = makeAdmin([{
      ...existingRow(4, 950),
      price_cents_history: [700, 950],
    }]);
    await ingestBrowseListingsForFinish(admin, CARD, "Normal", [listing(4, GOOD, 700)], {
      recordActiveObservations: false,
    });
    expect(rows[0].price_cents_history).toEqual([950, 700]);
  });

  it("existing row linked to a good listing absent from results, none passing → Best Match #1 with its reason", async () => {
    const { admin, rows, writes } = makeAdmin([{ ...existingRow(99, 800), updated_at: "2026-01-01T00:00:00.000Z" }]);
    await ingestBrowseListingsForFinish(
      admin,
      CARD,
      "Normal",
      [listing(1, PLAYED, 300), listing(2, WRONG, 400)],
      { recordActiveObservations: false },
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    expect(rows[0].ebay_item_id).toBe("v1|1|0");
    expect(rows[0].listing_title).toBe(PLAYED);
    expect(rows[0].listing_mismatch_reason).toBe("played");
    const ring = rows[0].price_cents_history as number[];
    expect(ring[ring.length - 1]).toBe(300);
    expect(rows[0].updated_at).not.toBe("2026-01-01T00:00:00.000Z");
  });

  it("active observations still cover every Browse result (qty-poll seed pool unchanged)", async () => {
    const { admin, inserts } = makeAdmin();
    await ingestBrowseListingsForFinish(
      admin,
      CARD,
      "Normal",
      [listing(1, PLAYED, 300), listing(2, GOOD, 900), listing(3, WRONG, 400)],
      { recordActiveObservations: true },
    );
    const obs = inserts["market_rss_active_observations"] ?? [];
    expect(obs.map((o) => o.ebay_item_id).sort()).toEqual(["v1|1|0", "v1|2|0", "v1|3|0"]);
    expect(new Set(obs.map((o) => o.market_rss_card_id))).toEqual(new Set(["row-1"]));
  });
});

describe("sold worker Browse fallback writes the identity columns too", () => {
  const env = globalThis as { Deno?: unknown };
  beforeEach(() => {
    env.Deno = { env: { get: (k: string) => (k === "EBAY_CERT_ID" ? "cert" : undefined) } };
    searchStub.mockReset();
  });
  afterEach(() => {
    delete env.Deno;
  });

  it("tryBrowseSoldFallback → ingestBrowseListingsForFinish with parsed titles", async () => {
    const summaries = [
      { n: 1, title: PLAYED, price: "3.00" },
      { n: 2, title: GOOD, price: "9.00" },
      { n: 3, title: GOOD, price: "9.50" },
    ].map(({ n, title, price }) => ({
      itemId: `v1|${n}|0`,
      itemWebUrl: `https://www.ebay.com/itm/${n}`,
      price: { value: price },
      title,
      leafCategoryIds: ["183454"],
      conditionId: "4000",
    }));
    searchStub.mockResolvedValue({ items: parseBrowseItemSummaries({ itemSummaries: summaries }) });

    const { admin, rows, writes } = makeAdmin();
    await tryBrowseSoldFallback(admin, "app-id", CARD, "Normal", false);

    expect(searchStub).toHaveBeenCalledTimes(1);
    const rssWrites = writes.filter((w) => w.table === "market_rss_cards");
    expect(rssWrites.length).toBe(2); // the played Best Match #1 is filtered out
    for (const w of rssWrites) {
      expect(w.values).toMatchObject({
        listing_title: GOOD,
        leaf_category_id: "183454",
        condition_id: "4000",
        listing_mismatch_reason: null,
      });
    }
    expect(rows[0].ebay_item_id).toBe("v1|2|0");
    const ring = rows[0].price_cents_history as number[];
    expect(ring[ring.length - 1]).toBe(900);
  });
});
