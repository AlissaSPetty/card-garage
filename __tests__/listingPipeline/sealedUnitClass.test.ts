/**
 * sealed_unit_class.ts — catalog unit class (tight sealed) and title unit
 * class (v4 prototype port + v5 magnitude-aware pack count).
 *
 * The 139 labelled (development) titles and the 60-title BLIND holdout from
 * /tmp/sui are frozen in __tests__/fixtures/sealedUnitClassLabels.json. The
 * holdout metrics below are FROZEN: a classifier change that moves any of
 * them must update this file deliberately (and say why in the PR).
 */
import {
  acceptedTitleClasses,
  isTightSealed,
  knownUnitSize,
  listingUnitClass,
  sealedCatalogClass,
  titleUnitClass,
  titleUnitCount,
  type TitleUnitClass,
} from "../../supabase/functions/_shared/listing/sealed_unit_class";

type Fixture = {
  i: number;
  catalogClass: string;
  catalogName: string;
  title: string;
  label: TitleUnitClass;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const FIX = require("../fixtures/sealedUnitClassLabels.json") as {
  labelled: Fixture[];
  holdout: Fixture[];
};

/** Same leniency as the prototype scorer: display_case is an abstention between display|case. */
const agrees = (pred: string, truth: string) =>
  pred === truth ||
  (pred === "display_case" && ["display", "case", "display_case"].includes(truth)) ||
  (truth === "display_case" && ["display", "case"].includes(pred));

const CLASSES = ["single", "multi", "display", "case", "accessory"] as const;

function score(set: Fixture[], classify: (x: Fixture) => string) {
  const st = Object.fromEntries(CLASSES.map((c) => [c, { tp: 0, fp: 0, fn: 0 }])) as Record<
    string,
    { tp: number; fp: number; fn: number }
  >;
  let correct = 0;
  const wrong: number[] = [];
  for (const x of set) {
    const p = classify(x);
    if (agrees(p, x.label)) {
      correct++;
      if (st[x.label]) st[x.label].tp++;
      continue;
    }
    wrong.push(x.i);
    if (st[p]) st[p].fp++;
    if (st[x.label]) st[x.label].fn++;
  }
  return { n: set.length, correct, st, wrong };
}

const inContext = (x: Fixture) => listingUnitClass(x.title, x.catalogName);
const v4 = (x: Fixture) => titleUnitClass(x.title).cls;

describe("frozen fixtures", () => {
  it("has the 139 labelled + 60 holdout titles", () => {
    expect(FIX.labelled).toHaveLength(139);
    expect(FIX.holdout).toHaveLength(60);
  });

  it("v4 port reproduces the prototype's holdout score (55/60 = 0.917, multi R 0.20)", () => {
    const s = score(FIX.holdout, v4);
    expect(s.correct).toBe(55);
    expect(s.st.multi).toEqual({ tp: 1, fp: 0, fn: 4 });
    expect(s.wrong).toEqual([10, 38, 42, 54, 57]);
  });

  it("FROZEN holdout metrics in catalog context (v5): 56/60 = 0.933", () => {
    const s = score(FIX.holdout, inContext);
    expect(s.correct).toBe(56);
    expect(s.st).toEqual({
      single: { tp: 24, fp: 2, fn: 0 }, // P 0.92 R 1.00
      multi: { tp: 2, fp: 0, fn: 3 }, // P 1.00 R 0.40
      display: { tp: 5, fp: 0, fn: 0 }, // P 1.00 R 1.00
      case: { tp: 20, fp: 1, fn: 0 }, // P 0.95 R 1.00
      accessory: { tp: 5, fp: 0, fn: 1 }, // P 1.00 R 0.83
    });
    // Known misses: #38 "5-Pack Mini Tins" (single), #42 "ETB and Booster Box
    // ... CASE" (case), #54 "7 Sealed ... Sleeved Booster Packs" (single),
    // #57 a single card's "Display Case" (display_case abstention).
    expect(s.wrong).toEqual([38, 42, 54, 57]);
  });

  it("labelled (development) set in catalog context: 136/139", () => {
    const s = score(FIX.labelled, inContext);
    expect(s.correct).toBe(136);
    expect(s.wrong).toEqual([16, 62, 128]);
  });

  it("pins holdout #10 = multi (24 packs under a 144-pack case) and labelled #13 = case (144 packs)", () => {
    const h10 = FIX.holdout.find((x) => x.i === 10)!;
    expect(h10.label).toBe("multi");
    expect(titleUnitClass(h10.title).cls).toBe("case"); // the v4 miss…
    expect(listingUnitClass(h10.title, h10.catalogName)).toBe("multi"); // …fixed by v5
    const l13 = FIX.labelled.find((x) => x.i === 13)!;
    expect(l13.title).toBe("144 Fusion Strike Sleeved Pokemon Booster Pack Case");
    expect(l13.label).toBe("case");
    expect(listingUnitClass(l13.title, "Fusion Strike Sleeved Booster Case")).toBe("case");
    expect(listingUnitClass(l13.title, l13.catalogName)).toBe("case");
  });
});

describe("isTightSealed / sealedCatalogClass", () => {
  it("tight sealed = blank number AND blank rarity AND not a code card", () => {
    expect(isTightSealed("Lost Origin Booster Box", "", null)).toBe(true);
    expect(isTightSealed("Lost Origin Booster Box", "  ", "")).toBe(true);
    expect(isTightSealed("Psychic Energy (2017 Unnumbered)", "", "Common")).toBe(false);
    expect(isTightSealed("Code Card - Lost Origin Booster Pack", "", null)).toBe(false);
    expect(isTightSealed("Pikachu", "58/102", null)).toBe(false);
  });

  it.each([
    ["Lost Origin Booster Box Case", "case"],
    ["Perfect Order Sleeved Booster Case", "case"],
    ["Phantasmal Flames Sleeved Booster Case (48 ct)", "case"],
    ["Fusion Strike 3-Pack Blister Case", "case"],
    ["151 Booster Bundle Display Case", "case"],
    ["Crown Zenith Mini Tin Display", "display"],
    ["League Battle Deck Display [Shadow Rider/Ice Rider Calyrex VMAX]", "display"],
    ["Paldean Fates Tins [Set of 3]", "set_of_n"],
    ["Crown Zenith Premium Figure Collection [Set of 2]", "set_of_n"],
    ["Mega Mewtwo Collection (Set of 2)", "set_of_n"],
    ["Costco Galar Pals Mini Tins 5-Pack", "retail_multi"],
    ["Pokémon 30th Celebration Mini Tin 4-Pack (Sam's Club)", "retail_multi"],
    ["Lost Origin Booster Box", "single"],
    ["Shining Fates Mini Tin [Celebi]", "single"],
    // "case" words that are not a case of product (sealedScope says multi).
    ["Detective Pikachu: Charizard GX Case File", "single"],
    ["Pokemon TCG: Back to School Pencil Case", "single"],
    ["Detective Pikachu On the Case Figure Collection", "single"],
  ])("%s → %s", (name, cls) => {
    expect(sealedCatalogClass(name, "", null)).toBe(cls);
  });

  it("numberless singles and code cards have no catalog unit class", () => {
    expect(sealedCatalogClass("World Championship Deck Box Case", "", "Promo")).toBeNull();
    expect(sealedCatalogClass("Eevee Evolutions Tin [Jolteon V] (Live Code Card)", "", null)).toBeNull();
  });
});

describe("acceptedTitleClasses (v2)", () => {
  it("per catalog class", () => {
    expect(acceptedTitleClasses("single", "X Booster Box")).toEqual(["single"]);
    expect(acceptedTitleClasses("display", "X Display")).toEqual(["display", "display_case", "multi"]);
    expect(acceptedTitleClasses("case", "X Booster Box Case")).toEqual(["case", "display_case"]);
    expect(acceptedTitleClasses("set_of_n", "X [Set of 3]")).toEqual(["multi"]);
    expect(acceptedTitleClasses("retail_multi", "Costco X")).toEqual(["single", "multi"]);
  });
  it("Booster Bundle Case also accepts display", () => {
    expect(acceptedTitleClasses("case", "Pitch Black Booster Bundle Case")).toContain("display");
  });
});

describe("v5 known sizes + magnitude-aware count", () => {
  it.each([
    ["Temporal Forces Sleeved Booster Case", { unit: "packs", n: 144 }],
    ["Astral Radiance Sleeved Booster Pack Case", { unit: "packs", n: 144 }],
    ["Phantasmal Flames Sleeved Booster Case (48 ct)", { unit: "packs", n: 48 }],
    ["Lost Origin Booster Box Case", { unit: "boxes", n: 6 }],
    ["151 Elite Trainer Box Case", { unit: "etbs", n: 10 }],
    ["Lost Origin Booster Box", { unit: "packs", n: 36 }],
    ["Base Set Booster Box [Unlimited Edition]", { unit: "packs", n: 36 }],
    ["Perfect Order Booster Bundle", { unit: "packs", n: 6 }],
    ["Crown Zenith Mini Tin Display", { unit: "tins", n: 10 }],
  ])("%s", (name, size) => {
    expect(knownUnitSize(name)).toMatchObject(size);
  });

  it.each([
    "Journey Together Enhanced Booster Box Case",
    "Journey Together Enhanced Booster Box",
    "Pitch Black Half Booster Box",
    "Greninja ex Battle Deck & 2 Booster Bundle",
    "151 Pokemon Center Elite Trainer Box (Exclusive) Case",
    "Trick or Trade BOOster Bundle (40 ct)",
    "Pitch Black Booster Bundle Case",
    "Lost Origin Booster Box (Japanese)",
    "Paldean Fates Tins [Set of 3]",
  ])("unknown / unconfirmed family → no size: %s", (name) => {
    expect(knownUnitSize(name)).toBeNull();
  });

  it("counts: largest explicit count of the unit; '1 … case' is one case", () => {
    expect(titleUnitCount("Sleeved Booster Packs x24 Sealed Case", "packs")).toBe(24);
    expect(titleUnitCount("Booster Box Case 6 boxes 36 packs each", "boxes")).toBe(6);
    expect(titleUnitCount("Booster Box 36ct sealed", "packs")).toBe(36);
    expect(titleUnitCount("1 Booster Box Case factory sealed", "boxes")).toBeNull();
    expect(titleUnitCount("Lost Origin Booster Box", "packs")).toBeNull();
  });

  it("forces multi only when the count is BELOW the known size", () => {
    const sbc = "Perfect Order Sleeved Booster Case";
    expect(listingUnitClass("Perfect Order Sleeved Booster Case 24 Packs", sbc)).toBe("multi");
    expect(listingUnitClass("Perfect Order Sleeved Booster 144 Pack Case", sbc)).toBe("case");
    expect(listingUnitClass("Phantasmal Flames Sleeved Booster Case 48 packs", "Phantasmal Flames Sleeved Booster Case (48 ct)"))
      .toBe("case");
    expect(listingUnitClass("1 Lost Origin Booster Box Case sealed", "Lost Origin Booster Box Case")).toBe("case");
    expect(listingUnitClass("Lost Origin Booster Box 18 packs", "Lost Origin Booster Box")).toBe("multi");
    expect(listingUnitClass("Lost Origin Booster Box 36 packs", "Lost Origin Booster Box")).toBe("single");
    // Unknown family: no override, the v4 class stands.
    expect(listingUnitClass("Sleeved Booster Packs x24 Sealed Case", "Some Unknown Case")).toBe("case");
    // An accessory stays an accessory.
    expect(listingUnitClass("Acrylic case for Booster Box 36 packs", "Lost Origin Booster Box")).toBe("accessory");
  });
});
