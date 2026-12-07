/**
 * PriceCharting sold-price source (Premium "API Access" tier, $6/mo).
 *
 * The SECOND real-sold vendor, added 2026-09-09 after the feasibility spike
 * (docs/PRICECHARTING_FEASIBILITY_SPIKE.md) measured that real-sold SUPPLY —
 * not query quality or throughput — is the binding constraint: PPT structurally
 * misses vintage / staff / prerelease / error / Worlds / Professor-Program
 * singles, and no amount of re-enqueuing manufactures data it does not have.
 *
 * Two endpoints, base https://www.pricecharting.com:
 *   GET /api/products?t=<token>&q=<name + set>  — full-text search, up to 20
 *       matches. Used ONCE per card to resolve a catalog row -> a PriceCharting
 *       product id, which is then cached in pokemon_card_pricecharting_id.
 *   GET /api/product?t=<token>&id=<id>          — one product.
 *
 * ONE relevant field: `loose-price` = the ungraded / raw value, already in
 * INTEGER PENNIES (PriceCharting's own convention matches our `_cents`
 * columns — no unit conversion, and never a dollars parse). The Premium tier
 * returns NO graded fields (confirmed by a live API test, 2026-09-09), so this
 * integration is entirely ungraded; do not add a graded path speculatively.
 *
 * HARD LIMITATION that shapes everything downstream: the API returns a current
 * aggregate value ONLY — no sample size, no sale count, no recency, no history.
 * A sold comp written from this source therefore carries sample_size NULL
 * ("the source provides no count"), never a fabricated 1.
 *
 * Auth: a 40-character token passed as the `t` query param, held in Supabase
 * Vault as PRICECHARTING_API_KEY. Fail-soft when unset (mirrors pptApiKey()).
 *
 * Rate limit: 1 call/second. The CALLER is responsible for volume control via
 * consume_pricecharting_call(); this module does no throttling of its own.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";

const PRICE_CHARTING_BASE = "https://www.pricecharting.com";

/** Ceiling in cents, shared with the other price sources' plausibility bound. */
const MAX_PLAUSIBLE_PRICE_CENTS = MAX_PLAUSIBLE_PRICE_USD * 100;

export function priceChartingApiKey(): string | null {
  const g = globalThis as {
    Deno?: { env: { get: (k: string) => string | undefined } };
  };
  const key = g.Deno?.env.get("PRICECHARTING_API_KEY")?.trim();
  return key || null;
}

export type PriceChartingMatch = {
  /** PriceCharting product id (their `id` field, coerced to string). */
  id: string;
  /** The matched `product-name`, kept for the mapping table's audit trail. */
  name: string;
  /**
   * The matched `console-name` (encodes the set, e.g. "Pokemon Neo Destiny").
   * Stored in the mapping table for the operator verification pass; also the
   * raw signal behind console_name_mismatch detection: after stripping the
   * "Pokemon " prefix it should equal one of our card_set's legitimate
   * spellings (consoleNameMatchesCardSet / cardSetMatchCandidates — our
   * card_set carries a tcgcsv ERA CODE, "SV08: Surging Sparks", that
   * PriceCharting has no concept of). Null when absent.
   */
  consoleName: string | null;
  /**
   * True when the pick and the next ACCEPTABLE candidate are the same product
   * under different consoles/sets (e.g. two "Judge [Professor Program]"
   * entries), so the pick is a coin flip. Since PR 8 (2026-10-11) "acceptable"
   * means passing the same printing/number/scope selection as the pick; with
   * no match target it is still the top two hits. Recorded on the mapping row
   * and logged, NOT a refusal — a low-confidence value is still better than no
   * value, and flagging it is what makes a verification pass possible.
   */
  lowConfidence: boolean;
  /**
   * `loose-price` already extracted from the search response (the /api/products
   * endpoint returns the same field as /api/product). Non-null when the search
   * hit carries a usable ungraded price, null when it is absent/zero/implausible.
   * Callers should use this and skip the second /api/product fetch.
   */
  loosePriceCents: number | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Normalized product-name for the ambiguity test: case- and space-insensitive. */
function normalizeProductName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * True when the top two search hits are indistinguishable by product-name —
 * either identical, or one a prefix of the other. That is exactly the shape a
 * cross-set collision takes on PriceCharting (the same promo card catalogued
 * under several `console-name`s), and it is the only ambiguity signal the
 * search response carries: it returns no score and no set we can match on.
 * Pure + exported for Jest.
 */
export function searchMatchIsLowConfidence(
  productNames: string[],
): boolean {
  if (productNames.length < 2) return false;
  const a = normalizeProductName(productNames[0] ?? "");
  const b = normalizeProductName(productNames[1] ?? "");
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/**
 * Era-code prefix on a tcgcsv group name, colon form:
 *   "SV08: Surging Sparks" · "SWSH10: Astral Radiance" · "ME01: Mega Evolution"
 *   "SV: Paldean Fates"    · "SWSH: Crown Zenith"
 * Deliberately narrow — at most 6 letters, an optional short number (with an
 * optional ".5"-style suffix), then a colon. "Hidden Fates: Shiny Vault" does
 * NOT match (the run before the colon contains a space), which is the case a
 * looser `^[^:]+:` would corrupt.
 */
const ERA_COLON_PREFIX = /^([A-Za-z]{1,6}[0-9]{0,3}(?:\.[0-9]+)?):\s*/;

/**
 * Era-code prefix, dash form: "XY - Evolutions" · "SM – Burning Shadows".
 * Spaces on BOTH sides are required so a hyphenated set/product name is never
 * mistaken for an era prefix.
 */
const ERA_DASH_PREFIX = /^([A-Za-z]{1,6}[0-9]{0,3}(?:\.[0-9]+)?)\s+[-–—]\s+/;

function normalizeSetText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Every spelling of our card_set that a PriceCharting console-name could
 * legitimately equal. Pure + exported for Jest.
 *
 * "SV08: Surging Sparks" -> ["sv08: surging sparks", "sv08 surging sparks", "surging sparks"]
 * "XY - Evolutions"      -> ["xy - evolutions", "xy evolutions", "evolutions"]
 * "Base Set"             -> ["base set"]
 *
 * Both the code-kept and the code-dropped spelling are produced because
 * PriceCharting does both ("Pokemon XY Evolutions" vs "Pokemon Surging
 * Sparks"); comparison stays EXACT equality against this small candidate set,
 * so widening it can only reduce false mismatch flags, never invent a match
 * between two differently-named sets.
 */
export function cardSetMatchCandidates(cardSet: string): string[] {
  const base = normalizeSetText(cardSet);
  if (!base) return [];
  const out = new Set<string>([base]);

  const colon = base.match(ERA_COLON_PREFIX);
  if (colon) {
    // "sv08: surging sparks" -> "sv08 surging sparks" and "surging sparks"
    out.add(normalizeSetText(`${colon[1]} ${base.slice(colon[0].length)}`));
    out.add(normalizeSetText(base.slice(colon[0].length)));
  }

  const dash = base.match(ERA_DASH_PREFIX);
  if (dash) {
    // "xy - evolutions" -> "xy evolutions" and "evolutions"
    out.add(normalizeSetText(`${dash[1]} ${base.slice(dash[0].length)}`));
    out.add(normalizeSetText(base.slice(dash[0].length)));
  }

  return [...out].filter(Boolean);
}

/**
 * True when PriceCharting's console-name is consistent with our catalog's
 * card_set. Strips the "Pokemon " prefix from console-name (case-insensitive)
 * before comparing, since PriceCharting always includes it and we don't, and
 * compares against every legitimate spelling of our card_set
 * (cardSetMatchCandidates) rather than the raw string.
 *
 * The candidate set exists because a tcgcsv group name carries an ERA CODE our
 * sets are keyed by and PriceCharting has no concept of: "SV08: Surging Sparks"
 * is PriceCharting's "Pokemon Surging Sparks". Comparing raw flagged 82.9% of
 * all mappings (measured 2026-09-16) — a signal that fires on five sixths of
 * the population is not a signal.
 *
 * It is deliberately NOT a fuzzy/containment test: "XY - Evolutions" vs
 * "Pokemon XY" stays FLAGGED (different sets), which a `startsWith` or a
 * token-subset test would silently pass.
 *
 * Returns true (no mismatch flagged) when either value is absent — absence is
 * not a set mismatch, just missing data. The mismatch signal is only meaningful
 * when both sides are present.
 *
 * Pure + exported for Jest.
 */
export function consoleNameMatchesCardSet(
  consoleName: string | null,
  cardSet: string | null,
): boolean {
  if (!consoleName || !cardSet) return true;
  const pcSet = normalizeSetText(consoleName.replace(/^pok[eé]mon\s+/i, ""));
  if (!pcSet) return true;
  return cardSetMatchCandidates(cardSet).includes(pcSet);
}

/**
 * A trading-card game PriceCharting catalogues. Today the catalog holds only
 * Pokémon, so this union has one member; adding a game is one entry here plus
 * one row in PRICECHARTING_GAME_CONSOLE_PREFIXES below.
 */
export type PriceChartingGame = "pokemon";

/**
 * console-name -> game, the ONE place that mapping lives.
 *
 * PriceCharting's `console-name` names the product line, and for trading cards
 * it leads with the game: "Pokemon Neo Destiny", "Pokemon Japanese Promo",
 * "YuGiOh 2025 Mega Pack Tin", "Dragon Ball Fusion World Promos". Everything
 * else it sells (video games, comics, sports/Marvel cards) has a console-name
 * that does not lead with a card game ("Nintendo DS", "PAL Wii", "Comic Books
 * Pokemon Adventures", "Marvel 2024 Upper Deck Studios").
 *
 * It is a PREFIX rule on purpose, not a containment test: "Comic Books Pokemon
 * Adventures" contains "Pokemon" and is a comic, not a card (22 mappings on
 * prod, 2026-10-05). The trailing `(?:\s|$)` stops "Pokemonster"-style
 * run-ons. Accented and unaccented spellings are both accepted, case-
 * insensitively.
 *
 * A Pokémon-prefixed console-name is not always the English TCG ("Pokemon
 * Japanese …", "Pokemon 2000 Topps TV"). That is a wrong-PRINTING question,
 * not a wrong-GAME one: the foreign-language lines are now refused per
 * candidate by priceChartingConsoleIsForeignLanguage() below
 * (outlier-condition-gap, 2026-12-05); the Topps / other non-TCG Pokémon
 * lines remain an accepted residual on the console_name_mismatch flag.
 */
export const PRICECHARTING_GAME_CONSOLE_PREFIXES: Readonly<
  Record<PriceChartingGame, RegExp>
> = {
  pokemon: /^pok[eé]mon(?:\s|$)/iu,
};

/**
 * The game a PriceCharting console-name belongs to, or null when it is not a
 * card game we know (video game, comic, other TCG). Pure + exported for Jest.
 */
export function priceChartingGameForConsoleName(
  consoleName: string | null,
): PriceChartingGame | null {
  const c = (consoleName ?? "").normalize("NFC").trim();
  if (!c) return null;
  for (const [game, prefix] of Object.entries(PRICECHARTING_GAME_CONSOLE_PREFIXES)) {
    if (prefix.test(c)) return game as PriceChartingGame;
  }
  return null;
}

/**
 * True when the matched product's game equals the card's game.
 *
 * The caller supplies `expectedGame` (today the single catalog constant
 * "pokemon"; a future per-card game field replaces it) so this guard never
 * hard-codes which game is "right".
 *
 * FAILS CLOSED on a missing/blank console-name — unlike the three
 * match-quality flags, where absence is "no signal". The difference is
 * deliberate: a wrong-game id is cached PERMANENTLY (resolve-once table) and a
 * PriceCharting comp bypasses the TCG-ratio write guard, so an unverifiable game
 * must not be accepted. The live /api/products response always carries a
 * console-name, so this costs nothing in practice.
 *
 * Pure + exported for Jest.
 */
export function priceChartingGameMatches(
  consoleName: string | null,
  expectedGame: PriceChartingGame,
): boolean {
  return priceChartingGameForConsoleName(consoleName) === expectedGame;
}

/**
 * A foreign-language PriceCharting console line ("Pokemon Japanese Dragon
 * Selection", "Pokemon Chinese CS3bC", "Pokemon Korean …"). Our catalog is the
 * English TCG, so such a product is never the same printing as our card.
 *
 * Measured on prod 2026-12-05 (pokemon_card_pricecharting_id × live
 * pricecharting comps, ratio = comp / own-finish TCG market): 550 mappings
 * land on a foreign line, 340 (62%) ALREADY negative-cached as wrong matches
 * vs 23% of the 16,691 English-line mappings; of the 179 still-live foreign
 * comps 17% sit outside 0.25–4× TCG vs 5% of English ones.
 *
 * Applied per CANDIDATE in extractPriceChartingMatch() (prefer-then-refuse):
 * a foreign hit is skipped for an English one, and the response is refused
 * (`[pricecharting_foreign_language]`) when every otherwise-acceptable hit is
 * foreign. Pure + exported for Jest.
 */
export const PRICECHARTING_FOREIGN_CONSOLE = /\b(?:japanese|korean|chinese|thai|indonesian)\b/i;

export function priceChartingConsoleIsForeignLanguage(consoleName: string | null): boolean {
  return PRICECHARTING_FOREIGN_CONSOLE.test(consoleName ?? "");
}

/**
 * Words that carry no identity in a Pokémon TCG product name — they appear in
 * so many names that an overlap on one of them is not evidence of a match.
 */
const NAME_NOISE_TOKENS = new Set([
  "pokemon",
  "card",
  "holo",
  "reverse",
  "foil",
  "rare",
  "common",
  "uncommon",
  "promo",
  "non",
]);

/**
 * Split a product/card name into comparable tokens: lowercased, split on any
 * non-letter/non-digit (so "Farfetch'd", "Charizard-GX" and "Mr. Mime" survive
 * intact), minus tokens under 3 characters and the TCG noise words above.
 *
 * Unicode-aware on purpose — a plain /[^a-z0-9]+/ split would shred accented
 * names ("Flabébé" -> "flab", "b").
 *
 * Pure + exported for Jest.
 */
export function nameTokens(name: string | null): string[] {
  if (!name) return [];
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3 && !NAME_NOISE_TOKENS.has(t));
}

/**
 * The minimum bar a top-1 search hit must clear: at least ONE meaningful token
 * of the name we searched for also appears in the matched product-name.
 *
 * The shared token must contain a letter when the search name has any
 * letter-bearing token (2026-11-01) — a collector number alone is not identity.
 *
 * Deliberately one token, not a ratio — PriceCharting's product-names carry
 * their own tagging ("Judge [Professor Program] #BW100") and ours carry
 * TCGplayer's, so requiring agreement on most tokens would refuse correct
 * matches. One shared identity token is what separates "Charizard" ->
 * "Charizard #4" from "Charizard" -> "Bulbasaur #1", which is the failure this
 * exists for: the top-1 hit was previously accepted unconditionally, and a
 * wrong id is cached permanently (resolve-once mapping table).
 *
 * Returns true (no refusal) when the search name has no meaningful tokens —
 * absence of a signal is not evidence of a bad match, the same convention as
 * consoleNameMatchesCardSet / cardNumberMatchesProductName.
 *
 * Pure + exported for Jest.
 */
export function nameTokensOverlap(
  searchName: string | null,
  productName: string | null,
): boolean {
  const wanted = nameTokens(searchName);
  if (wanted.length === 0) return true;
  // A shared token must carry a letter whenever the search name has one: our
  // names embed the collector number ("Aarune - 139/103"), so an all-digit
  // token let a different card with the same number through ("Flannery #139").
  // Measured 2026-11-01: 52 live mappings overlapped on digits alone, nearly
  // all wrong. A digits-only search name keeps the old any-token bar.
  const lettered = wanted.filter((t) => /\p{L}/u.test(t));
  const need = lettered.length > 0 ? lettered : wanted;
  const got = new Set(nameTokens(productName));
  return need.some((t) => got.has(t));
}

/**
 * What the matcher knows about the catalog card it is resolving, so it can
 * choose the right PRINTING among the search hits (data-audit PR 8,
 * 2026-10-11). Every field comes straight off the pokemon_card_images row.
 */
export type PriceChartingMatchTarget = {
  /** Our FULL card name, qualifiers included ("Mienshao (Master Ball Pattern)"). */
  cardName: string | null;
  cardSet: string | null;
  cardNumber: string | null;
  /**
   * Sealed product = blank card_number AND blank rarity — the catalog's
   * measured discriminator (20261003020000). A blank-number row WITH a rarity
   * (unnumbered energy, Blue Border promo, deck card) is a single.
   */
  sealed: boolean;
};

/** True for a sealed product per the catalog discriminator. Pure + exported. */
export function isSealedForPriceCharting(
  cardNumber: string | null | undefined,
  rarity: string | null | undefined,
): boolean {
  return !(cardNumber ?? "").trim() && !(rarity ?? "").trim();
}

/**
 * PriceCharting's bracketed variant tags, each with the pattern that marks OUR
 * card (name + set, lowercased) as that variant. A product carrying `[<tag>`
 * that our card does not carry is a different printing: "Pikachu [Reverse
 * Holo] #25" is not the regular Pikachu #25. The SQL twin is rule C2 of
 * 20261079000000 (same list; measured 100% / 90% strict precision on prod).
 */
export const PRICECHARTING_VARIANT_TAGS: ReadonlyArray<{ tag: string; ours: RegExp }> = [
  { tag: "reverse holo", ours: /reverse/ },
  { tag: "1st edition", ours: /1st edition|first edition/ },
  { tag: "staff", ours: /staff/ },
  { tag: "stamped", ours: /stamp/ },
  { tag: "jumbo", ours: /jumbo/ },
  { tag: "league", ours: /league/ },
  { tag: "championship", ours: /championship|worlds|world/ },
  { tag: "prize pack", ours: /prize pack/ },
  { tag: "cosmos holo", ours: /cosmos/ },
  { tag: "prerelease", ours: /prerelease/ },
  { tag: "shadowless", ours: /shadowless/ },
  { tag: "master ball", ours: /master ball/ },
  { tag: "poke ball", ours: /poke ball|pokeball/ },
];

/**
 * The reverse direction (rule C1n of 20261079000000): OUR card is one of these
 * special printings and the product must say so too. The query strips our
 * qualifiers (stripNameQualifiers), so a "Mienshao (Master Ball Pattern)"
 * search returns the regular Mienshao first — measured 100% wrong on prod.
 */
export type PriceChartingRequiredMarker = {
  /** Pattern that marks OUR card as the special printing. */
  ours: RegExp;
  /** Pattern the product-name must then carry. */
  product: RegExp;
  /** What `ours` is tested against: our card NAME (default) or our card SET. */
  scope?: "name" | "set";
  /** Our card names this pattern matches are exempt (the printing only exists in that form). */
  exempt?: RegExp;
};

export const PRICECHARTING_REQUIRED_MARKERS: ReadonlyArray<PriceChartingRequiredMarker> = [
  { ours: /staff/i, product: /staff/i },
  { ours: /master ball pattern/i, product: /master ball/i },
  { ours: /poke ?ball pattern/i, product: /poke ?ball/i },
  // 2026-11-01, measured on prod's live mappings: a code card matched to a
  // product without "code card" (85, median 27× TCG — the product it unlocks),
  // and a Pokémon Center exclusive matched to the plain printing (median 0.23×
  // TCG, vs 0.98× when the product says so). Prerelease / stamp / non-holo
  // were measured too and NOT added: the products missing them sit at ~1× TCG,
  // i.e. PriceCharting just names those printings differently.
  { ours: /\bcode card\b/i, product: /\bcode card\b/i },
  { ours: /pok[eé]mon center/i, product: /pok[eé]mon center/i },
  // 2026-12-05 (outlier-condition-gap), re-measured on prod over ALL mappings
  // incl. negative-cached ones (their matched_name is kept as an audit trail,
  // so "already negative-cached" = already judged a wrong match), English
  // console lines only, ratio = live comp / own-finish TCG market.
  // "missing" = our marker, product lacks it; "present" = product has it.
  //   cosmos       missing 281 maps, 50% neg-cached, 23% of 139 live comps
  //                outside 0.25–4× (p25 0.33); present 70 maps, 1% neg-cached,
  //                6% outside (p25 0.70). Reverses the 2026-11-01 "~1×" call,
  //                which saw only the then-live mappings (e.g. Cosmos Hop's
  //                Snorlax: $59.55 TCG vs the regular printing's $1.62).
  //   cracked ice  missing 76 maps, 68% neg-cached, median 0.53×; present 20,
  //                0% neg-cached, median 0.76×. EXEMPT HGSS10 / HGSS11 (Latias
  //                / Latios exist ONLY as cracked ice; PriceCharting names them
  //                plainly — "Latios #HGSS11").
  //   eb games / gamestop  (one marker: EB Games is GameStop's AU/NZ brand
  //                and PriceCharting labels GameStop exclusives "[EB Games]")
  //                missing 23 maps, median 0.12×, 6 of 10 live outside;
  //                present median 0.45×, 0 of 7 outside.
  //   toys r us    missing 9 maps, 78% neg-cached; present 8 maps, 0%, median
  //                1.08×. PriceCharting writes "[ToysRUs]".
  //   library      missing 5 maps, 4 of 4 live comps ~0.00× (Library Dreepy /
  //                Drakloak / Dragapult); no product carries it.
  //   build-a-bear missing 9 maps, median 0.25×; present 1 at 1.20×.
  //   great ball league / (GYM)  missing 14 maps, 71% neg-cached, median 0.06×.
  //   prize pack (our SET "Prize Pack Series Cards")  missing 48 maps, median
  //                0.35×, 12 of 26 live outside; present 348 maps, median
  //                1.00×, 12 of 269 outside.
  // Measured and NOT added (no clear evidence the missing-marker match is the
  // wrong printing, or too few rows to tell): stamp (missing median 1.00×,
  // 97 maps — Battle Academy "#N Pikachu Stamped" products sit at ~1×; the
  // Destined Rivals Zapdos 0.02× is real but the minority), prerelease (0.99×),
  // non-holo (0.90×), general mills (0.66×, 1 of 16 outside), target (0.69×),
  // holiday calendar (1.09×), illustration contest (1.28×), metal card,
  // peelable, 20th anniversary, "what's your favorite" (all ~1× or n <= 6),
  // championship (missing 62% neg-cached but present 47% — not separable),
  // league promo (0.71×; correct plain-named products exist, e.g. Pikachu
  // #XY202), placement (n = 7), winner (missing 0.36× vs present 0.55×),
  // line / sparkle holo / water web / snowflake (median 0.47×, but no
  // PriceCharting product ever names them — requiring it would refuse every
  // such card), glossy, fossil museum, gold bordered, box topper (n <= 1
  // live comp each).
  { ours: /cosmos/i, product: /cosmos/i },
  { ours: /cracked ice/i, product: /cracked ice/i, exempt: /\bhgss1[01]\b/i },
  { ours: /\beb games\b|\bgamestop\b/i, product: /\beb games\b|\bgamestop\b/i },
  { ours: /toys ?r ?us/i, product: /toys ?r ?us/i },
  { ours: /\blibrary\b/i, product: /\blibrary\b/i },
  { ours: /build-a-bear/i, product: /build-a-bear/i },
  { ours: /great ball league|\(gym\)/i, product: /great ball|league|\bgym\b/i },
  { ours: /prize pack/i, product: /prize pack/i, scope: "set" },
];

/**
 * True when a product-name is the same PRINTING as our single as far as the
 * variant tags can tell: it carries no bracketed tag our card lacks (C2) and
 * it carries every special-printing marker our card has (C1n). Pure + exported.
 */
export function productPrintingMatchesCard(
  productName: string | null,
  cardName: string | null,
  cardSet: string | null,
): boolean {
  const product = (productName ?? "").toLowerCase();
  const ours = `${cardName ?? ""} ${cardSet ?? ""}`.toLowerCase();
  const bracket = product.indexOf("[");
  if (bracket >= 0) {
    const tagged = product.slice(bracket);
    for (const { tag, ours: ourPat } of PRICECHARTING_VARIANT_TAGS) {
      if (tagged.includes(tag) && !ourPat.test(ours)) return false;
    }
  }
  for (const m of PRICECHARTING_REQUIRED_MARKERS) {
    const subject = m.scope === "set" ? (cardSet ?? "") : (cardName ?? "");
    if (!m.ours.test(subject)) continue;
    if (m.exempt?.test(cardName ?? "")) continue;
    if (!m.product.test(productName ?? "")) return false;
  }
  return true;
}

/**
 * The scope of a SEALED product name: is it a multi-unit lot (case / display /
 * set of N / bundle of N) and is it a code card. A sealed match must agree on
 * both — a Booster Box Case is not a Booster Box, and a code card is not the
 * product it unlocks. Pure + exported for Jest.
 *
 * The cleanup's rule B (20261079000000) is the measured, slightly NARROWER
 * one-off selection (its "unit matched a lot" leg does not count "bundle of N"
 * on the product side); this matcher check is the symmetric statement of the
 * same rule, which is the right shape for choosing among candidates.
 */
export function sealedScope(name: string | null): { multi: boolean; codeCard: boolean } {
  const n = name ?? "";
  return {
    multi: /\b(case|display|displays)\b/i.test(n) || /set of \d+/i.test(n) ||
      /\bbundle of \d+/i.test(n),
    codeCard: /\bcode card\b/i.test(n),
  };
}

/** A product-name carrying a collector number `#N` is a card, not a product. */
function productIsCard(productName: string | null): boolean {
  return /#[A-Za-z]*\d/.test(productName ?? "");
}

type Candidate = { row: Record<string, unknown>; id: string; name: string; consoleName: string | null };

/** Why the matcher refused a search response. Logged with a `[pricecharting_<reason>]` tag. */
export type PriceChartingRefusal =
  | "no_number_match"
  | "no_printing_match"
  | "no_scope_match"
  | "foreign_language";

/**
 * Choose a candidate among the search hits that already passed the game guard
 * and the token-overlap bar (the bars are applied BEFORE this, to every
 * candidate, and are never relaxed here). Returns the indices of the eligible
 * candidates in rank order — the first is the pick, the rest feed the
 * low-confidence test — or a refusal. Pure + exported for Jest.
 *
 * SINGLES
 *   * eligible = printing matches (productPrintingMatchesCard: no variant tag
 *     we lack, every special marker we carry);
 *   * when our card has a number AND at least one candidate carries a `#N`,
 *     eligible must ALSO match that number (cardNumbersEquivalent). If no
 *     candidate's number matches -> refuse `no_number_match`; if some do but
 *     none is the right printing -> refuse `no_printing_match`;
 *   * when either side has no number (our card is numberless, or no candidate
 *     carries one) the number is not judged — today's top-1 behaviour, except
 *     that a wrong-printing hit is skipped for the next one (and refused,
 *     `no_printing_match`, when every hit is the wrong printing — the
 *     matcher must not create what the 20261079000000 cleanup deletes).
 * SEALED
 *   * a candidate with a `#N` is a card -> never eligible;
 *   * eligible = sealedScope agrees on multi-unit AND code card;
 *   * none eligible -> refuse `no_scope_match`.
 */
export function selectPriceChartingCandidates(
  productNames: ReadonlyArray<string | null>,
  target: PriceChartingMatchTarget,
): { eligible: number[] } | { refusal: PriceChartingRefusal } {
  const idx = productNames.map((_, i) => i);

  if (target.sealed) {
    const ours = sealedScope(target.cardName);
    const eligible = idx.filter((i) => {
      const name = productNames[i];
      if (productIsCard(name)) return false;
      const theirs = sealedScope(name);
      return theirs.multi === ours.multi && theirs.codeCard === ours.codeCard;
    });
    return eligible.length ? { eligible } : { refusal: "no_scope_match" };
  }

  const printingOk = (i: number) =>
    productPrintingMatchesCard(productNames[i], target.cardName, target.cardSet);
  const ourNumber = primaryCardNumber(target.cardNumber);
  const anyNumbered = idx.some((i) => extractPriceChartingCardNumber(productNames[i]) != null);

  if (ourNumber && anyNumbered) {
    const numberOk = idx.filter((i) => {
      const n = extractPriceChartingCardNumber(productNames[i]);
      return n != null && cardNumbersEquivalent(n, ourNumber);
    });
    if (numberOk.length === 0) return { refusal: "no_number_match" };
    const eligible = numberOk.filter(printingOk);
    return eligible.length ? { eligible } : { refusal: "no_printing_match" };
  }

  const eligible = idx.filter(printingOk);
  return eligible.length ? { eligible } : { refusal: "no_printing_match" };
}

/**
 * Pull the best match out of a /api/products response envelope.
 * Pure + exported for Jest. Returns null rather than guessing when the shape is
 * unrecognized or the top hit carries no usable id — the mapping table records
 * that as "searched, no match" and we never search the card again.
 *
 * Bars (unchanged by PR 8, and never loosened by the selection below):
 *   * When `expectedGame` is supplied (the production caller always does), the
 *     TOP hit's console-name must belong to that game (priceChartingGameMatches)
 *     — otherwise null, logged as `[pricecharting_wrong_game_match]`.
 *   * When `searchName` is supplied, the TOP hit must also clear
 *     nameTokensOverlap() — otherwise null, `[pricecharting_no_token_overlap]`.
 *   Both stay TOP-1 refusals exactly as before: a response whose best hit is a
 *   wrong-game or no-overlap product is refused outright, never rescued by a
 *   lower-ranked hit. Every candidate considered below must ALSO clear both.
 *
 * Selection (data-audit PR 8, 2026-10-11): when `target` is supplied (the
 * production caller always does) the pick is no longer blindly the top hit.
 * The query strips our qualifiers and omits the number, so every printing in a
 * set shares one response and the top hit was the same product for all of them
 * (the regular card for its Full Art, its Master Ball Pattern, its Trainer
 * Gallery twin; the single box for its case). selectPriceChartingCandidates()
 * prefers the right printing and REFUSES (null, logged as
 * `[pricecharting_<refusal>]`) when the response does not contain it — the
 * caller negative-caches a refusal like any no-match. Without `target` the
 * extractor keeps the old top-1 behaviour (raw-envelope callers / tests).
 * Before the selection, foreign-language console lines are dropped from the
 * candidates (priceChartingConsoleIsForeignLanguage, 2026-12-05) — refused as
 * `[pricecharting_foreign_language]` when nothing English is left.
 *
 * `lowConfidence` is computed over the ELIGIBLE candidates (the pick and the
 * next eligible one), so it keeps meaning "the chosen product is
 * indistinguishable by name from another acceptable product" — a coin flip
 * between two catalogue entries of the same card — rather than comparing
 * against hits the selection already ruled out. Without `target` it is the old
 * top-two test.
 *
 * `loosePriceCents` is read off the CHOSEN product's row (the search response
 * carries `loose-price` per product); null there makes the caller fall back to
 * the /api/product fetch, so a missing inline price costs a call, never a value.
 */
export function extractPriceChartingMatch(
  body: unknown,
  searchName?: string | null,
  expectedGame?: PriceChartingGame,
  target?: PriceChartingMatchTarget,
): PriceChartingMatch | null {
  const root = asRecord(body);
  if (!root) return null;
  const raw = root.products ?? root.data ?? root.results;
  if (!Array.isArray(raw)) return null;

  const candidates: Candidate[] = raw
    .map(asRecord)
    .filter((r): r is Record<string, unknown> => r != null)
    .map((row) => {
      const id = row["id"];
      const nameRaw = row["product-name"];
      const consoleRaw = row["console-name"];
      return {
        row,
        id: typeof id === "string" || typeof id === "number" ? String(id).trim() : "",
        name: typeof nameRaw === "string" ? nameRaw.trim() : "",
        consoleName: typeof consoleRaw === "string" && consoleRaw.trim() ? consoleRaw.trim() : null,
      };
    });
  if (candidates.length === 0) return null;

  const top = candidates[0];
  if (!top.id) return null;

  // Game guard FIRST: the token-overlap bar below cannot catch a wrong game —
  // a card named "Pikachu" overlaps a Pikachu comic or DS game. Refusing
  // returns null, which the caller records as the negative cache (row + NULL
  // id), exactly like a token-overlap refusal; the card falls to Browse.
  if (expectedGame != null && !priceChartingGameMatches(top.consoleName, expectedGame)) {
    console.log("[pricecharting_wrong_game_match]", JSON.stringify({
      searched: searchName ?? null,
      expected_game: expectedGame,
      matched: top.name,
      console_name: top.consoleName,
      rejected_id: top.id,
    }));
    return null;
  }

  if (searchName != null && !nameTokensOverlap(searchName, top.name)) {
    console.log("[pricecharting_no_token_overlap]", JSON.stringify({
      searched: searchName,
      matched: top.name,
      rejected_id: top.id,
    }));
    return null;
  }

  if (!target) {
    const names = candidates.map((c) => c.name).filter((n) => n !== "");
    return {
      id: top.id,
      name: top.name,
      consoleName: top.consoleName,
      lowConfidence: searchMatchIsLowConfidence(names),
      // The search response already includes loose-price — extract it here so
      // the caller can skip the second /api/product fetch on first pass.
      loosePriceCents: extractLoosePriceCents(top.row),
    };
  }

  // Every candidate must clear the same two bars the top hit just cleared.
  const pool = candidates.filter((c) =>
    c.id !== "" &&
    (expectedGame == null || priceChartingGameMatches(c.consoleName, expectedGame)) &&
    (searchName == null || nameTokensOverlap(searchName, c.name))
  );
  // Foreign-language lines (2026-12-05): prefer an English candidate; refuse
  // when every otherwise-acceptable candidate is foreign. An empty pool is
  // left to the selection below (its existing refusal).
  const english = pool.filter((c) => !priceChartingConsoleIsForeignLanguage(c.consoleName));
  if (pool.length > 0 && english.length === 0) {
    console.log("[pricecharting_foreign_language]", JSON.stringify({
      searched: searchName ?? null,
      card_name: target.cardName,
      card_number: target.cardNumber,
      candidates: pool.slice(0, 5).map((c) => `${c.name} (${c.consoleName ?? ""})`),
      top_id: top.id,
    }));
    return null;
  }
  const picked = selectPriceChartingCandidates(english.map((c) => c.name), target);
  if ("refusal" in picked) {
    console.log(`[pricecharting_${picked.refusal}]`, JSON.stringify({
      searched: searchName ?? null,
      card_name: target.cardName,
      card_number: target.cardNumber,
      sealed: target.sealed,
      candidates: pool.slice(0, 5).map((c) => c.name),
      top_id: top.id,
    }));
    return null;
  }

  const chosen = english[picked.eligible[0]];
  return {
    id: chosen.id,
    name: chosen.name,
    consoleName: chosen.consoleName,
    lowConfidence: searchMatchIsLowConfidence(
      picked.eligible.slice(0, 2).map((i) => english[i].name),
    ),
    loosePriceCents: extractLoosePriceCents(chosen.row),
  };
}

/**
 * Extracts the collector number after '#' from a PriceCharting product-name.
 *
 * "Shining Charizard #107"        → "107"
 * "Judge [Professor Program] #BW100" → "bw100"
 * "Crobat BREAK #XY-P"            → null  (PR 8: a '#' token with no digit is
 *                                         PriceCharting's "promo, number not
 *                                         recorded" placeholder — no signal,
 *                                         not a mismatch)
 * Returns null when no '#N' pattern with a digit is present or the input is
 * empty. Result is lowercased so callers can compare against a normalised
 * catalog value. The SQL twin in 20261079000000 uses the same pattern.
 *
 * Pure + exported for Jest.
 */
export function extractPriceChartingCardNumber(productName: string | null): string | null {
  if (!productName) return null;
  const m = productName.match(/#([A-Za-z]*\d[A-Za-z0-9]*)/);
  if (!m) return null;
  return m[1].toLowerCase();
}

/**
 * Collector-number prefixes that are OPTIONAL when comparing our card_number to
 * PriceCharting's `#N`: promo-series prefixes one side prints and the other
 * drops ("XY39" vs "#39", "SWSH020" vs "#20", "SWS020" vs "#SWSH20").
 *
 * Deliberately ABSENT: the gallery / sub-set prefixes — TG (Trainer Gallery),
 * GG (Galarian Gallery), RC (Radiant Collection), H (Aquapolis/Skyridge holo
 * series), and bare SV. Those number a DIFFERENT card than the bare main-set
 * number ("TG04" is not "#26", and in this catalog a bare "SV" prefix is only
 * ever the Hidden/Shining Fates Shiny Vault — "SV49/SV94" is not "#49"), so they
 * must match on BOTH sides. Scarlet & Violet promos carry "SVP", which is here.
 * The SQL twin in 20261079000000 (rule A) uses this exact list.
 */
export const OPTIONAL_CARD_NUMBER_PREFIXES: ReadonlySet<string> = new Set([
  "xy",
  "sm",
  "swsh",
  "sws",
  "svp",
  "bw",
  "dp",
  "hgss",
  "np",
]);

/** `<letters><digits><letters>`, lowercased — the shape both sides normally take. */
const CARD_NUMBER_PARTS = /^([a-z]*)(\d+)([a-z]*)$/;

/**
 * True when two collector numbers name the same printing after normalization:
 *   * the digit runs are equal once leading zeros are stripped ("004" == "4",
 *     "H03" == "H3", "TG04" == "TG4");
 *   * the letter suffixes are equal ("039a" == "39a", "39a" != "39");
 *   * the letter prefixes are equal, OR both are blank-or-optional
 *     (OPTIONAL_CARD_NUMBER_PREFIXES: "XY39" == "39", "SWS020" == "SWSH20"),
 *     so a gallery prefix still never matches a bare number ("TG04" != "26",
 *     and "TG04" != "4").
 * Anything not of the `<letters><digits><letters>` shape falls back to exact
 * (lowercased, trimmed) equality — the pre-2026-10-11 behaviour for those.
 *
 * Inputs are the PRIMARY part only (before any "/"). Pure + exported for Jest.
 */
export function cardNumbersEquivalent(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === y) return true;
  const px = x.match(CARD_NUMBER_PARTS);
  const py = y.match(CARD_NUMBER_PARTS);
  if (!px || !py) return false;
  const digits = (d: string) => d.replace(/^0+(?=\d)/, "");
  if (digits(px[2]) !== digits(py[2])) return false;
  if (px[3] !== py[3]) return false;
  if (px[1] === py[1]) return true;
  const optional = (pre: string) => pre === "" || OPTIONAL_CARD_NUMBER_PREFIXES.has(pre);
  return optional(px[1]) && optional(py[1]);
}

/** The primary part (before the first "/") of a catalog card_number, or null. */
function primaryCardNumber(cardNumber: string | null): string | null {
  const raw = (cardNumber ?? "").trim();
  if (!raw) return null;
  const primary = raw.split("/")[0].trim().toLowerCase();
  return primary || null;
}

/**
 * True when the number embedded in a PriceCharting product-name matches the
 * primary number from our catalog's card_number (cardNumbersEquivalent).
 *
 * "Charizard #4"    vs "4/102"    → match
 * "Pikachu #25"     vs "4/102"    → mismatch
 * "Foo #39a"        vs "039a/185" → match (leading zeros, suffix kept)
 * "Bar #H3"         vs "H03/H32"  → match
 * "Baz #26"         vs "TG04/TG30"→ mismatch (gallery prefix is identity)
 * "Qux #SWSH20"     vs "SWS020"   → match (optional promo prefixes)
 *
 * Returns true (no mismatch) when either side has no number — absence of a
 * '#N' in the product-name, or a blank/null catalog card_number, is not a
 * mismatch signal; the caller records the flag only when both sides speak.
 *
 * Pure + exported for Jest.
 */
export function cardNumberMatchesProductName(
  productName: string | null,
  cardNumber: string | null,
): boolean {
  const pcNum = extractPriceChartingCardNumber(productName);
  if (!pcNum) return true;
  const primary = primaryCardNumber(cardNumber);
  if (!primary) return true;
  return cardNumbersEquivalent(pcNum, primary);
}

/**
 * Pull `loose-price` (ungraded, integer pennies) out of a /api/product response.
 * Pure + exported for Jest.
 *
 * Returns null for a missing key, a non-integer, zero (PriceCharting's "we
 * track this product but have no ungraded value" marker), a negative, or a
 * value past the shared plausibility ceiling. Null means "no value" — the
 * caller falls through to the next source, it is NOT a verified empty.
 */
export function extractLoosePriceCents(body: unknown): number | null {
  const root = asRecord(body);
  if (!root) return null;
  const raw = root["loose-price"];
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n <= 0 || n > MAX_PLAUSIBLE_PRICE_CENTS) return null;
  return n;
}

/**
 * Resolve a catalog card to a PriceCharting product id.
 *
 * Caller passes the ALREADY-STRIPPED name (stripNameQualifiers) plus the set —
 * PriceCharting's own tagging ("[Professor Program]") does not match
 * TCGplayer's ("(National Championships) [Staff]"), so the qualifier text is
 * noise in a full-text query either way.
 *
 * `expectedGame` is the card's game (required, so no caller can forget it): a
 * top hit from any other game is refused. PriceCharting's /api/products takes
 * only `q` — there is no server-side category/console filter (checked against
 * the API documentation, 2026-10-05) — so the guard has to be client-side.
 *
 * `target` (required) is the card being resolved — full name, set, number and
 * sealed-ness — so extractPriceChartingMatch() can choose the right PRINTING
 * among the hits, or refuse when it is absent (data-audit PR 8). The query
 * string itself is unchanged: it still omits the number, so every printing in
 * a set gets the same response and the choice happens client-side.
 *
 * Returns null when the token is unset, the request fails, or nothing matched.
 * Never throws.
 */
export async function searchPriceCharting(
  token: string | null,
  name: string,
  cardSet: string | null,
  expectedGame: PriceChartingGame,
  target: PriceChartingMatchTarget,
): Promise<PriceChartingMatch | null> {
  if (!token) {
    console.warn("[pricecharting] PRICECHARTING_API_KEY unset — search skipped");
    return null;
  }
  const q = [name, cardSet ?? ""].map((s) => s.trim()).filter(Boolean).join(" ");
  if (!q) return null;

  const url = `${PRICE_CHARTING_BASE}/api/products?t=${encodeURIComponent(token)}&q=${
    encodeURIComponent(q)
  }`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    console.error("[pricecharting] search fetch error:", (e as Error).message.slice(0, 120));
    return null;
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[pricecharting] search http_${res.status}:`, text.slice(0, 120));
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    console.error("[pricecharting] search non_json:", text.slice(0, 120));
    return null;
  }

  // Pass the CARD NAME only (not `q`, which appends the set) — the bar is
  // "does the matched product name share an identity token with the card we
  // asked for", and set words rarely appear in a product-name.
  const match = extractPriceChartingMatch(body, name, expectedGame, target);
  if (match?.lowConfidence) {
    // Surfaced for the verification pass the spike calls for — the mapping row
    // also stores the flag, so these are queryable later, not just log noise.
    console.log("[pricecharting_low_confidence_match]", JSON.stringify({
      query: q,
      matched: match.name,
      id: match.id,
    }));
  }
  return match;
}

/**
 * Fetch the ungraded (`loose-price`) value in cents for a PriceCharting id.
 * Returns null when the token is unset, the request fails, or the product has
 * no usable ungraded value. Never throws.
 */
export async function fetchPricechartingLoosePrice(
  token: string | null,
  id: string,
): Promise<number | null> {
  if (!token) {
    console.warn("[pricecharting] PRICECHARTING_API_KEY unset — fetch skipped");
    return null;
  }
  if (!id.trim()) return null;

  const url = `${PRICE_CHARTING_BASE}/api/product?t=${encodeURIComponent(token)}&id=${
    encodeURIComponent(id)
  }`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    console.error("[pricecharting] product fetch error:", (e as Error).message.slice(0, 120));
    return null;
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[pricecharting] product http_${res.status}:`, text.slice(0, 120));
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    console.error("[pricecharting] product non_json:", text.slice(0, 120));
    return null;
  }
  return extractLoosePriceCents(body);
}
