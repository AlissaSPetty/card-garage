import { describe, expect, it } from "vitest";
import type { CollectionLot } from "../useCollectionLots";
import { dayToSave, fmtDay, fmtPaid, pickCopyToRemove } from "./copies";

const lot = (id: string, over: Partial<CollectionLot> = {}) =>
  ({ id, card_type: "Normal", quantity: 1, price_cents: null, acquired_at: "2025-03-03",
     grading_company: null, grade: null, ...over }) as CollectionLot;
const normal = { finish: "Normal" };

describe("pickCopyToRemove", () => {
  it("takes nothing when none are owned", () => {
    expect(pickCopyToRemove([lot("a")], 0, normal)).toBeNull();
  });
  it("takes a copy with nothing saved first", () => {
    expect(pickCopyToRemove([lot("a", { price_cents: 100 })], 2, normal)).toEqual({ from: "count" });
  });
  it("prefers a copy without a price, then asks", () => {
    const priced = lot("a", { price_cents: 100 });
    const plain = lot("b");
    expect(pickCopyToRemove([priced, plain], 2, normal)).toEqual({ from: "lot", lot: plain });
    expect(pickCopyToRemove([priced], 1, normal)).toEqual({ from: "ask", lot: priced });
  });
  it("never takes a graded copy for a raw one, or another version", () => {
    const slab = lot("a", { grading_company: "PSA", grade: "9" });
    const holo = lot("b", { card_type: "Holofoil" });
    const mine = lot("c");
    expect(pickCopyToRemove([slab, holo, mine], 1, normal)).toEqual({ from: "lot", lot: mine });
    expect(pickCopyToRemove([slab, mine], 1, { company: "PSA", grade: "9" })).toEqual({ from: "lot", lot: slab });
  });
});

describe("dates and prices", () => {
  it("shows the saved day, whatever the time zone", () => {
    expect(fmtDay("2025-03-03")).toBe("Mar 3, 2025");
  });
  it("keeps cents only when there are some", () => {
    expect([fmtPaid(6000), fmtPaid(5999)]).toEqual(["$60", "$59.99"]);
  });
  it("saves an untouched today as the server's today, and a picked day as is", () => {
    const now = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const local = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
    expect(dayToSave(local, now)).toBe(now.toISOString().slice(0, 10));
    expect(dayToSave("2020-01-02", now)).toBe("2020-01-02");
  });
});
