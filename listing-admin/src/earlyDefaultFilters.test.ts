import { describe, expect, it } from "vitest";
import { takeEarlyDefaultFilters } from "./earlyDefaultFilters";

describe("takeEarlyDefaultFilters", () => {
  it("returns null when the inline script never ran", () => {
    window.__earlyDefaultFilters = undefined;
    expect(takeEarlyDefaultFilters()).toBeNull();
  });

  it("returns the promise once, then null (consume-once)", async () => {
    const rows = [{ series: "ME", card_set: "ME05: Pitch Black" }];
    window.__earlyDefaultFilters = Promise.resolve(rows);
    const taken = takeEarlyDefaultFilters();
    expect(taken).not.toBeNull();
    await expect(taken).resolves.toEqual(rows);
    // Second take must not reuse the consumed promise — remounts refetch.
    expect(takeEarlyDefaultFilters()).toBeNull();
  });

  it("ignores non-promise garbage on the global", () => {
    (window as { __earlyDefaultFilters?: unknown }).__earlyDefaultFilters = "nope";
    expect(takeEarlyDefaultFilters()).toBeNull();
  });
});
