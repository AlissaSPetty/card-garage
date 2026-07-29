import { describe, expect, it, afterEach } from "vitest";
import { hasAppHistory } from "./navBack";

function setHistoryState(state: unknown) {
  window.history.replaceState(state, "");
}

afterEach(() => {
  setHistoryState(null);
});

describe("hasAppHistory", () => {
  it("is false on a direct arrival (idx 0)", () => {
    setHistoryState({ idx: 0 });
    expect(hasAppHistory()).toBe(false);
  });

  it("is true after an in-app push (idx > 0)", () => {
    setHistoryState({ idx: 3 });
    expect(hasAppHistory()).toBe(true);
  });

  it("is false when the router has not stamped an idx", () => {
    setHistoryState(null);
    expect(hasAppHistory()).toBe(false);
    setHistoryState({ usr: { foo: 1 } });
    expect(hasAppHistory()).toBe(false);
  });

  it("is false for a non-numeric idx", () => {
    setHistoryState({ idx: "2" });
    expect(hasAppHistory()).toBe(false);
  });
});
