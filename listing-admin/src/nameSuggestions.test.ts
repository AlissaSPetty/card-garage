import { describe, expect, it } from "vitest";
import { formatNameSuggestion, nameSuggestionsEligible, NAME_SUGGESTION_MIN_LENGTH } from "./nameSuggestions";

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
