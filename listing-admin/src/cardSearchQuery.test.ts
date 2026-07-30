import { describe, expect, it } from "vitest";

import {
  describeCardSearch,
  hasNumberTerm,
  parseCardSearchQuery,
} from "./cardSearchQuery";

describe("parseCardSearchQuery", () => {
  it("splits a name and a full collector number", () => {
    expect(parseCardSearchQuery("Charizard 199/165")).toMatchObject({
      name: "Charizard",
      number: 199,
      setTotal: 165,
      numberText: null,
    });
  });

  it("accepts a bare collector number with no name", () => {
    expect(parseCardSearchQuery("199/165")).toMatchObject({
      name: "",
      number: 199,
      setTotal: 165,
    });
  });

  it("reads a trailing bare number as the collector number", () => {
    expect(parseCardSearchQuery("charizard 4")).toMatchObject({
      name: "charizard",
      number: 4,
      setTotal: null,
    });
  });

  it("accepts a # prefix", () => {
    expect(parseCardSearchQuery("Pikachu #58")).toMatchObject({ name: "Pikachu", number: 58 });
    expect(parseCardSearchQuery("#58")).toMatchObject({ name: "", number: 58 });
  });

  it("tolerates spaces around the slash", () => {
    expect(parseCardSearchQuery("Mew 25 / 25")).toMatchObject({ number: 25, setTotal: 25 });
  });

  it("keeps letter-prefixed numbers as text — TG12 is not card 12", () => {
    expect(parseCardSearchQuery("Rayquaza TG12/TG30")).toMatchObject({
      name: "Rayquaza",
      number: null,
      setTotal: null,
      numberText: "TG12/TG30",
    });
    expect(parseCardSearchQuery("Zacian SWSH284")).toMatchObject({
      name: "Zacian",
      numberText: "SWSH284",
    });
  });

  it("leaves a plain name untouched", () => {
    const p = parseCardSearchQuery("Charizard ex");
    expect(p).toMatchObject({ name: "Charizard ex", number: null, numberText: null });
    expect(hasNumberTerm(p)).toBe(false);
  });

  it("does not split digits that are part of a word", () => {
    // "Porygon2" is one token: no boundary, so nothing is extracted.
    expect(parseCardSearchQuery("Porygon2")).toMatchObject({
      name: "Porygon2",
      number: null,
      numberText: null,
    });
  });

  it("takes the LAST standalone number when a query has several", () => {
    // Name-then-number is how a card reads; a leading number is likelier to
    // belong to the name.
    expect(parseCardSearchQuery("2 Charizard 4")).toMatchObject({
      name: "2 Charizard",
      number: 4,
    });
  });

  it("prefers slash form over a bare number elsewhere in the query", () => {
    expect(parseCardSearchQuery("Charizard 199/165 holo")).toMatchObject({
      name: "Charizard holo",
      number: 199,
      setTotal: 165,
    });
  });

  it("collapses whitespace and handles empty input", () => {
    expect(parseCardSearchQuery("   Mew   ex  ")).toMatchObject({ name: "Mew ex" });
    expect(parseCardSearchQuery("")).toMatchObject({ name: "", number: null, raw: "" });
    expect(parseCardSearchQuery("   ")).toMatchObject({ name: "", raw: "" });
  });
});

describe("describeCardSearch", () => {
  it("says nothing when there is no number term to explain", () => {
    expect(describeCardSearch(parseCardSearchQuery("Charizard"))).toBeNull();
    expect(describeCardSearch(parseCardSearchQuery(""))).toBeNull();
  });

  it("echoes the parsed name and number back to the user", () => {
    expect(describeCardSearch(parseCardSearchQuery("Charizard 199/165"))).toBe(
      "Searching “Charizard”, card 199/165",
    );
    expect(describeCardSearch(parseCardSearchQuery("199/165"))).toBe("Searching card 199/165");
    expect(describeCardSearch(parseCardSearchQuery("Pikachu 58"))).toBe(
      "Searching “Pikachu”, card #58",
    );
    expect(describeCardSearch(parseCardSearchQuery("Zacian SWSH284"))).toBe(
      "Searching “Zacian”, card SWSH284",
    );
  });
});
