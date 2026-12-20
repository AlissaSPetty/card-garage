/**
 * Deal-listing identity rule (workstream `deal-listing-identity`).
 *
 * Decides whether an eBay Browse listing TITLE plausibly is the catalog card
 * (or sealed product) it was searched for, in a condition the deal finder may
 * show. `listingMismatchReason()` returns null when the listing passes, or a
 * short reason code when it does not:
 *
 *   graded          — slabbed / graded copy (PSA, CGC, BGS, "graded", ...)
 *   language        — non-English listing for an English catalog card
 *   fake            — proxy / custom / reprint / non-card merchandise
 *   lot             — lot, "choose your card", multiples ("2x", "x3"), playset
 *   jumbo           — oversized card for a regular-size catalog card
 *   number_mismatch — a STRUCTURED collector number in the title that names a
 *                     different card (fraction 034/086, promo code SM137, #BW70)
 *   variant_missing — the catalog card is a variant (Staff, stamp, prerelease,
 *                     Master Ball, Jumbo set, Prize Pack ...) and the title
 *                     does not say so — i.e. it is the plain printing
 *   variant_extra   — the title carries a stamp/staff/prerelease/promo marker
 *                     a PLAIN (non-variant) catalog single does not have
 *   played          — damaged / moderately or heavily played (incl. "LP-MP")
 *
 * TIGHT-sealed products only (blank number AND blank rarity AND not a code
 * card — sealed_unit_class.ts; workstream `sealed-unit-identity`):
 *
 *   accessory       — not the product: a protector / acrylic / magnetic case
 *                     sold alone, an EMPTY box, "no packs", "case for/fits",
 *                     3D-printed. Acrylic / magnet leave the `fake` list for
 *                     these products (a box IN an acrylic case is the box);
 *                     singles and numberless singles keep them in `fake`.
 *   unit_mismatch   — the title sells a different UNIT than the catalog
 *                     product (a single box under a Case, one tin under a
 *                     [Set of 3], 24 packs under a 144-pack case) —
 *                     listingUnitClass() not in acceptedTitleClasses().
 *
 * The ingest (`ingestBrowseListingsForFinish`) stores the result as
 * market_rss_cards.listing_mismatch_reason. There is deliberately NO SQL twin of
 * this title rule; the one thing SQL shares with it is the catalog-side
 * variant list (VARIANT_QUALIFIERS / VARIANT_SETS below), rendered for SQL by
 * `variantQualifierPgRegex()` / `variantSetNames()` so the lead's interim
 * view predicate (rows with no listing_title yet) is provably the same list.
 *
 * Ported from the prototype /tmp/dli/signals.py (labelled against 150 real
 * prod deal titles) with the agreed false-positive fixes:
 *   * FAKE / LOT / played / jumbo tokens are ignored when the same token is in
 *     the card's own name or set ("Booster Bundle", "w/ Coin", "Metal Energy").
 *   * `display`, `bundle`, `<N>x` / `x<N>` multiples, and the merchandise words
 *     a sealed product legitimately contains (coin, figure, metal, sticker)
 *     only count for SINGLES.
 *   * `opened` is NOT a signal for either kind. Sealed: excluded by the plan.
 *     Singles: decided here — on a single "opened" is pack-fresh phrasing
 *     ("Opened pack fresh", "freshly opened"), not a condition, and no
 *     labelled row needed it.
 *   * number mismatch fires ONLY on structured tokens; there is no bare-number
 *     fallback ("Pokemon 151 ...", "Base Set 2 ..." must not trip it).
 *   * "Lightly Played"/"LP" is fine; "LP-MP" is played; "not/never/no played|
 *     damage" is negated; hit points ("90 HP", "130HP", "HP 90") are not "HP".
 *   * "LV.X" is never a lot quantity.
 *
 * Pure (no Deno / network), so Jest can import it directly.
 */
import { cardNumbersEquivalent } from "./pokemon_price_charting.ts";
import {
  acceptedTitleClasses,
  listingUnitClass,
  sealedCatalogClass,
} from "./sealed_unit_class.ts";

export type ListingIdentityInput = {
  /** eBay listing title. null/blank → nothing to judge → null (pass). */
  title: string | null | undefined;
  cardName: string | null | undefined;
  cardSet: string | null | undefined;
  /** Catalog collector number ("034/086", "SM137", "089"); blank for sealed. */
  cardNumber: string | null | undefined;
  /**
   * TCGplayer rarity. Sealed-vs-single for the classic rules is still the
   * caller's `isSealed` (isSealedProduct(card) = !isSingleCard(card),
   * catalog_kind.ts — the test that chose the eBay query; since
   * 20261116000000 an unnumbered single with a rarity is NOT sealed). Since sealed-unit-identity the rule ALSO reads
   * rarity: the unit / accessory rules apply only to TIGHT sealed (isSealed
   * AND blank rarity AND not a code card), so every caller must pass the
   * card's real rarity — absent is read as blank. All ingest paths select it
   * (market-comps-ingest re-reads it for its RPC rows, card_rarity.ts).
   */
  rarity?: string | null;
  isSealed: boolean;
};

export type ListingMismatchReason =
  | "graded"
  | "language"
  | "fake"
  | "lot"
  | "jumbo"
  | "number_mismatch"
  | "variant_missing"
  | "variant_extra"
  | "played"
  | "accessory"
  | "unit_mismatch";

// ---------------------------------------------------------------------------
// Variant qualifier fixture — THE single source for both the TS rule and the
// lead's SQL interim predicate. Every `catalog` pattern must stay valid in both
// JS (flag i) and Postgres ARE (operator ~*): plain alternations, character
// classes and \s only — no lookaround, no \b.
// ---------------------------------------------------------------------------

export type VariantQualifier = {
  /**
   * Matched (case-insensitive) against the catalog NAME — by variantMissing(),
   * interimCatalogIsVariant() and the SQL interim. Only catalogIsVariant()
   * (the variant_extra gate) reads name + card_set.
   */
  catalog: string;
  /** When the catalog matches, the listing title must match this. */
  title: string;
};

export const VARIANT_QUALIFIERS: readonly VariantQualifier[] = [
  { catalog: "\\[staff\\]", title: "staff" },
  { catalog: "stamp", title: "stamp" },
  // "Build & Battle" is the other common seller name for prerelease promos.
  { catalog: "prerelease", title: "pre-?release|build\\s*(?:&|and|n)?\\s*battle" },
  // "pattern", not bare "master ball": the trainer card named "Master Ball" is
  // not a variant (measured on prod: it was the one false hit of the bare form).
  { catalog: "master ball pattern", title: "master\\s*ball" },
  { catalog: "pok[eé] ball pattern", title: "pok[eé]\\s*ball" },
  { catalog: "shadowless", title: "shadowless" },
  { catalog: "league promo", title: "league" },
  { catalog: "championship", title: "champ|regional|national|world" },
  { catalog: "1st edition", title: "1st|first" },
  { catalog: "cosmos holo", title: "cosmos" },
];

export type VariantSet = {
  /** Exact `pokemon_card_images.card_set`. */
  set: string;
  /**
   * The title must match this for a card in the set; null = the set is a
   * variant set (hidden by the interim SQL rule while listing_title is null)
   * but the title rule has no extra requirement beyond the name qualifiers.
   */
  title: string | null;
};

export const VARIANT_SETS: readonly VariantSet[] = [
  // Title patterns are JS-only (only `catalog` patterns must be Postgres-safe),
  // so \b is fine here: "XL" as a whole word, never inside another token.
  { set: "Jumbo Cards", title: "jumbo|oversize|over-size|large|big|giant|\\bxl\\b" },
  { set: "Prize Pack Series Cards", title: "prize\\s*pack|play!?\\s*pok|stamp" },
  { set: "World Championship Decks", title: "world|wcd|champion" },
  // The qualifier lives in the SET name here, not the card name, so it needs
  // its own entry now that name qualifiers are matched against the name only.
  { set: "Base Set (Shadowless)", title: "shadowless" },
  {
    set: "League & Championship Cards",
    title: "league|champ|regional|national|stamp|promo|staff",
  },
  { set: "Deck Exclusives", title: "deck|exclusive|theme|cosmos|non.?holo" },
  // An official REPRINT set (sold-listing-identity, 2026-12): its cards carry
  // the original printing's name + number, so only a set word separates a
  // Classic Collection copy from the original. Measured on 30 observed-sale
  // titles: all 23 genuine CC titles say one of these; the 7 misses all name
  // the original set (SM Base, Fusion Strike, BREAKpoint, Dragons Exalted,
  // Primal Clash). Side effect (accepted): catalogIsVariant() is true for CC
  // cards, so variant_extra never fires for them.
  {
    set: "ME: 30th Celebration Classic Collection",
    title: "30th|classic|celebration|anniversary|me30|30c|ex-?01",
  },
  { set: "Miscellaneous Cards & Products", title: null },
  { set: "Alternate Art Promos", title: null },
];

/**
 * The catalog-side qualifier list as ONE Postgres regex for `~*`
 * (case-insensitive) on the catalog NAME, e.g. `pci.name ~* '<this>'`.
 * A test asserts the lead's SQL interim predicate embeds this exact string.
 */
export function variantQualifierPgRegex(): string {
  return VARIANT_QUALIFIERS.map((q) => q.catalog).join("|");
}

/** Exact card_set names of the variant sets (for `card_set = any(array[...])`). */
export function variantSetNames(): string[] {
  return VARIANT_SETS.map((s) => s.set);
}

/**
 * Sets the INTERIM SQL rule (untitled rows, 20261108000000) hides on set
 * membership alone. Deliberately only Jumbo Cards: with no listing title, being
 * in World Championship Decks / Prize Pack / League & Championship / Misc /
 * Alt Art / Deck Exclusives is not evidence of a wrong listing (Step 1
 * measured C_variant_set at 0.78 precision, hiding genuine deals such as a
 * Prize Pack Rillaboom and a WCD Musharna). Those sets stay in VARIANT_SETS for
 * the TITLE rule, where "set word missing from the title" is a real signal.
 */
export const INTERIM_VARIANT_SETS: readonly string[] = ["Jumbo Cards"];

/**
 * The interim catalog-only rule the deal view applies while listing_title is
 * null (Step 1's C_variant_qual OR C_jumbo_set): the qualifier regex on the
 * catalog NAME only — not name + set, or "World Championship Decks" would
 * match "championship" for every WCD card — OR card_set in
 * INTERIM_VARIANT_SETS. The SQL twin in 20261108000000 embeds
 * variantQualifierPgRegex() and INTERIM_VARIANT_SETS verbatim (Jest-asserted).
 */
export function interimCatalogIsVariant(
  cardName: string | null | undefined,
  cardSet: string | null | undefined,
): boolean {
  if (INTERIM_VARIANT_SETS.includes((cardSet ?? "").trim())) return true;
  return new RegExp(variantQualifierPgRegex(), "i").test(cardName ?? "");
}

/**
 * True when the catalog card itself is a variant (name/set qualifier or any
 * VARIANT_SETS member) — the TITLE rule's notion (gates variant_extra). Broader
 * than interimCatalogIsVariant() on purpose.
 */
export function catalogIsVariant(
  cardName: string | null | undefined,
  cardSet: string | null | undefined,
): boolean {
  const set = (cardSet ?? "").trim();
  if (VARIANT_SETS.some((s) => s.set === set)) return true;
  const ident = `${cardName ?? ""} ${set}`;
  return new RegExp(variantQualifierPgRegex(), "i").test(ident);
}

// ---------------------------------------------------------------------------
// Title token classes
// ---------------------------------------------------------------------------

const GRADED_RX = /\b(psa|cgc|bgs|sgc|beckett|graded|slab(?:bed)?|tag\s*\d+|ace\s*\d+)\b/gi;

const LANG_RX =
  /\b(japanese|japan|jpn|jp|korean|kor|chinese|s\.?\s?chinese|t\.?\s?chinese|chn|german|deutsch|french|fran[cç]ais|italian|italiano|spanish|espa[nñ]ol|portuguese|thai|indonesian)\b/gi;

/** Counterfeit / non-card merchandise — counts for singles AND sealed. */
const FAKE_ALWAYS_RX =
  /\b(proxy|custom|orica|fan\s*art|replica|fake|unofficial|gold\s*foil|magnet|plush|keychain|acrylic|(?<!(?:full|alt|alternate|special|illustration|secret|rare)\s)art\s*card)\b/gi;
/**
 * FAKE_ALWAYS_RX without `magnet` / `acrylic`, for TIGHT-sealed products only:
 * there those words are accessory handling (sealed_unit_class.ts) — a box in
 * an acrylic case is the box, an acrylic case alone is an `accessory`.
 */
const FAKE_TIGHT_SEALED_RX =
  /\b(proxy|custom|orica|fan\s*art|replica|fake|unofficial|gold\s*foil|plush|keychain|(?<!(?:full|alt|alternate|special|illustration|secret|rare)\s)art\s*card)\b/gi;
/**
 * "Reprint" means fake EXCEPT on products that ARE official reprints
 * (Celebrations Classic Collection, the Classic box) — those listings say it.
 */
const REPRINT_RX = /\breprint(?:ed|s)?\b/gi;
const REPRINT_PRODUCT_RX = /celebrations|classic collection|reprint/i;

/** Merchandise a sealed product legitimately contains — singles only. */
const FAKE_SINGLES_RX = /\b(metal|sticker|coin|figure|display)\b/gi;

const LOT_ALWAYS_RX =
  /\b(lot|set\s+of|choose|pick|you\s+pick|select|complete\s+set|playset|collection\s+of)\b/gi;
/** LOT_ALWAYS_RX minus the quantity words a genuine case / [Set of N] uses. */
const LOT_NOT_QUANTITY_RX =
  /\b(choose|pick|you\s+pick|select|complete\s+set|playset|collection\s+of)\b/gi;
/** "bundle" and multiples ("2x", "x3") — singles only (sealed lists "36x packs"). */
const LOT_SINGLES_RX = /\bbundle\b|\b[2-9]\d?\s*x\b|\bx\s*[2-9]\b(?!\d*\s*\/)/gi;

const JUMBO_RX = /\b(jumbo|oversized?|over-size|giant)\b/gi;

/** Markers a plain single's title should not carry (the catalog would say). */
const VARIANT_EXTRA_RX = /\b(stamp(?:ed)?|pre-?release|staff|promo)\b/gi;

/**
 * Played / damaged. "Lightly Played" / "Light Played" never match;
 * negations are filtered in code (negated()).
 */
const PLAYED_RX =
  /\b(dmg|damaged?|h\.p\.|heavily\s+played|mp[-+]?|moderately\s+played|(?<!light(?:ly)?[\s-]*)played|poor|creased?|bent|torn|tear|water\s*damage|dented|crushed)(?![a-z])/gi;

const NEGATION_RX = /\b(not|never|no|without|zero)\s*$/i;

function normToken(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** True when the 1–3 words before `index` negate the token ("never played"). */
function negated(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 12), index);
  return NEGATION_RX.test(before);
}

/**
 * First match of `rx` in `title` whose token does NOT also appear in the
 * card's own identity (name + set) — "w/ Coin" in a product named "... w/ Coin"
 * is the product, not merchandise. Optionally skips negated matches.
 */
function foreignMatch(
  rx: RegExp,
  title: string,
  ident: string,
  opts: { negatable?: boolean } = {},
): string | null {
  rx.lastIndex = 0;
  for (const m of title.matchAll(rx)) {
    if (identHasToken(ident, m[0])) continue;
    if (opts.negatable && negated(title, m.index ?? 0)) continue;
    return normToken(m[0]);
  }
  return null;
}

/** Lowercase, hyphens dropped ("pre-release" → "prerelease"), whitespace collapsed. */
function identNorm(s: string): string {
  return s.toLowerCase().replace(/-/g, "").replace(/\s+/g, " ").trim();
}

/**
 * True when a title token is, as a WHOLE WORD, part of the card's own identity
 * — tolerant of hyphen spelling and an inflection ("stamped" vs "Stamp",
 * "creased" vs "crease"). Whole-word on purpose: "mp" must not hide inside
 * "Champion's Path".
 */
function identHasToken(ident: string, token: string): boolean {
  const stem = identNorm(token).replace(/(ed|es|s|d)$/, "");
  if (!stem) return false;
  const esc = stem.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/ /g, "\\s?");
  return new RegExp(`(?<![a-z0-9])${esc}(?:e|es|s|ed|d)?(?![a-z0-9])`).test(identNorm(ident));
}

/**
 * "HP" as a CONDITION (Heavily Played), not hit points. Hit points read
 * "<N> HP" / "<N>HP" / "HP <N>" with N any 2-3 digit multiple of 10 (no upper cap) — unless N is
 * a card-fraction denominator ("008/012 HP" is a condition).
 */
function hpCondition(title: string, holonPhantoms = false): boolean {
  const rx = /(?:\b|(?<=\d))hp\b/gi;
  for (const m of title.matchAll(rx)) {
    const at = m.index ?? 0;
    const pre = title.slice(0, at).trimEnd();
    const mm = pre.match(/(\/)?(\d{2,3})$/);
    if (mm && !mm[1] && isHitPoints(Number(mm[2]))) continue;
    const post = title.slice(at + m[0].length);
    const pm = post.match(/^\s*(\d{2,3})\b(?!\s*\/)/);
    if (pm && isHitPoints(Number(pm[1]))) continue;
    if (negated(title, at)) continue;
    if (holonPhantoms && !hpInConditionSlot(pre, post)) continue;
    return true;
  }
  return false;
}

/** A collector number ("71/110", "SM03", "121"), a finish word, or a rarity word ("Holo Rare"). */
const HP_CONDITION_PREV_RX =
  /(?:^|\s)(?:[a-z]{0,4}\d{1,3}[a-z]?\/[a-z]{0,4}\d{1,3}|[a-z]{0,4}\d{1,3}[a-z]?|normal|holo|holofoil|reverse|reverse holo|non-holo|regular|rev|rare|holo rare|common|uncommon|ultra rare|secret rare)$/i;

/**
 * EX Holon Phantoms only: there "HP" is also the set's abbreviation ("EX HP",
 * "Holon Phantoms HP", "HP 103/110"). It still reads as Heavily Played in the
 * sellers' condition template — right after a collector number or a finish
 * word ("71/110 Normal HP", "102/110 HP") — unless it runs straight into a set
 * tag ("... HP Holon Phantoms") or a number ("HP 103/110").
 */
function hpInConditionSlot(pre: string, post: string): boolean {
  if (/^\s*(?:holon|phantoms|\d)/i.test(post)) return false;
  return HP_CONDITION_PREV_RX.test(pre.replace(/[\s|,\-–]+$/, ""));
}

function isHitPoints(n: number): boolean {
  // Any 2-3 digit multiple of ten (no upper cap — Mega ex cards print 350+).
  // Multiple-of-ten is kept because printed HP always is one, and it keeps
  // "Pokemon 151 HP" (set 151, Heavily Played) a condition.
  return n % 10 === 0 && n >= 10;
}

// ---------------------------------------------------------------------------
// Structured collector numbers
// ---------------------------------------------------------------------------

/** `<letters><digits><letters>` — same shape cardNumbersEquivalent parses. */
const NUMBER_PARTS = /^([a-z]*)(\d+)([a-z]*)$/;

/** Promo / sub-set code prefixes recognised as a standalone token (SM137, TG12). */
const CODE_PREFIXES = "swsh|svp|hgss|sm|xy|bw|dp|tg|gg|rc|np|sv";

/**
 * Recognised code token, optionally behind a lead-in ("#\\s*" for hashes).
 * Bare codes must not be preceded by a letter/digit or '#'; neither form may
 * run into a letter/digit, ':' (set tag "SV04: Paradox Rift") or '/' (that is
 * a fraction).
 */
function codeTokenRx(leadIn: string): RegExp {
  const before = leadIn ? "(?<![a-z0-9])" + leadIn : "(?<![a-z0-9#])";
  return new RegExp(
    `${before}(${CODE_PREFIXES})-?(\\d{1,3}[a-z]?)(?![a-z0-9:/])`,
    "g",
  );
}

/**
 * Shared set-code guards for bare and hash code tokens: two-digit SWSH and
 * one/two-digit SV are set codes ("Swsh06", "SV01"), not card numbers — SWSH
 * promos are always written with three digits. Returns the token or null.
 */
function acceptCodeToken(prefix: string, digits: string): string | null {
  // A trailing letter is tolerated (cardNumbersEquivalent-style), so the
  // digit-count guards judge "sv1a" / "#SV2a" (Japanese set codes) as the set
  // codes they are, while "SWSH050a" still counts as a promo number.
  const d = digits.replace(/[a-z]$/, "");
  if (prefix === "swsh" && /^\d{2}$/.test(d)) return null;
  if (prefix === "sv" && /^\d{1,2}$/.test(d)) return null;
  return `${prefix}${digits}`;
}

/**
 * Structured number tokens in a title (primary part, lowercased):
 *   fraction  "034/086", "TG12/TG30", "SM101/248"    → numerator
 *   code      "SM137", "SWSH050", "XY72", "BW70"     → whole token
 *   hash      "#BW70", "#SM137" (letter prefix required) → after the '#'
 * Codes immediately followed by ':' ("SV04: Paradox Rift") and two-digit
 * SWSH / SV codes ("Swsh06", "SV01" — set codes, not card numbers) are skipped.
 */
export function titleCardNumberTokens(title: string): {
  fractions: string[];
  codes: string[];
  hashes: string[];
} {
  const t = title.toLowerCase();
  const fractions: string[] = [];
  const codes: string[] = [];
  const hashes: string[] = [];
  for (
    const m of t.matchAll(
      /(?<![a-z0-9])([a-z]{0,4}\d{1,3}[a-z]?)\s*\/\s*[a-z]{0,4}\d{1,3}(?![0-9])/g,
    )
  ) {
    fractions.push(m[1]);
  }
  for (const m of t.matchAll(codeTokenRx(""))) {
    const tok = acceptCodeToken(m[1], m[2]);
    if (tok) codes.push(tok);
  }
  // Bare "#25" is usually a Pokédex number or marketing ("#1 seller"), and
  // "#Gen1" / "#No1" are not codes: a hash counts only as a recognised promo /
  // sub-set code ("#BW70", "#SM137"), through the same set-code guards as a
  // bare code ("#SV01", "#SWSH06" are set tags). "#069/132" is a fraction above.
  for (const m of t.matchAll(codeTokenRx("#\\s*"))) {
    const tok = acceptCodeToken(m[1], m[2]);
    if (tok) hashes.push(tok);
  }
  return { fractions, codes, hashes };
}

/**
 * Does a title number token name the same card as the catalog primary number?
 * cardNumbersEquivalent() semantics (leading zeros stripped, promo prefixes
 * optional, gallery prefixes TG/GG/RC identity) with two deliberate leniencies,
 * both of which can only make the rule fire LESS:
 *   * letter suffixes are ignored ("51/145" vs "051a" — sellers drop the "a");
 *   * a title token with NO prefix matches on digits alone ("21/30" vs "TG21").
 */
function numberTokenMatches(token: string, catalogPrimary: string): boolean {
  const tp = token.match(NUMBER_PARTS);
  const cp = catalogPrimary.match(NUMBER_PARTS);
  if (!tp || !cp) return token === catalogPrimary;
  const tPrefix = tp[1] === "" ? cp[1] : tp[1];
  return cardNumbersEquivalent(`${tPrefix}${tp[2]}`, `${cp[1]}${cp[2]}`);
}

/**
 * True when the title carries at least one comparable structured number and
 * none of them names the catalog card. Catalog numbers without digits
 * ("P/28") never mismatch. For a plain catalog number ("034/086", "089") only
 * fractions and set-code hashes are compared — standalone codes in such a title are set
 * codes or cross-references, not this card's number. For a coded catalog
 * number ("SM137", "TG12/TG30") codes are compared too.
 */
export function numberMismatch(title: string, cardNumber: string | null | undefined): boolean {
  const primary = (cardNumber ?? "").trim().toLowerCase().split("/")[0].replace(/[\s-]/g, "");
  const cp = primary.match(NUMBER_PARTS);
  if (!cp) return false;
  const coded = cp[1] !== "";
  const { fractions, codes, hashes } = titleCardNumberTokens(title);
  const candidates = coded ? [...fractions, ...codes, ...hashes] : [...fractions, ...hashes];
  if (candidates.length === 0) return false;
  return !candidates.some((tok) => numberTokenMatches(tok, primary));
}

// ---------------------------------------------------------------------------
// Variant requirements
// ---------------------------------------------------------------------------

/**
 * Name qualifiers are tested against the catalog NAME only — the same choice
 * as interimCatalogIsVariant(): against name + set, "League & Championship
 * Cards" / "World Championship Decks" would read "championship" into every card
 * of those sets and demand a word their genuine titles ("League Promo", "WCD")
 * never carry. Set-level requirements live in VARIANT_SETS, which accepts each
 * set's real title spellings.
 */
function variantMissing(
  title: string,
  cardName: string,
  cardSet: string,
  cardNumber: string | null | undefined,
): boolean {
  for (const q of VARIANT_QUALIFIERS) {
    if (new RegExp(q.catalog, "i").test(cardName) && !new RegExp(q.title, "i").test(title)) {
      return true;
    }
  }
  const vs = VARIANT_SETS.find((s) => s.set === cardSet);
  if (
    vs?.title &&
    !new RegExp(vs.title, "i").test(title) &&
    !titleCarriesUnnumberedQualifiers(title, cardName, cardNumber)
  ) {
    return true;
  }
  return false;
}

/** Lowercase, every non-alphanumeric run → one space ("(2017 Unnumbered, Wave Foil)" → "2017 unnumbered wave foil"). */
function looseWords(s: string): string {
  return ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

/**
 * Narrow false-reject fix (sold-listing-identity, 2026-12): an UNNUMBERED
 * variant-set card whose catalog name carries its own parenthetical
 * qualifiers — "Psychic Energy (2017 Unnumbered) (Wave Foil)" in Deck
 * Exclusives — is identified by those qualifiers, and sellers rarely add the
 * TCGplayer bucket name ("Deck Exclusives"). When the title carries EVERY
 * qualifier (word-boundary, punctuation-insensitive), the set-word
 * requirement is skipped.
 *
 * Deliberately narrower than "any parenthetical": numbered cards are excluded
 * because their qualifiers often name the ORIGINAL printing — "Dark Tyranitar
 * - 20/109 (EX Team Rocket Returns)" (Deck Exclusives), "Gengar (Prime)" /
 * "Metagross (Delta Species)" (Classic Collection reprints) — exactly the
 * listing the set word must keep out. Qualifiers that are a bare year carry no
 * identity either, so at least one non-year qualifier is required.
 */
function titleCarriesUnnumberedQualifiers(
  title: string,
  cardName: string,
  cardNumber: string | null | undefined,
): boolean {
  // Blank number only — "is a collector number printed", deliberately NOT
  // isSealedProduct()/isSingleCard() (an unnumbered single still has no
  // number); a digit-free but non-blank number ("P/28", "SM-P") is still a
  // numbered printing.
  if ((cardNumber ?? "").trim()) return false;
  const quals = [...cardName.matchAll(/\(([^()]+)\)/g)]
    .map((m) => looseWords(m[1]).trim())
    .filter((q) => q.length > 0);
  if (quals.length === 0 || quals.every((q) => /^\d{4}$/.test(q))) return false;
  const t = looseWords(title);
  return quals.every((q) => t.includes(` ${q} `));
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/**
 * null = the listing title plausibly IS this catalog card/product in a
 * showable condition; otherwise the first failing reason, in the order
 * graded → language → accessory → fake → lot → unit_mismatch → jumbo →
 * number_mismatch → variant_missing → variant_extra → played (accessory and
 * unit_mismatch exist for TIGHT-sealed products only). A blank/absent title
 * returns null (nothing to judge; the caller decides what an unknown title
 * means).
 */
export function listingMismatchReason(
  input: ListingIdentityInput,
): ListingMismatchReason | null {
  const rawTitle = (input.title ?? "").trim();
  if (!rawTitle) return null;
  const cardName = (input.cardName ?? "").trim();
  const cardSet = (input.cardSet ?? "").trim();
  const sealed = input.isSealed;
  const ident = normToken(`${cardName} ${cardSet}`);
  // Unit class of a TIGHT-sealed product; null for singles, numberless singles
  // and code cards — which therefore keep exactly the pre-sealed-unit rules.
  const catalogClass = sealed
    ? sealedCatalogClass(cardName, input.cardNumber, input.rarity)
    : null;

  // Whitespace collapsed first ("Lightly  Played" == "Lightly Played"), then
  // "LV.X" / "LV X" — a card mechanic, never a quantity — neutralised.
  const title = rawTitle.replace(/\s+/g, " ").replace(/\blv\.?\s*x\b/gi, "LVX");

  if (foreignMatch(GRADED_RX, title, ident)) return "graded";
  // Any language word in the card's own identity ("(Japanese)") exempts the
  // whole class — "JPN" in the title of a Japanese product is the product.
  LANG_RX.lastIndex = 0;
  const identHasLanguage = new RegExp(LANG_RX.source, "i").test(ident);
  if (!identHasLanguage && foreignMatch(LANG_RX, title, ident)) return "language";
  // Title unit class (tight sealed only), judged on the raw title — the
  // classifier neutralises accessory/condition phrases itself.
  const unitClass = catalogClass ? listingUnitClass(rawTitle, cardName) : null;
  if (unitClass === "accessory") return "accessory";
  if (foreignMatch(catalogClass ? FAKE_TIGHT_SEALED_RX : FAKE_ALWAYS_RX, title, ident)) return "fake";
  if (!REPRINT_PRODUCT_RX.test(ident) && foreignMatch(REPRINT_RX, title, ident)) return "fake";
  if (!sealed && foreignMatch(FAKE_SINGLES_RX, title, ident)) return "fake";
  // Lot exemption (plan v2): a genuine case says "6 Box ... LOT X6 FULL CASE",
  // a genuine [Set of N] says "set of 3" — quantity words ARE the product
  // there, as long as the title's unit class agrees.
  const lotExempt = (catalogClass === "case" && unitClass === "case") ||
    (catalogClass === "set_of_n" && unitClass === "multi");
  // Review fix: the exemption covers QUANTITY words only (lot / set of; bundle
  // of is singles-only already) — choose / pick / select still mean a lot.
  if (foreignMatch(lotExempt ? LOT_NOT_QUANTITY_RX : LOT_ALWAYS_RX, title, ident)) return "lot";
  if (!sealed && foreignMatch(LOT_SINGLES_RX, title, ident)) return "lot";
  if (
    catalogClass && unitClass &&
    !acceptedTitleClasses(catalogClass, cardName).includes(unitClass)
  ) {
    return "unit_mismatch";
  }
  if (
    cardSet !== "Jumbo Cards" &&
    foreignMatch(JUMBO_RX, title, ident)
  ) {
    return "jumbo";
  }
  if (!sealed && numberMismatch(title, input.cardNumber)) return "number_mismatch";
  if (variantMissing(title, cardName, cardSet, input.cardNumber)) return "variant_missing";
  // Only for a PLAIN single: a variant catalog card (prerelease, staff, league,
  // Prize Pack ...) is itself stamped, so its listings legitimately say
  // "stamp"/"promo"; mismatches between variants are variant_missing's job.
  if (
    !sealed &&
    !catalogIsVariant(cardName, cardSet) &&
    foreignMatch(VARIANT_EXTRA_RX, title, ident)
  ) {
    return "variant_extra";
  }
  if (
    foreignMatch(PLAYED_RX, title, ident, { negatable: true }) ||
    // In EX Holon Phantoms "HP" is also the set's abbreviation — only the
    // condition-template position counts there (hpInConditionSlot).
    hpCondition(title, cardSet === "EX Holon Phantoms")
  ) {
    return "played";
  }
  return null;
}
