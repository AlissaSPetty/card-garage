import type { BinderMember } from "../useBinder";
import type { MyCollection } from "../useMyCollections";
import {
  collectionCapForTier,
  isPaidTier,
  privateBinaryCapForTier,
  type SubscriptionTier,
} from "../tierConfig";

type Named = { display_name?: string | null; username?: string | null; email?: string | null };

export function personName(p: Named, fallback = "Someone"): string {
  return p.display_name?.trim() || p.username?.trim() || p.email || fallback;
}

/** "You and Sam", "You, Sam and 2 more". */
export function peopleLine(members: readonly BinderMember[], userId: string): string {
  const others = members.filter((m) => m.user_id !== userId).map((m) => personName(m));
  if (others.length === 0) return "Just you";
  if (others.length === 1) return `You and ${others[0]}`;
  if (others.length === 2) return `You, ${others[0]} and ${others[1]}`;
  return `You, ${others[0]} and ${others.length - 1} more`;
}

export function possessive(name: string): string {
  return `${name}’s`;
}

export type BinderCounts = { cards: number; boxes: number };

/** "212 cards, 8 boxes and packs". */
export function countLine({ cards, boxes }: BinderCounts): string {
  const n = (x: number) => x.toLocaleString("en-US");
  const parts: string[] = [];
  if (cards > 0) parts.push(`${n(cards)} ${cards === 1 ? "card" : "cards"}`);
  if (boxes > 0) parts.push(boxes === 1 ? "1 box or pack" : `${n(boxes)} boxes and packs`);
  return parts.length > 0 ? parts.join(", ") : "No cards yet";
}

export type BinderUsage = {
  /** Owned, not archived, not the personal collection. The same rule as the server's cap. */
  owned: MyCollection[];
  used: number;
  cap: number;
  full: boolean;
  /** Private binders already using a free account's allowance. */
  privateBinders: MyCollection[];
  privateCap: number;
  privateFull: boolean;
  paid: boolean;
};

export function binderUsage(
  collections: readonly MyCollection[] | undefined,
  tier: SubscriptionTier,
): BinderUsage {
  const owned = (collections ?? []).filter(
    (c) => !c.is_default && c.role === "owner" && c.archived_at == null,
  );
  const cap = collectionCapForTier(tier);
  const privateCap = privateBinaryCapForTier(tier);
  const privateBinders = owned.filter((c) => c.visibility === "private");
  return {
    owned,
    used: owned.length,
    cap,
    full: owned.length >= cap,
    privateBinders,
    privateCap,
    privateFull: privateCap >= 0 && privateBinders.length >= privateCap,
    paid: isPaidTier(tier),
  };
}

function shortDate(d: Date, now: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** "today", "yesterday", "Dec 26". Works for near future dates too ("Jan 2, 2027"). */
export function dayWord(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return shortDate(d, now);
}

/** The invite function answers in its own words; say the common ones plainly. */
export function inviteErrorCopy(message: string): string {
  if (/too many invitations/i.test(message)) {
    return "You’ve sent a lot of invitations. Try again in an hour.";
  }
  if (/valid email/i.test(message)) return "That email address doesn’t look right.";
  if (/email delivery failed/i.test(message)) {
    return "The email didn’t go out. Cancel the invitation below and send a new one.";
  }
  if (/only the binder owner/i.test(message)) return "Only the owner can invite people.";
  if (/archived/i.test(message)) return "Restore this binder before you invite anyone.";
  return "The invitation didn’t go out. Try again.";
}
