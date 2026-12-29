import { beforeEach, describe, expect, it } from "vitest";
import { PENDING_ADD_MAX_AGE_MS, clearPendingAdd, pendingAddName, savePendingAdd, takePendingAdd } from "./pendingAdd";

const want = { card: { id: "c1", name: "Mewtwo" }, kind: "add" as const, finish: "Holofoil" };

describe("pendingAdd", () => {
  beforeEach(() => sessionStorage.clear());
  it("is read once", () => {
    savePendingAdd(want);
    expect(pendingAddName()).toBe("Mewtwo");
    expect(takePendingAdd()).toMatchObject({ card: { id: "c1" }, kind: "add", finish: "Holofoil" });
    expect(takePendingAdd()).toBeNull();
  });
  it("expires after an hour", () => {
    savePendingAdd(want, 1000);
    expect(takePendingAdd(1000 + PENDING_ADD_MAX_AGE_MS + 1)).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
  it("can be dropped, and ignores junk", () => {
    savePendingAdd(want);
    clearPendingAdd();
    expect(pendingAddName()).toBeNull();
    sessionStorage.setItem("cg:pending-add", "{oops");
    expect(takePendingAdd()).toBeNull();
  });
});
