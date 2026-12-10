/**
 * listingMismatchReason() — the deal-listing identity rule
 * (supabase/functions/_shared/listing/deal_listing_identity.ts).
 *
 * The labelled fixture is the 150 real prod deal listings (with eBay titles)
 * from the deal-listing-identity diagnosis. The hard gate is ZERO genuine rows
 * flagged; recall on the bad rows is pinned at its measured value so a change
 * that silently loses catches fails here too.
 */
import { readFileSync } from "fs";
import { join } from "path";
import {
  catalogIsVariant,
  listingMismatchReason,
  numberMismatch,
  titleCardNumberTokens,
  VARIANT_QUALIFIERS,
  VARIANT_SETS,
  variantQualifierPgRegex,
  variantSetNames,
  type ListingIdentityInput,
} from "../../supabase/functions/_shared/listing/deal_listing_identity";

type LabelRow = {
  source: string;
  idx: number;
  card_type: string;
  name: string;
  card_set: string;
  card_number: string;
  rarity: string;
  headline_disc: number;
  title: string;
  label: string;
  is_sealed: boolean;
};

const ROWS: LabelRow[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/dealListingIdentityLabels.json"), "utf8"),
).rows;

const reasonFor = (r: LabelRow) =>
  listingMismatchReason({
    title: r.title,
    cardName: r.name,
    cardSet: r.card_set,
    cardNumber: r.card_number,
    rarity: r.rarity,
    isSealed: r.is_sealed,
  });

describe("labelled prod fixture", () => {
  it("has the 150 titled rows (65 genuine / 85 bad)", () => {
    expect(ROWS).toHaveLength(150);
    expect(ROWS.filter((r) => r.label === "genuine")).toHaveLength(65);
  });

  const genuine = ROWS.filter((r) => r.label === "genuine");
  it.each(genuine.map((r) => [`${r.source}#${r.idx} ${r.title}`, r] as const))(
    "genuine is NOT flagged: %s",
    (_label, r) => {
      expect(reasonFor(r)).toBeNull();
    },
  );

  it("catches 80 of the 85 bad rows (prototype caught 82; the 2 lost are the agreed FP fixes)", () => {
    const bad = ROWS.filter((r) => r.label !== "genuine");
    const missed = bad.filter((r) => reasonFor(r) === null).map((r) => r.title).sort();
    expect(missed).toEqual(
      [
        // Prototype misses too (no title signal at all):
        "Dual Ball 72/95 Unleashed Regular",
        "Unova Heavy Hitters Premium Collection - Black Bolt / White Flare Pokemon TCG",
        "VS Seeker - 2015 (Patrick Martinez) Uncommon World Championship Decks 109/119 NM",
        // Lost to "no bare-number fallback" ("118" is unstructured):
        "Darkrai EX (Full Art) BREAKpoint Ultra Rare 118 *B4",
        // sealed-unit-identity: acrylic is no longer `fake` on a TIGHT-sealed
        // product (a box in an acrylic case is the box). This row is a
        // different PRODUCT (30th Celebration vs Celebrations) — product-type
        // mismatch within sealed is out of scope (plan D6). It swapped places
        // with the 10-tin display under "Celebrations Tin [Set of 2]", which
        // unit_mismatch now catches — so the count stays 80.
        "Pokemon Center 30th Celebration Sealed Elite Trainer Box ETB & Acrylic Case",
      ].sort(),
    );
  });

  it("every labelled played_damaged row is caught (as played or a stronger reason)", () => {
    const played = ROWS.filter((r) => r.label === "played_damaged");
    expect(played.length).toBeGreaterThan(0);
    for (const r of played) expect(reasonFor(r)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Synthetic cases
// ---------------------------------------------------------------------------

const single = (
  title: string,
  cardName: string,
  cardSet: string,
  cardNumber: string,
): ListingIdentityInput => ({ title, cardName, cardSet, cardNumber, rarity: "Rare", isSealed: false });

const sealed = (title: string, cardName: string, cardSet: string): ListingIdentityInput => ({
  title,
  cardName,
  cardSet,
  cardNumber: "",
  rarity: "",
  isSealed: true,
});

describe("synthetic GENUINE cases (must pass)", () => {
  const cases: [string, ListingIdentityInput][] = [
    [
      "sealed 'Booster Bundle' (bundle is the product)",
      sealed(
        "Pokemon Scarlet & Violet Booster Bundle 6 Packs Sealed",
        "Scarlet & Violet Booster Bundle",
        "SV01: Scarlet & Violet Base Set",
      ),
    ],
    [
      "sealed ETB 'w/ Coin' (catalog name does not say coin)",
      sealed(
        "Paldean Fates Elite Trainer Box w/ Coin NEW Sealed",
        "Paldean Fates Elite Trainer Box",
        "SV: Paldean Fates",
      ),
    ],
    [
      "sealed ETB 'w/ Coin' (catalog name does say coin)",
      sealed(
        "Pokemon Center Elite Trainer Box w/ Coin Sealed",
        "Pokemon Center Elite Trainer Box w/ Coin",
        "SWSH12: Silver Tempest",
      ),
    ],
    [
      "sealed '36x Packs'",
      sealed(
        "Obsidian Flames Booster Box 36x Packs Sealed",
        "Obsidian Flames Booster Box",
        "SV03: Obsidian Flames",
      ),
    ],
    [
      "sealed 'never opened'",
      sealed(
        "Evolving Skies ETB Factory Sealed Never Opened",
        "Evolving Skies Elite Trainer Box",
        "SWSH07: Evolving Skies",
      ),
    ],
    [
      "Metal Energy (metal is the card's name)",
      single("Metal Energy 130/146 Reverse Holo XY Base", "Metal Energy", "XY Base Set", "130/146"),
    ],
    [
      "Pokemon 151 positive control (151 is the set, number matches)",
      single(
        "Pokemon 151 Charizard ex 199/165 SIR Holo NM",
        "Charizard ex - 199/165",
        "SV: Scarlet & Violet 151",
        "199/165",
      ),
    ],
    [
      "Pokemon 151 with an SV151 code (extra token, fraction matches)",
      single(
        "Charizard ex 199/165 SV151 Special Illustration Rare",
        "Charizard ex - 199/165",
        "SV: Scarlet & Violet 151",
        "199/165",
      ),
    ],
    [
      "Base Set 2 positive control ('2' is the set, number matches)",
      single("Pikachu Base Set 2 87/130 Holo", "Pikachu", "Base Set 2", "87/130"),
    ],
    [
      "'not played'",
      single("Umbreon V 094/203 Evolving Skies not played NM", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "'never played'",
      single("Umbreon V 094/203 never played pack fresh", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "'no creases' / 'no damage'",
      single("Umbreon V 094/203 NM no crease no damage", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "singles 'Opened pack fresh' (decided: opened is pack-fresh phrasing, not a condition)",
      single("Gardevoir ex 245/198 Opened pack fresh NM", "Gardevoir ex - 245/198", "SV01: Scarlet & Violet Base Set", "245/198"),
    ],
    [
      "'Lightly Played'",
      single("Regirock 38/146 Legends Awakened Lightly Played", "Regirock", "Legends Awakened", "38/146"),
    ],
    [
      "'LP'",
      single("Regirock Rare Legends Awakened 38/146 LP", "Regirock", "Legends Awakened", "38/146"),
    ],
    [
      "hit points '90 HP'",
      single("Charmeleon 18/113 Legendary Treasures 90 HP EN", "Charmeleon", "Legendary Treasures", "18/113"),
    ],
    [
      "hit points '130HP' and 'HP 120'",
      single("Lucario 27/114 Steam Siege 130HP Stage 1 HP 120", "Lucario", "XY - Steam Siege", "27/114"),
    ],
    [
      "LV.X is not a lot quantity",
      single("Magnezone LV.X 142/146 Legends Awakened Holo", "Magnezone LV.X", "Legends Awakened", "142/146"),
    ],
    [
      "'Full Art Card' is not merchandise",
      single("Charizard V Full Art Card 154/172 Brilliant Stars", "Charizard V (Full Art)", "SWSH09: Brilliant Stars", "154/172"),
    ],
    [
      "promo code matches with leading zeros",
      single("Rillaboom V SWSH014 Promo Holo", "Rillaboom V - SWSH014", "SWSH: Sword & Shield Promo Cards", "SWSH014"),
    ],
    [
      "set code 'SWSH06:' is not a card number",
      single("Metagross V Swsh06: Chilling Reign Ultra Rare", "Metagross V", "SWSH06: Chilling Reign", "112/198"),
    ],
    [
      "dropped letter suffix still matches (51/145 vs 051a)",
      single("Garbodor 51/145 Cosmos Holo Promo", "Garbodor - 51a/145 (Cosmos Holo)", "Alternate Art Promos", "051a/145"),
    ],
    [
      "'Prerelease' catalog, 'Pre-Release Stamp' title (stamp is implied by the variant)",
      single("Pikachu SM157 Pre-Release Stamp Promo", "Pikachu - SM157 (Prerelease)", "SM Promos", "SM157"),
    ],
    [
      "League Promo title in League & Championship Cards (set name's 'championship' is not demanded)",
      single("Delibird 39/123 League Promo Stamped Holo", "Delibird - 39/123 (League Promo)", "League & Championship Cards", "039/123"),
    ],
    [
      "League Promo title, no stamp word",
      single("Blend Energy WLFM 118/124 League Promo NM", "Blend Energy WLFM - 118/124 (League Promo)", "League & Championship Cards", "118/124"),
    ],
    [
      "WCD title that only says 'WCD'",
      single("Musharna 59/99 WCD 2013 NM", "Musharna - 2013 (Ian Whiton)", "World Championship Decks", "59/99"),
    ],
    [
      "Pokédex number '#25' is not a collector number",
      single("Pikachu #25 Base Set Holo NM", "Pikachu", "Base Set", "58/102"),
    ],
    [
      "marketing '#1 Best Seller'",
      single("Umbreon V Evolving Skies NM #1 Best Seller", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "hit points above the old 340 cap ('380 HP')",
      single("Mega Gyarados ex 380 HP Mega Evolution NM", "Mega Gyarados ex", "ME: Mega Evolution", "045/132"),
    ],
    [
      "'Lightly  Played' with two spaces",
      single("Umbreon V 094/203 Lightly  Played", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "'HP' as the EX Holon Phantoms abbreviation (runs into the set tag)",
      single("Gyarados delta 102/110 HP Holon Phantoms Holo NM", "Gyarados (Delta Species)", "EX Holon Phantoms", "102/110"),
    ],
    [
      "'EX HP' set tag",
      single("Gyarados delta 102/110 EX HP Holo NM", "Gyarados (Delta Species)", "EX Holon Phantoms", "102/110"),
    ],
    [
      "'HP 102/110' set tag before the number",
      single("Pokemon EX HP 102/110 Gyarados delta Holo NM", "Gyarados (Delta Species)", "EX Holon Phantoms", "102/110"),
    ],
    [
      "set-code hash '#SV01' is a set tag",
      single("Charizard ex 234/198 #SV01 Scarlet Violet", "Charizard ex - 234/198", "SV01: Scarlet & Violet Base Set", "234/198"),
    ],
    [
      "set-code hash '#SV01' is a set tag (no fraction)",
      single("Charizard ex #SV01 Scarlet Violet", "Charizard ex - 234/198", "SV01: Scarlet & Violet Base Set", "234/198"),
    ],
    [
      "set-code hash '#SWSH06' is a set tag",
      single("Umbreon V #SWSH06 Chilling Reign", "Umbreon V", "SWSH06: Chilling Reign", "094/203"),
    ],
    [
      "Japanese set-code hash '#SV1a' (letter suffix) is a set tag",
      single("Charizard ex Holo NM #SV1a", "Charizard ex - 234/198", "SV01: Scarlet & Violet Base Set", "234/198"),
    ],
    [
      "Jumbo Cards listing titled 'XL'",
      single("Charizard ex 125/197 XL card", "Charizard ex - 125/197", "Jumbo Cards", "125/197"),
    ],
    [
      "prerelease promo titled 'Build & Battle'",
      single("Lillie's Ribombee 183 Build & Battle Promo Holo NM", "Lillie's Ribombee - 183 (Prerelease)", "SV: Scarlet & Violet Promo Cards", "183"),
    ],
    [
      "'#Gen1' is not a code",
      single("Pikachu Base Set Holo #Gen1 NM", "Pikachu", "Base Set", "58/102"),
    ],
    [
      "'Lightly - Played' (spaced hyphen)",
      single("Umbreon V 094/203 Lightly - Played", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "'Lightly-Played'",
      single("Umbreon V 094/203 Lightly-Played", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
    ],
    [
      "Celebrations Classic Collection sold as a reprint",
      single("Charizard 4/102 Base Set Celebrations Reprint NM", "Charizard", "Celebrations: Classic Collection", "4/102"),
    ],
    [
      "Japanese product, JPN title",
      sealed("Pokemon 151 Booster Box JPN Sealed", "Pokemon Card 151 Booster Box (Japanese)", "SV2a: Pokemon Card 151"),
    ],
  ];
  it.each(cases)("%s", (_label, input) => {
    expect(listingMismatchReason(input)).toBeNull();
  });
});

describe("synthetic BAD cases (must flag)", () => {
  const cases: [string, ListingIdentityInput, string][] = [
    ["'LP-MP' is played", single("Piplup 121/147 Supreme Victors LP-MP", "Piplup", "Supreme Victors", "121"), "played"],
    ["'DMG'", single("Cleffa 17/123 HeartGold SoulSilver DMG", "Cleffa", "HeartGold SoulSilver", "17/123"), "played"],
    ["'Heavily Played'", single("Clefable 22/130 Heavily Played", "Clefable", "Diamond and Pearl", "22/130"), "played"],
    [
      "EX Holon Phantoms: 'HP' after a finish word is still the condition",
      single("Meowth (Delta Species) 71/110 Normal HP", "Meowth (Delta Species)", "EX Holon Phantoms", "71/110"),
      "played",
    ],
    [
      "EX Holon Phantoms: 'HP' after a rarity word ('Holo Rare HP') is still the condition",
      single("Gyarados delta 102/110 Holo Rare HP", "Gyarados (Delta Species)", "EX Holon Phantoms", "102/110"),
      "played",
    ],
    [
      "EX Holon Phantoms: 'HP' right after the collector number is still the condition",
      single("Gyarados delta 102/110 HP", "Gyarados (Delta Species)", "EX Holon Phantoms", "102/110"),
      "played",
    ],
    ["'(HP)' condition", single("Zekrom GX SM138 Promo (HP)", "Zekrom GX - SM138", "SM Promos", "SM138"), "played"],
    [
      "'008/012 HP' (denominator, not hit points)",
      single("Rhyhorn 8/12 McDonald's 008/012 HP", "Rhyhorn - 8/12", "McDonald's Promos 2015", "008/012"),
      "played",
    ],
    ["'Light-Played' is fine but 'Played' alone is not", single("Absol 21/132 Played", "Absol", "Secret Wonders", "21/132"), "played"],
    [
      "sealed 'Tear in seal'",
      sealed("Evolving Skies Elite Trainer Box (Tear In seal)", "Evolving Skies Elite Trainer Box", "SWSH07: Evolving Skies"),
      "played",
    ],
    [
      "fraction number mismatch",
      single("Charizard & Braixen GX 212/236 Cosmic Eclipse", "Charizard & Braixen GX (Secret)", "SM - Cosmic Eclipse", "251/236"),
      "number_mismatch",
    ],
    ["promo code mismatch", single("Pikachu SM157 Sm Holo", "Pikachu - SM98", "SM Promos", "SM98"), "number_mismatch"],
    ["set-code #hash mismatch", single("Pikachu #SM157 Holo Promo", "Pikachu - SM98", "SM Promos", "SM98"), "number_mismatch"],
    [
      "Shadowless catalog, plain Base Set title (set-level requirement)",
      single("Alakazam 1/102 Base Set Holo NM", "Alakazam", "Base Set (Shadowless)", "001/102"),
      "variant_missing",
    ],
    ["'reprint' on a regular card", single("Charizard 4/102 Base Set Holo Reprint", "Charizard", "Base Set", "4/102"), "fake"],
    [
      "gallery prefix is identity (TG04 vs 4/102)",
      single("Charizard TG04/TG30 Holo", "Charizard", "Base Set", "4/102"),
      "number_mismatch",
    ],
    [
      "missing [Staff]",
      single("Machamp (Prerelease) Xy13 XY Holo", "Machamp - XY13 (Prerelease) [Staff]", "XY Promos", "XY13"),
      "variant_missing",
    ],
    [
      "missing stamp",
      single("Zekrom ex 034/086 Holo Double Rare Black Bolt NM", "Zekrom ex - 034/086 (Left Stamp)", "Prize Pack Series Cards", "034/086"),
      "variant_missing",
    ],
    [
      "missing Jumbo (variant set)",
      single("Charizard ex - 125/197 - NM - Obsidian Flames", "Charizard ex - 125/197", "Jumbo Cards", "125/197"),
      "variant_missing",
    ],
    [
      "extra stamp on a plain single",
      single("Umbreon V 094/203 Prerelease Stamped", "Umbreon V", "SWSH07: Evolving Skies", "094/203"),
      "variant_extra",
    ],
    [
      "Chinese",
      single("Slowpoke & Psyduck GX 217/236 Chinese", "Slowpoke & Psyduck GX (Full Art)", "SM - Unified Minds", "217/236"),
      "language",
    ],
    [
      "jumbo for a regular card",
      single("JUMBO Jolteon VMAX SWSH184 Promo", "Jolteon VMAX - SWSH184", "SWSH: Sword & Shield Promo Cards", "SWSH184"),
      "jumbo",
    ],
    ["graded", single("Umbreon V 094/203 PSA 10", "Umbreon V", "SWSH07: Evolving Skies", "094/203"), "graded"],
    ["lot / choose", single("Pokemon V - Choose Your Card - Full Art", "Rillaboom V", "SWSH07: Evolving Skies", "014/203"), "lot"],
    ["single '2x'", single("2x Umbreon V 094/203 Evolving Skies", "Umbreon V", "SWSH07: Evolving Skies", "094/203"), "lot"],
    ["single 'bundle'", single("Umbreon V 094/203 bundle", "Umbreon V", "SWSH07: Evolving Skies", "094/203"), "lot"],
    ["single 'display'", single("Umbreon V 094/203 display piece", "Umbreon V", "SWSH07: Evolving Skies", "094/203"), "fake"],
    ["proxy", single("Charizard 4/102 Base Set proxy", "Charizard", "Base Set", "4/102"), "fake"],
  ];
  it.each(cases)("%s", (_label, input, reason) => {
    expect(listingMismatchReason(input)).toBe(reason);
  });

  it("'Champion' in a set name does not hide an 'MP' condition (whole-word identity match)", () => {
    expect(
      listingMismatchReason(
        single("Charizard V 019/073 Champion's Path MP", "Charizard V", "Champion's Path", "019/073"),
      ),
    ).toBe("played");
  });
});

describe("blank title", () => {
  it.each([null, undefined, "", "   "])("returns null for %p", (title) => {
    expect(listingMismatchReason({ ...single("x", "Pikachu", "Base Set", "58/102"), title })).toBeNull();
  });
});

describe("structured number tokens", () => {
  it("never uses bare numbers", () => {
    expect(numberMismatch("Pokemon 151 Charizard ex SIR", "199/165")).toBe(false);
    expect(numberMismatch("Pikachu Base Set 2 Holo", "87/130")).toBe(false);
    expect(numberMismatch("Darkrai EX BREAKpoint 118", "107/108")).toBe(false);
  });

  it("extracts fractions, codes and set-code #hashes; skips set codes and bare #N", () => {
    expect(
      titleCardNumberTokens("Garbodor [WHT - 060/086] #12 #SM12 #Gen1 #No1 #SV01 #swsh06 SM137 Swsh06: X SV04 BW70"),
    ).toEqual({
      fractions: ["060"],
      codes: ["sm137", "bw70"],
      hashes: ["sm12"],
    });
  });

  it("tolerates a letter suffix on code tokens: sv2a / #SV1a are set codes, SWSH050a is a promo number", () => {
    expect(titleCardNumberTokens("Pikachu sv2a #SV1a SWSH050a #SWSH050a")).toEqual({
      fractions: [],
      codes: ["swsh050a"],
      hashes: ["swsh050a"],
    });
  });

  it("catalog numbers without digits never mismatch", () => {
    expect(numberMismatch("Unown 12/28", "P/28")).toBe(false);
  });

  it("plain catalog numbers ignore standalone codes", () => {
    expect(numberMismatch("Ninetales V Swsh02 SM12 Rebel Clash", "177/192")).toBe(false);
  });
});

describe("variant qualifier fixture (shared with the SQL interim predicate)", () => {
  it("renders the catalog qualifiers as one Postgres-safe regex", () => {
    const rx = variantQualifierPgRegex();
    expect(rx).toBe(VARIANT_QUALIFIERS.map((q) => q.catalog).join("|"));
    // Postgres ARE + JS compatible: no lookaround, no \b, no non-capturing groups.
    expect(rx).not.toMatch(/\(\?|\\b/);
    expect(() => new RegExp(rx, "i")).not.toThrow();
  });

  it("covers the agreed qualifiers and variant sets", () => {
    const rx = new RegExp(variantQualifierPgRegex(), "i");
    for (const name of [
      "Machamp - XY13 (Prerelease) [Staff]",
      "Zekrom ex - 034/086 (Left Stamp)",
      "Bronzong (Master Ball Pattern)",
      "Eevee (Poké Ball Pattern)",
      "Fighting Energy Base Set (Shadowless)",
      "Delibird - 39/123 (League Promo)",
      "Venusaur - 28/100 (Regional Championships)",
      "Charizard (1st Edition)",
      "Garbodor - 51a/145 (Cosmos Holo)",
    ]) {
      expect(rx.test(name)).toBe(true);
    }
    expect(rx.test("Charizard ex - 199/165")).toBe(false);
    expect(variantSetNames()).toEqual(
      expect.arrayContaining([
        "Jumbo Cards",
        "Prize Pack Series Cards",
        "World Championship Decks",
        "League & Championship Cards",
        "Deck Exclusives",
      ]),
    );
    expect(variantSetNames()).toHaveLength(VARIANT_SETS.length);
  });

  it("catalogIsVariant: name qualifier or variant set", () => {
    expect(catalogIsVariant("Charizard ex - 125/197", "Jumbo Cards")).toBe(true);
    expect(catalogIsVariant("Lillie's Ribombee - 183 (Prerelease) [Staff]", "SV: Scarlet & Violet Promo Cards")).toBe(true);
    expect(catalogIsVariant("Charizard ex - 199/165", "SV: Scarlet & Violet 151")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// sealed-unit-identity: deal-listing-identity expectations the sealed unit
// rules touch (plan v2 accept table, D1 acrylic move, lead decisions).
// ---------------------------------------------------------------------------

describe("sealed-unit-identity: booster box naming and acrylic", () => {
  const box = (title: string) => sealed(title, "Surging Sparks Booster Box", "SV08: Surging Sparks");

  it("'Booster Display Box' / 'Booster Box Display' is the official booster-box name → passes", () => {
    expect(listingMismatchReason(box("Pokemon Surging Sparks Booster Box Display 36 Packs Factory Sealed"))).toBeNull();
    expect(
      listingMismatchReason(
        sealed(
          "Pokémon TCG: Mega Evolution—Delta Reign Booster Display Box",
          "Delta Reign Booster Box",
          "ME06: Delta Reign",
        ),
      ),
    ).toBeNull();
  });

  it("…but the 36-pack magnitude rule still applies, and other displays stay wrong units", () => {
    expect(listingMismatchReason(box("Surging Sparks Booster Display Box 10 packs sealed"))).toBe("unit_mismatch");
    const rebel = (t: string) => sealed(t, "Rebel Clash Booster Box", "SWSH02: Rebel Clash");
    expect(
      listingMismatchReason(rebel("Pokemon Rebel Clash Pokémon TCG - Dollar Store Box - 96 Packs Full Display Box")),
    ).toBe("unit_mismatch");
    expect(
      listingMismatchReason(rebel("Pokemon Rebel Clash Mini Pack Display 30 Sealed 3-Card Packs Sword Shield 2020")),
    ).toBe("unit_mismatch");
    // Half / Enhanced boxes are not the booster_box family: the phrase is not neutralised there.
    expect(
      listingMismatchReason(sealed("Pitch Black Booster Display Box", "Pitch Black Half Booster Box", "ME05: Pitch Black")),
    ).toBe("unit_mismatch");
  });

  it("a sealed product IN an acrylic case is no longer `fake` (tight sealed only)", () => {
    // Was a synthetic BAD case ("fake"). The acrylic case is packaging; the
    // listing's real defect here is a different product (D6, out of scope).
    expect(
      listingMismatchReason(
        sealed(
          "Pokemon Center 30th Celebration Sealed Elite Trainer Box ETB & Acrylic Case",
          "Celebrations Pokemon Center Elite Trainer Box (Exclusive)",
          "Celebrations",
        ),
      ),
    ).toBeNull();
    expect(
      listingMismatchReason(
        sealed(
          "Pokemon SV 6.5 Shrouded Fable Sealed Booster Bundle Display W/Acrylic Case",
          "Shrouded Fable Booster Bundle Display",
          "SV: Shrouded Fable",
        ),
      ),
    ).toBeNull();
  });

  it.each([
    "Pokemon 151 Mini Tin Display Acrylic Case | Magnetic – 10 Tin Display",
    "Pokemon 151 Mini Tin Display Acrylic Case With Magnetic Lid 10 Mini Tin Displays",
    "Pokemon Ascended Heroes Booster Bundle Display Acrylic Case Strong Magnets",
    "Pokemon Arceus Vstar Ultra Premium Collection Acrylic Case Display (Case Only)",
    "Pokémon Factory Sealed Booster Box Case Acrylic Protector | STOP Tape Case",
    "Booster Box And Bundle Cases With Magnetic Lid",
    "3 pack Acrylic Cases For Ascended Heros Booster Bundle 3pack display fastship AZ",
  ])("an acrylic/magnetic protector sold alone is `accessory`: %s", (title) => {
    expect(listingMismatchReason(sealed(title, "151 Mini Tin Display", "SV: Scarlet & Violet 151"))).toBe("accessory");
  });

  it("singles keep acrylic/magnet as `fake`", () => {
    expect(
      listingMismatchReason(single("Charizard 4/102 Base Set in acrylic case", "Charizard", "Base Set", "4/102")),
    ).toBe("fake");
    expect(
      listingMismatchReason(single("Charizard 4/102 Base Set fridge magnet", "Charizard", "Base Set", "4/102")),
    ).toBe("fake");
  });
});
