import { describe, expect, it } from "vitest";
import { countFilters, filterChips, NO_FILTERS, type FilterSection } from "./FilterSheet";
import { readFilters, writeFilters } from "./filterParams";

const ALL: FilterSection[] = ["series", "cardSet", "boxType", "rarity", "cardNumber", "owned", "trend"];

describe("filters in the URL", () => {
  it("round-trips every filter and leaves other params alone", () => {
    const f = {
      ...NO_FILTERS,
      show: "cards" as const,
      series: "sv",
      cardSet: "Base Set (Shadowless)",
      rarity: ["Illustration Rare", "Ultra Rare"],
      cardNumber: "102/88",
      owned: "missing" as const,
      trend: "up" as const,
    };
    const p = writeFilters(new URLSearchParams("sort=price_high&rarity=Old"), f);
    expect(p.get("sort")).toBe("price_high");
    expect(readFilters(p, "cards")).toEqual(f);
  });

  it("writes nothing for filters that are off", () => {
    expect(writeFilters(new URLSearchParams("set=Jungle&owned=have"), NO_FILTERS).toString()).toBe("");
  });

  it("ignores values it does not know", () => {
    const f = readFilters(new URLSearchParams("type=crate&owned=maybe&trend=sideways"), "boxes");
    expect(f).toEqual({ ...NO_FILTERS, show: "boxes" });
  });
});

describe("filter chips", () => {
  it("counts and lists only what applies to what is shown", () => {
    const f = { ...NO_FILTERS, show: "boxes" as const, rarity: ["Common"], boxType: "booster_box" as const };
    expect(countFilters(f, ALL)).toBe(1);
    expect(filterChips(f, ALL).map((c) => c.label)).toEqual(["Booster boxes"]);
    expect(countFilters({ ...f, show: "cards" }, ALL)).toBe(1);
  });

  it("removes one rarity at a time", () => {
    const f = { ...NO_FILTERS, show: "cards" as const, rarity: ["Common", "Rare"] };
    expect(filterChips(f, ALL)[0].next.rarity).toEqual(["Rare"]);
  });
});
