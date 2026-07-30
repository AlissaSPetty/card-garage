import {
  mapTcgcsvProductToRow,
  pickTcgcsvPriceRowForProduct,
  tcgcsvGroupPricePlausibility,
  tcgcsvPriceRowMapFromResults,
  tcgplayerPriceCentsFrom,
  seriesFromGroupName,
  tcgcsvSeriesPrefixFromGroupName,
  tcgplayerImageLarger,
  validateTcgcsvGroupPayload,
} from "../../supabase/functions/_shared/listing/tcgcsv_product";

describe("mapTcgcsvProductToRow", () => {
  const group = {
    groupId: 24380,
    name: "ME01: Mega Evolution",
    publishedOn: "2025-09-26T00:00:00",
  };

  it("maps a card-style product with extended data", () => {
    const row = mapTcgcsvProductToRow(
      {
        productId: 654340,
        name: "Bulbasaur - 001/132",
        imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/654340_200w.jpg",
        extendedData: [
          { name: "Number", value: "001/132" },
          { name: "Rarity", value: "Common" },
          { name: "Card Type", value: "Grass" },
          { name: "HP", value: "80" },
        ],
        presaleInfo: { isPresale: false, releasedOn: null, note: null },
      },
      group,
    );
    expect(row).not.toBeNull();
    expect(row!.tcgplayer_product_id).toBe(654340);
    expect(row!.name).toBe("Bulbasaur - 001/132");
    expect(row!.card_set).toBe("ME01: Mega Evolution");
    expect(row!.series).toBe("ME");
    expect(row!.card_number).toBe("001/132");
    expect(row!.rarity).toBe("Common");
    expect(row!.set_release_date).toBe("2025-09-26");
    expect(row!.image_url).toContain("400w");
    expect(row!.tcgplayer_prices_by_finish).toBeNull();
  });

  it("returns null without productId", () => {
    expect(mapTcgcsvProductToRow({ name: "X" }, group)).toBeNull();
  });

  it("uses tcgcsv /prices row when /products omits marketPrice", () => {
    const row = mapTcgcsvProductToRow(
      {
        productId: 675821,
        name: "Bayleef",
        imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/675821_200w.jpg",
      },
      group,
      {
        productId: 675821,
        marketPrice: 0.24,
        lowPrice: 0.01,
        subTypeName: "Normal",
      },
    );
    expect(row).not.toBeNull();
    expect(row!.tcgplayer_price_cents).toBe(24);
    expect(row!.tcgplayer_prices_by_finish).toBeNull();
  });
});

describe("tcgplayerPriceCentsFrom", () => {
  it("falls back to directLowPrice", () => {
    expect(
      tcgplayerPriceCentsFrom(
        { productId: 1 },
        { directLowPrice: 0.1, marketPrice: null as unknown as null },
    ),
    ).toBe(10);
  });
});

describe("pickTcgcsvPriceRowForProduct", () => {
  it("prefers Normal over other subtypes", () => {
    const rows = [
      { productId: 1, marketPrice: 0.3, subTypeName: "Reverse Holofoil" },
      { productId: 1, marketPrice: 0.27, subTypeName: "Normal" },
    ] as Record<string, unknown>[];
    expect(
      (pickTcgcsvPriceRowForProduct(rows) as { marketPrice: number })
        .marketPrice,
    ).toBe(0.27);
  });
});

describe("tcgcsvPriceRowMapFromResults", () => {
  it("indexes one chosen row per productId", () => {
    const m = tcgcsvPriceRowMapFromResults([
      { productId: 1, marketPrice: 9, subTypeName: "Normal" },
      { productId: 1, marketPrice: 99, subTypeName: "Holofoil" },
    ]);
    expect(m.get(1)?.marketPrice).toBe(9);
  });
});

describe("seriesFromGroupName", () => {
  it("uses the segment before the colon", () => {
    expect(seriesFromGroupName("SV: Scarlet & Violet")).toBe("SV");
  });
});

describe("tcgcsvSeriesPrefixFromGroupName", () => {
  it("strips trailing digits from the code segment", () => {
    expect(tcgcsvSeriesPrefixFromGroupName("ME03: Perfect Order")).toBe("ME");
    expect(tcgcsvSeriesPrefixFromGroupName("ME: Mega Evolution Promo")).toBe("ME");
  });
  it("keeps letter-only codes", () => {
    expect(tcgcsvSeriesPrefixFromGroupName("SV: Scarlet & Violet")).toBe("SV");
  });
});

// ---------------------------------------------------------------------------
// Strict contract validation (DATA_STRUCTURE_PLAN item 6) — recorded-shape
// payload plus mutated variants asserting refusal, mirroring
// pokemonPriceTracker.test.ts's posture: unknown shapes are refused, never
// partially ingested.
// ---------------------------------------------------------------------------

/** Recorded shape from tcgcsv GET /tcgplayer/3/{groupId}/products. */
const REAL_PRODUCTS = [
  {
    productId: 654340,
    name: "Bulbasaur - 001/132",
    cleanName: "Bulbasaur 001132",
    imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/654340_200w.jpg",
    categoryId: 3,
    groupId: 24380,
    url: "https://www.tcgplayer.com/product/654340",
    modifiedOn: "2025-09-26T00:00:00",
    imageCount: 1,
    presaleInfo: { isPresale: false, releasedOn: null, note: null },
    extendedData: [
      { name: "Number", value: "001/132" },
      { name: "Rarity", value: "Common" },
      { name: "Card Type", value: "Grass" },
      { name: "HP", value: "80" },
    ],
  },
  {
    productId: 654341,
    name: "Ivysaur - 002/132",
    imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/654341_200w.jpg",
    presaleInfo: { isPresale: false, releasedOn: null, note: null },
    extendedData: [
      { name: "Number", value: "002/132" },
      { name: "Rarity", value: "Uncommon" },
    ],
  },
];

/** Recorded shape from tcgcsv GET /tcgplayer/3/{groupId}/prices. */
const REAL_PRICES = [
  {
    productId: 654340,
    lowPrice: 0.01,
    midPrice: 0.25,
    highPrice: 5.0,
    marketPrice: 0.09,
    directLowPrice: null,
    subTypeName: "Normal",
  },
  {
    productId: 654340,
    lowPrice: 0.15,
    midPrice: 0.5,
    highPrice: 9.99,
    marketPrice: 0.31,
    directLowPrice: 0.29,
    subTypeName: "Reverse Holofoil",
  },
  {
    productId: 654341,
    lowPrice: 0.03,
    midPrice: 0.3,
    highPrice: 4.2,
    marketPrice: 0.12,
    directLowPrice: null,
    subTypeName: "Normal",
  },
];

describe("validateTcgcsvGroupPayload", () => {
  it("accepts the recorded real payload", () => {
    expect(validateTcgcsvGroupPayload(REAL_PRODUCTS, REAL_PRICES)).toEqual({ kind: "ok" });
  });

  it("refuses a product missing productId", () => {
    const mutated = [{ ...REAL_PRODUCTS[0] } as Record<string, unknown>, REAL_PRODUCTS[1]];
    delete mutated[0].productId;
    const v = validateTcgcsvGroupPayload(mutated, REAL_PRICES);
    expect(v.kind).toBe("shape_mismatch");
    expect((v as { reason: string }).reason).toContain("missing productId");
  });

  it("refuses a string-typed price", () => {
    const mutated = [
      { ...REAL_PRICES[0], marketPrice: "0.09" },
      ...REAL_PRICES.slice(1),
    ];
    const v = validateTcgcsvGroupPayload(REAL_PRODUCTS, mutated);
    expect(v.kind).toBe("shape_mismatch");
    expect((v as { reason: string }).reason).toContain("marketPrice: non-numeric");
  });

  it("refuses a sentinel price above $1M", () => {
    const mutated = [
      { ...REAL_PRICES[0], marketPrice: 9_999_999 },
      ...REAL_PRICES.slice(1),
    ];
    const v = validateTcgcsvGroupPayload(REAL_PRODUCTS, mutated);
    expect(v.kind).toBe("shape_mismatch");
    expect((v as { reason: string }).reason).toContain("implausible");
  });

  it("refuses a negative price", () => {
    const mutated = [{ ...REAL_PRICES[0], lowPrice: -0.01 }, ...REAL_PRICES.slice(1)];
    const v = validateTcgcsvGroupPayload(REAL_PRODUCTS, mutated);
    expect(v.kind).toBe("shape_mismatch");
    expect((v as { reason: string }).reason).toContain("negative");
  });

  it("refuses a nulled product block", () => {
    const v = validateTcgcsvGroupPayload([null, ...REAL_PRODUCTS.slice(1)], REAL_PRICES);
    expect(v.kind).toBe("shape_mismatch");
    expect((v as { reason: string }).reason).toContain("not an object");
  });

  it("refuses non-array payloads", () => {
    expect(validateTcgcsvGroupPayload(null, REAL_PRICES).kind).toBe("shape_mismatch");
    expect(validateTcgcsvGroupPayload(REAL_PRODUCTS, { results: [] }).kind).toBe("shape_mismatch");
  });

  it("refuses extendedData entries without a string name", () => {
    const mutated = [
      { ...REAL_PRODUCTS[0], extendedData: [{ value: "001/132" }] },
      REAL_PRODUCTS[1],
    ];
    const v = validateTcgcsvGroupPayload(mutated, REAL_PRICES);
    expect(v.kind).toBe("shape_mismatch");
  });

  it("accepts legitimately unpriced fields (null prices)", () => {
    const unpriced = [{ productId: 1, marketPrice: null, lowPrice: null, subTypeName: "Normal" }];
    expect(validateTcgcsvGroupPayload(REAL_PRODUCTS, unpriced)).toEqual({ kind: "ok" });
  });
});

describe("tcgcsvGroupPricePlausibility", () => {
  const existing = new Map<number, number>([
    [1, 100], [2, 250], [3, 999], [4, 40], [5, 1200], [6, 75],
  ]);

  it("fails closed when a run would null all existing prices", () => {
    const incoming = new Map<number, number | null>(
      [...existing.keys()].map((pid) => [pid, null]),
    );
    const v = tcgcsvGroupPricePlausibility(existing, incoming);
    expect(v.kind).toBe("implausible");
    expect((v as { reason: string }).reason).toContain("nulled (6)");
  });

  it("fails closed on a unit-shift bug (all prices 100x)", () => {
    const incoming = new Map<number, number | null>(
      [...existing].map(([pid, cents]) => [pid, cents * 100]),
    );
    expect(tcgcsvGroupPricePlausibility(existing, incoming).kind).toBe("implausible");
  });

  it("accepts normal daily market drift", () => {
    const incoming = new Map<number, number | null>(
      [...existing].map(([pid, cents]) => [pid, Math.round(cents * 1.1)]),
    );
    expect(tcgcsvGroupPricePlausibility(existing, incoming)).toEqual({
      kind: "ok",
      checked: 6,
      implausible: 0,
    });
  });

  it("skips the gate below the minimum sample (tiny/new groups)", () => {
    const few = new Map<number, number>([[1, 100], [2, 250]]);
    const incoming = new Map<number, number | null>([[1, null], [2, null]]);
    expect(tcgcsvGroupPricePlausibility(few, incoming).kind).toBe("ok");
  });

  it("ignores products absent from the incoming payload", () => {
    // Only pid 1 is in the payload and it's stable — the other 5 untouched.
    const incoming = new Map<number, number | null>([[1, 100]]);
    expect(tcgcsvGroupPricePlausibility(existing, incoming).kind).toBe("ok");
  });

  it("passes a brand-new group with no existing prices", () => {
    const incoming = new Map<number, number | null>([[9, 500], [10, null]]);
    expect(tcgcsvGroupPricePlausibility(new Map(), incoming).kind).toBe("ok");
  });

  // The absolute floor. Ratio alone has no resolution on a small group — see
  // the "Kids WB Promos" case in the function's doc comment.
  it("accepts a small group where over 40% dropped out but fewer than 4 did", () => {
    // Kids WB Promos, 2026-07-30: 6 priced products, 3 absent from /prices
    // because they have no active listings. 50% by ratio, but only 3 rows.
    const kidsWb = new Map<number, number>([
      [162268, 199999], [162269, 45900], [162270, 180133],
      [162271, 190000], [162272, 48000], [162279, 3000000],
    ]);
    const incoming = new Map<number, number | null>([
      [162268, null], [162269, null], [162272, null], // no listings
      [162270, 200000], [162271, 171000], [162279, 3000000], // healthy drift
    ]);
    expect(tcgcsvGroupPricePlausibility(kidsWb, incoming)).toEqual({
      kind: "ok",
      checked: 6,
      implausible: 3,
    });
  });

  it("still fails closed on a small group when the floor is reached", () => {
    // Same six-card set, but four gone — a payload bug looks like this, a
    // set going quiet on TCGplayer generally does not.
    const incoming = new Map<number, number | null>([
      [1, null], [2, null], [3, null], [4, null], [5, 1200], [6, 75],
    ]);
    const v = tcgcsvGroupPricePlausibility(existing, incoming);
    expect(v.kind).toBe("implausible");
    expect((v as { reason: string }).reason).toContain("nulled (4)");
  });

  it("keeps the ratio binding on a large group past the floor", () => {
    // 20 products, 5 nulled: clears minImplausible (4) but only 25% — the
    // floor must not become the sole gate.
    const many = new Map<number, number>(
      Array.from({ length: 20 }, (_, i) => [i + 1, 100 * (i + 1)]),
    );
    const incoming = new Map<number, number | null>(
      [...many].map(([pid, cents]) => [pid, pid <= 5 ? null : cents]),
    );
    expect(tcgcsvGroupPricePlausibility(many, incoming)).toEqual({
      kind: "ok",
      checked: 20,
      implausible: 5,
    });
  });
});

describe("parseUsdToCents bounds (via tcgplayerPriceCentsFrom)", () => {
  it("refuses the $9,999,999 sentinel and falls through to the next field", () => {
    expect(
      tcgplayerPriceCentsFrom({ productId: 1 }, { marketPrice: 9_999_999, lowPrice: 0.5 }),
    ).toBe(50);
  });

  it("refuses zero and negative prices", () => {
    expect(tcgplayerPriceCentsFrom({ productId: 1 }, { marketPrice: 0 })).toBeNull();
    expect(tcgplayerPriceCentsFrom({ productId: 1 }, { marketPrice: -1 })).toBeNull();
  });
});

describe("tcgplayerImageLarger", () => {
  it("replaces 200w with 400w", () => {
    expect(
      tcgplayerImageLarger(
        "https://tcgplayer-cdn.tcgplayer.com/product/1_200w.jpg",
      ),
    ).toBe("https://tcgplayer-cdn.tcgplayer.com/product/1_400w.jpg");
  });
});
