import { describe, expect, it } from "vitest";
import type { BinderMember } from "../useBinder";
import type { MyCollection } from "../useMyCollections";
import { COLLECTION_CAP_BY_TIER } from "../tierConfig";
import { binderUsage, countLine, dayWord, inviteErrorCopy, peopleLine } from "./model";

const member = (user_id: string, display_name: string | null, email: string | null = null) =>
  ({ user_id, display_name, username: null, email, role: "collaborator" }) as BinderMember;

const binder = (over: Partial<MyCollection>) =>
  ({
    id: Math.random().toString(),
    is_default: false,
    role: "owner",
    archived_at: null,
    visibility: "public",
    ...over,
  }) as MyCollection;

describe("binder wording", () => {
  it("counts cards and boxes", () => {
    expect(countLine({ cards: 0, boxes: 0 })).toBe("No cards yet");
    expect(countLine({ cards: 1, boxes: 1 })).toBe("1 card, 1 box or pack");
    expect(countLine({ cards: 1212, boxes: 8 })).toBe("1,212 cards, 8 boxes and packs");
  });

  it("names the people in it", () => {
    const me = member("me", "Alex");
    const sam = member("s", " Sam ");
    expect(peopleLine([me], "me")).toBe("Just you");
    expect(peopleLine([me, sam], "me")).toBe("You and Sam");
    expect(peopleLine([me, sam, member("j", null, "jo@x.test")], "me")).toBe("You, Sam and jo@x.test");
    expect(peopleLine([me, sam, member("a", "A"), member("b", "B")], "me")).toBe("You, Sam and 2 more");
  });

  it("says dates in words", () => {
    const now = new Date(2026, 11, 29, 9);
    expect(dayWord(new Date(2026, 11, 29, 1).toISOString(), now)).toBe("today");
    expect(dayWord(new Date(2026, 11, 28, 23).toISOString(), now)).toBe("yesterday");
    expect(dayWord(new Date(2026, 11, 26).toISOString(), now)).toBe("Dec 26");
    expect(dayWord(new Date(2027, 0, 2).toISOString(), now)).toBe("Jan 2, 2027");
  });

  it("never shows a raw server message", () => {
    expect(inviteErrorCopy("Too many invitations sent. Please wait before inviting again.")).toMatch(/an hour/);
    expect(inviteErrorCopy("No API key found in request")).toBe("The invitation didn’t go out. Try again.");
  });
});

describe("binderUsage", () => {
  it("counts only what the server counts: owned, live, not personal", () => {
    const u = binderUsage(
      [
        binder({ is_default: true, visibility: "private" }),
        binder({ role: "collaborator", visibility: "private" }),
        binder({ archived_at: "2026-01-01", visibility: "private" }),
        binder({}),
      ],
      "free",
    );
    expect(u).toMatchObject({ used: 1, full: false, privateFull: false });
  });

  it("limits free accounts and leaves private binders unlimited on a paid plan", () => {
    const five = Array.from({ length: COLLECTION_CAP_BY_TIER.free }, (_, i) =>
      binder({ visibility: i === 0 ? "private" : "public" }),
    );
    expect(binderUsage(five, "free")).toMatchObject({ full: true, privateFull: true });
    expect(binderUsage(five, "seller_pro")).toMatchObject({ full: false, privateFull: false });
  });
});
