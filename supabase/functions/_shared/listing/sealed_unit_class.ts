/**
 * Sealed UNIT identity (workstream `sealed-unit-identity`, plan record
 * docs/decisions/SEALED_UNIT_IDENTITY_PLAN.md — v1 as amended by v2–v5).
 *
 * Two classifiers, both pure (no Deno / network) so Jest imports them directly:
 *
 *   sealedCatalogClass() — what UNIT a TIGHT-sealed catalog product is, from its
 *     name: single | display | case | set_of_n | retail_multi. "Tight sealed" =
 *     blank card_number AND blank rarity AND not a code card. Numberless
 *     singles (blank number, rarity set: WCD cards, unnumbered energies) and
 *     code cards return null — they never get the unit / accessory rules.
 *     Built on sealedScope() (the PriceCharting matcher's multi-unit test):
 *     its `multi` is refined into case / display / set_of_n here rather than
 *     written twice.
 *
 *   listingUnitClass() — what UNIT an eBay title is selling: accessory | case |
 *     display | display_case | multi | single. Ported from the measured
 *     prototype /tmp/sui/unit_class.mjs (v4; 139 labelled + 60 blind holdout
 *     titles, both frozen as Jest fixtures) plus the v5 MAGNITUDE-AWARE
 *     pack-count rule: an explicit pack/box/tin/ETB count smaller than the
 *     catalog product's known unit count (KNOWN_SIZES) forces `multi`.
 *
 * acceptedTitleClasses() is the v2 accept table; deal_listing_identity.ts
 * turns a title class outside it into `unit_mismatch`, and `accessory` into
 * its own reason.
 */
import { sealedScope } from "./pokemon_price_charting.ts";

export type SealedCatalogClass = "single" | "display" | "case" | "set_of_n" | "retail_multi";

export type TitleUnitClass =
  | "accessory"
  | "case"
  | "display"
  | "display_case"
  | "multi"
  | "single";

// ---------------------------------------------------------------------------
// Catalog side
// ---------------------------------------------------------------------------

/**
 * Tight sealed test (plan D1 as amended): blank card_number AND blank rarity
 * AND not a code card. Tighter than isSealedProduct() (= !isSingleCard(),
 * catalog_kind.ts / SQL catalog_is_single, 20261116000000), which since
 * 20261116000000 already excludes numberless singles but still admits code
 * cards (rarity 'Code Card', or a "Code Card" name) — those are not-single
 * AND not tight sealed. Deliberately not rewritten on top of isSingleCard():
 * the code-card test here is sealedScope()'s word-boundary match, so the two
 * are not the same predicate.
 */
export function isTightSealed(
  cardName: string | null | undefined,
  cardNumber: string | null | undefined,
  rarity: string | null | undefined,
): boolean {
  if ((cardNumber ?? "").trim()) return false;
  if ((rarity ?? "").trim()) return false;
  return !sealedScope(cardName ?? null).codeCard;
}

/**
 * Words in a catalog name that contain "case" but are not a case of product
 * ("Detective Pikachu Case File", "Pencil Case", "On the Case Figure
 * Collection"). sealedScope() counts these as multi; the unit class does not.
 */
const CATALOG_NOT_A_CASE_RX = /\bcase\s+files?\b|\bpencil\s+case\b|\bon the case\b/gi;

/** TCGplayer "[Set of N]" / "[Bundle of N]" — and the older "(Set of 2)". */
const CATALOG_SET_OF_N_RX = /\b(?:set|bundle) of \d+/i;

/** Retail multi-packs sold as ONE SKU (Costco / Sam's Club N-packs). */
const CATALOG_RETAIL_MULTI_RX =
  /costco|sam'?s club|retail exclusive|\btins?\s+\d+-pack|\d+-pack\s+(?:poke ball\s+|mini\s+)?tins|\d+-tin\s+bundle|\d+-pack\s+(?:elite|etb|trainer box)/i;

/**
 * Unit class of a TIGHT-sealed catalog product; null when the product is not
 * tight sealed (see isTightSealed()).
 */
export function sealedCatalogClass(
  cardName: string | null | undefined,
  cardNumber: string | null | undefined,
  rarity: string | null | undefined,
): SealedCatalogClass | null {
  if (!isTightSealed(cardName, cardNumber, rarity)) return null;
  const name = cardName ?? "";
  if (sealedScope(name).multi) {
    const c = name.replace(CATALOG_NOT_A_CASE_RX, " ");
    if (/\bcases?\b/i.test(c)) return "case";
    if (/\bdisplays?\b/i.test(c)) return "display";
    if (CATALOG_SET_OF_N_RX.test(c)) return "set_of_n";
    // sealedScope said multi only because of a not-a-case phrase: fall through.
  }
  if (CATALOG_RETAIL_MULTI_RX.test(name)) return "retail_multi";
  return "single";
}

/**
 * v2 accept sets: the title unit classes that ARE the catalog unit.
 * "Booster Bundle Case" also accepts `display` — sellers call the 25-bundle
 * carton a display (Pitch Black / Perfect Order measured).
 * `retail_multi` relies on the ratio band to keep a single unit out.
 */
export function acceptedTitleClasses(
  catalogClass: SealedCatalogClass,
  cardName: string | null | undefined,
): readonly TitleUnitClass[] {
  switch (catalogClass) {
    case "single":
      return ["single"];
    case "display":
      return ["display", "display_case", "multi"];
    case "case":
      return /booster bundle case/i.test(cardName ?? "")
        ? ["case", "display_case", "display"]
        : ["case", "display_case"];
    case "set_of_n":
      return ["multi"];
    case "retail_multi":
      return ["single", "multi"];
  }
}

// ---------------------------------------------------------------------------
// Title side — port of /tmp/sui/unit_class.mjs v4 (verbatim regexes)
// ---------------------------------------------------------------------------

const NUM = "(\\d{1,3}|two|three|four|five|six|eight|ten|twelve)";
const WORD_NUMBERS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  eight: 8,
  ten: 10,
  twelve: 12,
};
const toN = (s: string): number => WORD_NUMBERS[s.toLowerCase()] ?? Number(s);

/** Units a sealed product is counted in (NOT packs / cards). */
const UNIT =
  "(?:booster\\s+)?(?:boxes|box|bx|etbs?|elite\\s+trainer\\s+box(?:es)?|tins?|bundles?|blisters?|collections?|decks?|kits?|displays?)";

/** Accessory / condition / non-product phrases that contain case/display words. */
const NEUTRALISE: readonly RegExp[] = [
  // protector-type cases (acrylic/magnetic/protective/... + case|display|protector|holder)
  /\b(?:magnetic|acrylic|protective|protector|hard|uv|clear|plastic|storage|carrying|phone|pencil|airpods?|iphone|zip|binder|pelican|tech)\s+(?:(?:acrylic|magnetic|display|protector|protective|storage|box)\s+)*(?:case|display|protector|holder)s?\b/gi,
  /\b(?:acrylic|magnetic)\b(?:\s+\w+){0,3}/gi,
  /\bcase[-\s]*fresh\b/gi,
  /\bbox[-\s]*fresh\b/gi,
  /\b(?:fresh\s+)?(?:from|out\s+of|outta|pulled\s+from|ripped\s+from)\s+(?:(?:a|an|the|sealed|factory|fresh|opened|inner|master)\s+)*case\b/gi,
  /\bcase\s*(?:break|pulled|pull|hit|opening|files?)\b/gi,
  /\b(?:w\/|with|w|\+|in|incl\.?|includes?|inside|and)\s*(?:(?:a|an|free|protective|plastic|hard|clear)\s+)*(?:case|protector)\b/gi,
  /\b(?:w\/|with)\s*\w+\s+case\b/gi,
  /\bshowcase\b/gi,
  /\bdisplay\s*(?:piece|stand|only|ready|worthy|quality)\b/gi,
  /\bfor\s+display\b/gi,
];

/** The title with accessory / condition phrases removed (exported for tests). */
export function neutraliseUnitTitle(title: string): string {
  let t = ` ${title} `.replace(/\s+/g, " ");
  for (const rx of NEUTRALISE) t = t.replace(rx, " ");
  return t;
}

/** Not the product itself: an empty box, a protector sold alone, "fits ...". */
const ACCESSORY_RX =
  /\bpet\b|\b3d[-\s]*printed\b|\bwall\s*mount|\bpla\b|\bfoldable\b|\bempty\b|\bprotector\s+for\b|\b(?:case|protector|display|holder)\s+(?:for|fits)\b|\bfits\b|\bno\s+(?:packs|cards)\b|^\s*(?:\d+\s*(?:pcs?|x)\s*)?(?:magnetic|acrylic|protector|protective|uv)\b/i;

/**
 * "<N> pcs" — the v4 accessory leg for protector multipacks ("10 pcs
 * protector"). Review fix: it does not fire when the count is the product's
 * own ("Booster Bundle 6 pcs sealed") — see pcsIsTheProduct().
 */
const PCS_RX = /\b\d+\s*pcs?\b/i;
const SEALED_UNIT_NOUN_RX =
  /\b(?:booster|boosters|bundles?|box(?:es)?|tins?|etbs?|elite\s+trainer|packs?|blisters?|collections?|displays?|decks?)\b/i;

/**
 * "<N> pcs" is the product's own count only when the title names a sealed unit
 * AND says sealed/factory AND carries no protector word. Measured on the 2,990
 * tight-sealed browse_out titles: a unit noun alone let three protector /
 * gift-box multipacks through ("12 PCS … Booster Bundle Case, New …",
 * "10pcs … Booster Bundle … Protector Plastic Case").
 */
function pcsIsTheProduct(title: string): boolean {
  return SEALED_UNIT_NOUN_RX.test(title) && /\b(?:sealed|factory)\b/i.test(title) &&
    !/\b(?:protectors?|plastic|acrylic|magnetic|holders?|gift|jewelry)\b/i.test(title);
}

const CASE_QTY_RX =
  /\bmaster\s+case\b|\bcases\b|\bcase\s+of\s+\d+\s*(?:displays?|boxes)?|\b\d+\s*x?\s*displays?\b/i;

const MULTI_PRE_RX = new RegExp(
  `\\b${NUM}\\s*(?:x\\s*|-\\s*|pk\\s+|pc\\s+)?(?:(?:sealed|pokemon|factory|mini|english|center|pc|different|new)\\s+){0,3}${UNIT}`,
  "gi",
);
const MULTI_POST_RX = new RegExp(
  `${UNIT}s?\\s*(?:\\(|\\[)?\\s*(?:x\\s*${NUM}|${NUM}\\s*x)\\b|${UNIT}\\s*(?:\\(|\\[)\\s*${NUM}\\s*(?:ct|count|pcs?)?\\s*(?:\\)|\\])`,
  "gi",
);
const MULTI_SET_OF_RX = new RegExp(
  `\\b(?:lot|set|bundle)\\s+of\\s*\\(?${NUM}\\)?|\\ball\\s+${NUM}\\s+(?:arts?|designs?|styles?|tins?)|\\b${NUM}[-\\s]*(?:tin|art|box)\\s+set\\b|\\b${NUM}\\s*pk\\s+tins`,
  "i",
);
const MULTI_LEADING_LOT_RX = new RegExp(
  `^\\s*${NUM}\\s+(?:\\w+\\s+){0,6}${UNIT}\\s+(?:lot|bundle|set)\\b`,
  "i",
);

/**
 * Title unit class WITHOUT catalog context (the v4 prototype, verbatim).
 * `n` is the unit count when a multi was detected with one.
 */
export function titleUnitClass(title: string | null | undefined): {
  cls: TitleUnitClass;
  n?: number | null;
} {
  const raw = (title ?? "").replace(/\s+/g, " ");
  if (ACCESSORY_RX.test(raw)) return { cls: "accessory" };
  if (PCS_RX.test(raw) && !pcsIsTheProduct(raw)) return { cls: "accessory" };
  const t = neutraliseUnitTitle(raw);
  // CASE. Title "display case" is AMBIGUOUS: sellers use it for one display
  // (and for protectors, removed above); TCGplayer uses it for a case of
  // displays. With a case quantity it is a case.
  if (/\bdisplay\s+case\b/i.test(t) && !CASE_QTY_RX.test(t)) return { cls: "display_case" };
  if (/\bcases?\b/i.test(t)) return { cls: "case" };
  if (/\b(?:master\s+)?carton\b|\b144\s*(?:ct|count|sleeved|packs?|-?booster)/i.test(t)) {
    return { cls: "case" };
  }
  // DISPLAY
  if (/\bdisplays?\b/i.test(t)) return { cls: "display" };
  // MULTI
  const multi = (n: number | null) => ({ cls: "multi" as const, n });
  for (const m of t.matchAll(MULTI_PRE_RX)) {
    const n = toN(m[1]);
    const u = m[0].toLowerCase();
    if (n < 2 || n > 50) continue;
    const plural = /(?:boxes|bx|etbs|tins|bundles|blisters|collections|decks|kits)$/.test(u);
    const glued = /\d\s*(?:x|-|pk|pc)/.test(u);
    const boxish = /(?:box|etb|elite trainer box)$/.test(u);
    // "3 Pack Blister", "6 Box Case" (case caught above), "2 Pack Box": a
    // singular unit without x/- is a product name.
    if (plural || glued || boxish) {
      if (/-\s*(?:tin|box)$/.test(u) && !/x/.test(u)) continue; // "2-Tin", "6-Box" w/o case: ambiguous
      return multi(n);
    }
  }
  for (const m of t.matchAll(MULTI_POST_RX)) {
    const n = toN(m[1] ?? m[2] ?? m[3]);
    // Deviation from v4 (the one change to the port): "Booster Box 36x Packs"
    // counts PACKS, not boxes — a post-unit count running into "packs" is the
    // pack count (v4 read it as 36 boxes → multi → a genuine box rejected).
    // No fixture title changes class.
    if (/^\s*(?:(?:sealed|sleeved|booster)\s+)*packs?\b/i.test(t.slice((m.index ?? 0) + m[0].length))) {
      continue;
    }
    if (n >= 2 && n <= 50) return multi(n);
  }
  const setOf = t.match(MULTI_SET_OF_RX);
  if (setOf) {
    const n = toN(setOf[1] ?? setOf[2] ?? setOf[3] ?? setOf[4]);
    if (n >= 2) return multi(n);
  }
  if (/\blot\b/i.test(t)) return multi(null);
  if (MULTI_LEADING_LOT_RX.test(t)) return multi(null);
  if (
    /\b(?:boxes|etbs|tins|collections|blisters)\b/i.test(t) &&
    /\b(?:and|&|\/)\b/i.test(t) &&
    !/\bpacks?\b/i.test(t)
  ) {
    return multi(null);
  }
  return { cls: "single" };
}

// ---------------------------------------------------------------------------
// v5: magnitude-aware pack/box count
// ---------------------------------------------------------------------------

export type CountUnit = "packs" | "boxes" | "tins" | "etbs";

export type KnownSize = {
  family: string;
  /** Matched against the bracket-stripped catalog name. */
  catalog: RegExp;
  /** Excluded variants of the family whose size differs or is unconfirmed. */
  exclude?: RegExp;
  unit: CountUnit;
  n: number;
};

/**
 * Expected unit count per product family. Each size was confirmed on prod
 * (2026-12-09, read-only) as the median TCGplayer price ratio of the family
 * product to its unit in the same set, plus the catalog names:
 *   Sleeved Booster (Pack) Case / sleeved pack  127.5x (n=25, IQR 117–138) → 144
 *   Booster Box Case / Booster Box                6.1x (n=36, IQR 5.8–6.7) → 6
 *   Elite Trainer Box Case / ETB                 10.5x (n=33, IQR 10.0–11.5) → 10
 *   Booster Box / booster pack                   35.5x (n=59, IQR 31–44)   → 36
 *   Booster Bundle / booster pack                 7.3x (n=31, IQR 6.6–8.4) → 6
 *   Mini Tin Display / mini tin                   6.9x (n=391, IQR 4.8–9.9) → 10
 *     (weakest evidence — tin prices vary by art; 10 is the product spec, and
 *     a display accepts `multi` anyway, so this entry cannot cause a reject.)
 * An explicit catalog count "(48 ct)" (Phantasmal Flames Sleeved Booster Case
 * (48 ct)) overrides the family default. Pokemon Center ETB cases (4.4–5.8x),
 * Enhanced and Half (18-pack) Booster Boxes and Trick or Trade bundles (40–120 mini packs) differ
 * or are unconfirmed → excluded → no override (the ratio band is the
 * backstop). Unknown family → no override.
 */
export const KNOWN_SIZES: readonly KnownSize[] = [
  {
    family: "sleeved_booster_case",
    catalog: /\bsleeved booster (?:pack )?case\b/i,
    unit: "packs",
    n: 144,
  },
  {
    family: "booster_box_case",
    catalog: /\bbooster box case\b/i,
    exclude: /\benhanced\b/i,
    unit: "boxes",
    n: 6,
  },
  {
    family: "etb_case",
    catalog: /\belite trainer box case\b/i,
    exclude: /pok[eé]mon center|\bplus\b/i,
    unit: "etbs",
    n: 10,
  },
  {
    family: "booster_box",
    catalog: /\bbooster box$/i,
    // "Half Booster Box" (17 products) is 18 packs.
    exclude: /\benhanced\b|\bhalf\b|\bcase\b|\bdisplay\b/i,
    unit: "packs",
    n: 36,
  },
  {
    family: "booster_bundle",
    catalog: /\bbooster bundle$/i,
    // Trick or Trade (40-120 mini packs), retail combos ("Battle Deck & 2
    // Booster Bundle"), cases/displays of bundles.
    exclude: /trick or trade|costco|battle deck|&|\bcase\b|\bdisplay\b|\d+-pack/i,
    unit: "packs",
    n: 6,
  },
  {
    family: "mini_tin_display",
    catalog: /\bmini tin display$/i,
    exclude: /\bcase\b/i,
    unit: "tins",
    n: 10,
  },
];

/** Non-English products have other pack counts; never sized. */
const FOREIGN_PRODUCT_RX = /japanese|korean|chinese|german|french|italian|spanish|portuguese/i;

/** Catalog name without TCGplayer [brackets] or (N ct) / (Exclusive) parentheticals. */
function familyName(cardName: string): string {
  return cardName.replace(/\s*\[[^\]]*\]/g, "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ")
    .trim();
}

/** Expected unit count for a catalog product, or null (unknown family). */
export function knownUnitSize(
  cardName: string | null | undefined,
): { family: string; unit: CountUnit; n: number } | null {
  const name = cardName ?? "";
  if (FOREIGN_PRODUCT_RX.test(name)) return null;
  const fam = familyName(name);
  const hit = KNOWN_SIZES.find((k) => k.catalog.test(fam) && !(k.exclude?.test(fam)));
  if (!hit) return null;
  const ct = name.match(/\((\d{1,3})\s*(?:ct|count)\)/i);
  const n = ct && hit.unit === "packs" ? Number(ct[1]) : hit.n;
  return { family: hit.family, unit: hit.unit, n };
}

const COUNT_RX: Record<CountUnit, readonly RegExp[]> = {
  packs: [
    /\b(\d{1,3})\s*(?:x\s*|-\s*)?(?:(?:sealed|sleeved|booster|pokemon|factory|english|new)\s+){0,3}(?:packs?|ct|count)\b/gi,
    /\bpacks?\s*(?:\(|\[)?\s*x\s*(\d{1,3})\b/gi,
  ],
  boxes: [
    /\b(\d{1,3})\s*(?:x\s*|-\s*)?(?:(?:sealed|booster|pokemon|factory)\s+){0,2}(?:box(?:es)?|bx)\b/gi,
    /\bbox(?:es)?\s*(?:\(|\[)?\s*x\s*(\d{1,3})\b/gi,
  ],
  tins: [
    /\b(\d{1,3})\s*(?:x\s*|-\s*)?(?:(?:sealed|mini|pokemon)\s+){0,2}tins?\b/gi,
    /\btins?\s*(?:\(|\[)?\s*x\s*(\d{1,3})\b/gi,
  ],
  etbs: [
    /\b(\d{1,3})\s*(?:x\s*|-\s*)?(?:(?:sealed|pokemon|factory)\s+){0,2}(?:etbs?|elite\s+trainer\s+box(?:es)?)\b/gi,
    /\b(?:etbs?|elite\s+trainer\s+box(?:es)?)\s*(?:\(|\[)?\s*x\s*(\d{1,3})\b/gi,
  ],
};

/**
 * The LARGEST explicit count of `unit` in the (neutralised) title, or null.
 * Largest, so a genuine case that also says "36 packs per box" is judged on
 * its biggest stated quantity and never pushed to multi by a per-unit figure.
 */
export function titleUnitCount(title: string, unit: CountUnit): number | null {
  const t = neutraliseUnitTitle(title);
  let max: number | null = null;
  for (const rx of COUNT_RX[unit]) {
    for (const m of t.matchAll(rx)) {
      const n = Number(m[1]);
      if (!Number.isFinite(n) || n < 1) continue;
      // "1 Booster Box Case" / "1x Sleeved Booster Case" = ONE case, not one box.
      if (n === 1 && /^\s*case\b/i.test(t.slice((m.index ?? 0) + m[0].length))) continue;
      max = max == null ? n : Math.max(max, n);
    }
  }
  return max;
}

/**
 * Title unit class IN CATALOG CONTEXT: titleUnitClass() plus the v5 rule —
 * an explicit count of the family's unit that is LESS than the product's
 * known size forces `multi` (24 sleeved packs are not a 144-pack case). An
 * accessory stays an accessory; an unknown family never overrides.
 */
export function listingUnitClass(
  title: string | null | undefined,
  cardName: string | null | undefined,
): TitleUnitClass {
  const raw = title ?? "";
  if (acrylicProtectorAlone(raw)) return "accessory";
  const size = knownUnitSize(cardName);
  // "Booster Display (Box)" / "Booster Box Display" is the OFFICIAL Pokémon name
  // of a booster box — for the plain Booster Box family only, that phrase is
  // the product, not a display. Any other display word still counts.
  const judged = size?.family === "booster_box" ? raw.replace(BOOSTER_DISPLAY_BOX_RX, "booster box") : raw;
  const base = titleUnitClass(judged).cls;
  if (base === "accessory" || !size) return base;
  const n = titleUnitCount(judged, size.unit);
  return n != null && n < size.n ? "multi" : base;
}

/**
 * Official booster-box naming: "Booster Display Box", "Booster Box Display",
 * and plain "Booster Display" (EU naming; review fix).
 */
const BOOSTER_DISPLAY_BOX_RX = /\bbooster\s+display(?:\s+box)?\b|\bbooster\s+box\s+display\b/gi;

/**
 * Lead decision (post-plan, measured on /tmp/sui/browse_out.json): an
 * acrylic / magnetic title is a protector sold ALONE when it also carries a
 * protector signal — "case only", "lid", "protector" (not "protective"), "case/display for …",
 * "fits", "holds", a leading Acrylic/Magnetic, "Acrylic Case | Magnetic", or
 * "Acrylic Case … Magnets" (a magnet closure).
 * Without such a signal ("Booster Bundle Display W/Acrylic Case") the
 * acrylic case is packaging and the v4 classifier judges the unit.
 * Replaces the old `fake` catch for these words on tight-sealed products.
 */
const ACRYLIC_RX = /\b(?:acrylic|magnet(?:ic|s)?)\b/i;
const PROTECTOR_SIGNAL_RX =
  /\bcases?\s*only\b|\blids?\b|\bprotectors?\b|\b(?:cases?|display|protector|holder)\s+for\b|\bfits\b|\bholds\b|^\W*(?:\d+\s*(?:x|pcs?|pack)?\s*)?(?:acrylic|magnetic)\b|\bacrylic\s+cases?\s*[|,/–-]\s*magnet|\bacrylic\s+cases?\b[^|]*\bmagnets\b/i;

/**
 * A packaging clause AFTER the product: "… Booster Box w/ Magnetic Acrylic
 * Protector Case", "… in Acrylic Case". Removed before the protector test so
 * the w/-packaging reading wins (review fix). It needs text before it, so a
 * title that OPENS with the protector is still judged as one.
 */
const PACKAGING_CLAUSE_RX =
  /(\S)\s*\b(?:w\/|with|in|incl\.?|includes?|\+)\s*(?:(?:a|an|free|new|clear|hard|uv|magnetic|acrylic|protective|protector|display|premium|thick|\d+\s*mm)\s+){0,5}(?:case|protector)s?\b/gi;

export function acrylicProtectorAlone(title: string): boolean {
  const t = title.replace(PACKAGING_CLAUSE_RX, "$1 ");
  return ACRYLIC_RX.test(t) && PROTECTOR_SIGNAL_RX.test(t);
}
