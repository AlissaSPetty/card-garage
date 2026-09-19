import { describe, expect, it } from "vitest";
import {
  ARCHIVED_WRITE_REASON,
  collectionWriteGate,
} from "./collectionWriteGate";
import {
  computeCollectionCapabilities,
  publicViewerCapabilities,
  type CollectionCapabilities,
} from "./useCollectionCapabilities";
import type { MyCollection } from "./useMyCollections";

/**
 * §4 (COLLABORATIVE_BINDERS.md) — the write-gate + capabilities matrix are the
 * single source of truth every mutation-bearing leaf consults. Both are pure,
 * and the gate's own header calls the `isMember` pessimism rule "the obvious way
 * to break the app for everyone" — so it is pinned here.
 */

// A resolved membership row whose capability is under test. The gate only ever
// reads `isMember`/`isArchived`; the rest are filler so it type-checks.
function member(overrides: Partial<CollectionCapabilities> = {}): CollectionCapabilities {
  return {
    isMember: true,
    isOwner: false,
    isArchived: false,
    isPublic: false,
    isPersonal: false,
    canWriteCards: true,
    canWriteLots: true,
    canWriteAlerts: true,
    canInvite: false,
    canManage: false,
    canTransfer: false,
    canImport: true,
    tierGates: { graded: false, priceHistory: false },
    ...overrides,
  };
}

describe("collectionWriteGate", () => {
  it("is OPEN whenever the capability is true (member or not)", () => {
    expect(collectionWriteGate(member(), true)).toEqual({
      blocked: false,
      reason: null,
      note: null,
    });
    // capability true short-circuits before isMember is even read
    expect(
      collectionWriteGate(member({ isMember: false }), true).blocked,
    ).toBe(false);
  });

  it("PESSIMISM: capability false but membership unresolved lets the write through", () => {
    // useCollectionCapabilities(null) → every capability false + isMember false:
    // loading, a failed membership read, and the personal fallback all look like
    // this, and none of them should disable a stepper.
    const unresolved = member({ isMember: false, canWriteCards: false });
    expect(collectionWriteGate(unresolved, false)).toEqual({
      blocked: false,
      reason: null,
      note: null,
    });
  });

  it("blocks a resolved member on an archived binder with the archived reason", () => {
    const gate = collectionWriteGate(
      member({ isArchived: true, canWriteCards: false }),
      false,
      "My Binder",
    );
    expect(gate.blocked).toBe(true);
    expect(gate.reason).toBe(ARCHIVED_WRITE_REASON);
    expect(gate.note).toContain("“My Binder”");
    expect(gate.note).toContain("archived");
  });

  it("blocks a resolved member with a generic reason when not archived", () => {
    const gate = collectionWriteGate(
      member({ isArchived: false, canWriteCards: false }),
      false,
      "My Binder",
    );
    expect(gate.blocked).toBe(true);
    expect(gate.reason).toBe("Read only");
    expect(gate.note).toContain("“My Binder”");
    expect(gate.note).not.toContain("archived");
  });

  it("falls back to \"This binder\" when the name is missing or blank", () => {
    const blocked = member({ canWriteCards: false });
    expect(collectionWriteGate(blocked, false).note).toContain("This binder");
    expect(collectionWriteGate(blocked, false, "   ").note).toContain("This binder");
    // a real name is trimmed and quoted
    expect(collectionWriteGate(blocked, false, "  Trades  ").note).toContain("“Trades”");
  });
});

type CollectionRow = Pick<MyCollection, "role" | "archived_at" | "visibility" | "is_default">;

function collection(overrides: Partial<CollectionRow> = {}): CollectionRow {
  return {
    role: "owner",
    archived_at: null,
    visibility: "private",
    is_default: false,
    ...overrides,
  };
}

describe("computeCollectionCapabilities", () => {
  it("returns NO_ACCESS for a null/undefined collection", () => {
    const caps = computeCollectionCapabilities(null, "free", false);
    expect(caps.isMember).toBe(false);
    expect(caps.canWriteCards).toBe(false);
    expect(caps.canWriteLots).toBe(false);
    expect(caps.canWriteAlerts).toBe(false);
    expect(caps.canImport).toBe(false);
    expect(caps.canManage).toBe(false);
    expect(computeCollectionCapabilities(undefined, "free", false).isMember).toBe(false);
  });

  it("owner of a non-personal binder can manage/invite/transfer and write", () => {
    const caps = computeCollectionCapabilities(collection(), "free", false);
    expect(caps.isMember).toBe(true);
    expect(caps.isOwner).toBe(true);
    expect(caps.isPersonal).toBe(false);
    expect(caps.canWriteCards).toBe(true);
    expect(caps.canWriteLots).toBe(true);
    expect(caps.canWriteAlerts).toBe(true);
    expect(caps.canImport).toBe(true);
    expect(caps.canInvite).toBe(true);
    expect(caps.canManage).toBe(true);
    expect(caps.canTransfer).toBe(true);
  });

  it("owner of the personal collection cannot manage/invite/transfer but can still write", () => {
    const caps = computeCollectionCapabilities(
      collection({ is_default: true }),
      "free",
      false,
    );
    expect(caps.isPersonal).toBe(true);
    expect(caps.canWriteCards).toBe(true);
    expect(caps.canInvite).toBe(false);
    expect(caps.canManage).toBe(false);
    expect(caps.canTransfer).toBe(false);
  });

  it("a collaborator (non-owner) can write but cannot manage/invite/transfer", () => {
    const caps = computeCollectionCapabilities(
      collection({ role: "collaborator" }),
      "free",
      false,
    );
    expect(caps.isMember).toBe(true);
    expect(caps.isOwner).toBe(false);
    expect(caps.canWriteCards).toBe(true);
    expect(caps.canManage).toBe(false);
    expect(caps.canInvite).toBe(false);
    expect(caps.canTransfer).toBe(false);
  });

  it("archived collection is read-only across every write capability", () => {
    const caps = computeCollectionCapabilities(
      collection({ archived_at: "2026-01-01T00:00:00Z" }),
      "free",
      false,
    );
    expect(caps.isArchived).toBe(true);
    expect(caps.canWriteCards).toBe(false);
    expect(caps.canWriteLots).toBe(false);
    expect(caps.canWriteAlerts).toBe(false);
    expect(caps.canImport).toBe(false);
    // ownership-management flags are independent of archive state
    expect(caps.canManage).toBe(true);
  });

  it("tracks public visibility", () => {
    expect(computeCollectionCapabilities(collection(), "free", false).isPublic).toBe(false);
    expect(
      computeCollectionCapabilities(collection({ visibility: "public" }), "free", false).isPublic,
    ).toBe(true);
  });

  it("tier gates: free locked, paid unlocked, operator overrides a free tier", () => {
    expect(computeCollectionCapabilities(collection(), "free", false).tierGates).toEqual({
      graded: false,
      priceHistory: false,
    });
    expect(computeCollectionCapabilities(collection(), "seller_pro", false).tierGates).toEqual({
      graded: true,
      priceHistory: true,
    });
    expect(computeCollectionCapabilities(collection(), "free", true).tierGates).toEqual({
      graded: true,
      priceHistory: true,
    });
  });
});

describe("publicViewerCapabilities", () => {
  it("is NO_ACCESS except isPublic, with tier gates following paid/operator", () => {
    const free = publicViewerCapabilities("free", false);
    expect(free.isMember).toBe(false);
    expect(free.isPublic).toBe(true);
    expect(free.canWriteCards).toBe(false);
    expect(free.canImport).toBe(false);
    expect(free.tierGates).toEqual({ graded: false, priceHistory: false });

    expect(publicViewerCapabilities("collector_pro", false).tierGates).toEqual({
      graded: true,
      priceHistory: true,
    });
    expect(publicViewerCapabilities("free", true).tierGates).toEqual({
      graded: true,
      priceHistory: true,
    });
  });
});
