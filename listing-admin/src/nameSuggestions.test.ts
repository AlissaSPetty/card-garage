import { describe, expect, it } from "vitest";
import {
  EMPTY_NAME_SUGGESTIONS,
  formatNameSuggestion,
  groupNameSuggestions,
  nameSuggestionsEligible,
  NAME_SUGGESTION_MIN_LENGTH,
  NAME_SUGGESTION_PER_KIND,
  sectionHasMore,
} from "./nameSuggestions";

describe("formatNameSuggestion", () => {
  it("formats as 'Name (N)'", () => {
    expect(formatNameSuggestion("Pikachu ex", 19)).toBe("Pikachu ex (19)");
  });

  it("still shows a zero count rather than omitting it", () => {
    expect(formatNameSuggestion("Mewtwo", 0)).toBe("Mewtwo (0)");
  });
});

describe("nameSuggestionsEligible", () => {
  it(`requires at least ${NAME_SUGGESTION_MIN_LENGTH} trimmed characters`, () => {
    expect(nameSuggestionsEligible("")).toBe(false);
    expect(nameSuggestionsEligible("p")).toBe(false);
    expect(nameSuggestionsEligible("pi")).toBe(false);
    expect(nameSuggestionsEligible("pik")).toBe(true);
    expect(nameSuggestionsEligible("pikachu")).toBe(true);
  });

  it("trims before measuring, so padding alone can't cross the gate", () => {
    expect(nameSuggestionsEligible("  pi  ")).toBe(false);
    expect(nameSuggestionsEligible("  pik  ")).toBe(true);
  });
});

describe("groupNameSuggestions", () => {
  const row = (kind: "card" | "sealed", name: string, total: number, match_kind: "phrase" | "prefix" | "fuzzy" | "alias" = "prefix") => ({
    kind,
    display_name: name,
    card_count: 1,
    match_kind,
    kind_total: total,
  });

  it("splits the flat RPC rows into cards and sealed, keeping order and totals", () => {
    const g = groupNameSuggestions([
      row("card", "Charizard", 22),
      row("card", "Charizard ex", 22),
      row("sealed", "Charizard ex Premium Collection", 37, "fuzzy"),
    ]);
    expect(g.cards.map((r) => r.display_name)).toEqual(["Charizard", "Charizard ex"]);
    expect(g.sealed).toEqual([{ display_name: "Charizard ex Premium Collection", card_count: 1, match_kind: "fuzzy" }]);
    expect(g.cardsTotal).toBe(22);
    expect(g.sealedTotal).toBe(37);
  });

  it("passes the phrase stage through unchanged", () => {
    const g = groupNameSuggestions([row("sealed", "Delta Reign Booster Bundle", 42, "phrase")]);
    expect(g.sealed).toEqual([{ display_name: "Delta Reign Booster Bundle", card_count: 1, match_kind: "phrase" }]);
    expect(g.sealedTotal).toBe(42);
    expect(g.cards).toEqual([]);
  });

  it("returns empty sections for no rows", () => {
    expect(groupNameSuggestions([])).toEqual(EMPTY_NAME_SUGGESTIONS);
  });
});

describe("sectionHasMore", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ display_name: `N${i}`, card_count: 1, match_kind: "prefix" as const }));

  it(`is true only when a section has more than ${NAME_SUGGESTION_PER_KIND} matches`, () => {
    expect(sectionHasMore(rows(5), 5)).toBe(false);
    expect(sectionHasMore(rows(3), 3)).toBe(false);
    expect(sectionHasMore(rows(5), 6)).toBe(true);
    expect(sectionHasMore(rows(5), 137)).toBe(true);
  });
});
