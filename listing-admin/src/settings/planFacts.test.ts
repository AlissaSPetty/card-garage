import { describe, expect, it } from "vitest";
import { FREE_FACTS, PRO_FACTS } from "./planFacts";

describe("plan facts", () => {
  it("states the free plan the server enforces", () => {
    expect(FREE_FACTS.at(-1)).toEqual({
      title: "5 binders",
      sub: "1 can be private, with 1 other person in each",
    });
    expect(FREE_FACTS.map((f) => f.title).join(" ")).not.toMatch(/alert|chart/i);
  });

  it("states the paid caps", () => {
    const titles = PRO_FACTS.map((f) => f.title);
    expect(titles).toContain("25 price alerts");
    expect(titles).toContain("10 binders");
    expect(JSON.stringify(PRO_FACTS)).not.toMatch(/unlimited/i);
  });
});
