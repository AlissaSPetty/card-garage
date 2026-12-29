import { describe, expect, it } from "vitest";
import { boxDisplayName, setDisplayName, setKind } from "./setKinds";

describe("setKind", () => {
  it.each([
    ["ME05: Pitch Black", "main", "me", "main"],
    ["SWSH12: Silver Tempest", "main", "swsh", "main"],
    ["SM - Team Up", "main", "sm", "main"],
    ["XY Base Set", "main", "xy", "main"],
    ["Jungle", "main", "base", "main"],
    ["SV: Prismatic Evolutions", "main", "sv", "special"],
    ["Celebrations", "main", "swsh", "special"],
    ["SWSH12: Silver Tempest Trainer Gallery", "main", "swsh", "special"],
    ["Legendary Treasures: Radiant Collection", "main", "bw", "special"],
    ["Battle Academy 2024", "secondary", "battle-academy", "special"],
    ["ME: Mega Evolution Promo", "main", "me", "promos"],
    ["SM Promos", "main", "sm", "promos"],
    ["McDonald's Promos 2024", "secondary", "mc", "promos"],
    ["POP Series 9", "secondary", "pop-series", "promos"],
  ] as const)("%s is %s", (name, tier, group, kind) => {
    expect(setKind(name, tier, group)).toBe(kind);
  });

  it("puts a numbered set with no series yet in Main", () => {
    expect(setKind("ME06: Delta Reign", null, "")).toBe("main");
  });
});

describe("names", () => {
  it("drops the set code", () => {
    expect(setDisplayName("ME05: Pitch Black")).toBe("Pitch Black");
    expect(setDisplayName("SM - Team Up")).toBe("Team Up");
    expect(setDisplayName("Base Set")).toBe("Base Set");
  });

  it("drops the set name from a box, but never the whole name", () => {
    expect(boxDisplayName("Delta Reign Booster Box", "ME06: Delta Reign")).toBe("Booster Box");
    expect(boxDisplayName("Mega Charizard Tin", "ME06: Delta Reign")).toBe("Mega Charizard Tin");
    expect(boxDisplayName("Rumble", "Rumble")).toBe("Rumble");
  });
});
