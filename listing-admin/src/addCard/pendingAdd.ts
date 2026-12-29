import { stripTrailingCardNumber } from "../catalogTile";
import type { AddCardTarget } from "./AddCardProvider";

/**
 * "Make a free account and we'll add <card> for you": the card a signed-out
 * visitor wanted, kept in this tab only while they sign up or sign in.
 *
 * It must never surprise a different person, so it lives in sessionStorage, is
 * written only when they tap one of the two account buttons, is dropped when
 * they leave the sign-in pages without an account, expires after an hour and is
 * read once.
 */
const KEY = "cg:pending-add";
export const PENDING_ADD_MAX_AGE_MS = 60 * 60 * 1000;

export type AddKind = "add" | "details" | "graded";
export type PendingAdd = {
  card: AddCardTarget;
  kind: AddKind;
  /** The version already picked on the card page. */
  finish?: string;
};

export function savePendingAdd(want: PendingAdd, now: number = Date.now()): void {
  const { id, name, image_url, card_set, card_number, rarity } = want.card;
  const { tcgplayer_prices_by_finish, tcgplayer_price_cents } = want.card;
  const card: AddCardTarget = {
    id, name, image_url, card_set, card_number, rarity, tcgplayer_prices_by_finish, tcgplayer_price_cents,
  };
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...want, card, at: now }));
  } catch {
    // Private mode: they add the card themselves after signing in.
  }
}

export function clearPendingAdd(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing stored either.
  }
}

function readPendingAdd(now: number): PendingAdd | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof v?.card?.id !== "string" || typeof v.card.name !== "string") return null;
    const age = now - v.at;
    if (!(age >= 0 && age <= PENDING_ADD_MAX_AGE_MS)) return null;
    const kind: AddKind = v.kind === "details" || v.kind === "graded" ? v.kind : "add";
    return { card: v.card, kind, finish: typeof v.finish === "string" ? v.finish : undefined };
  } catch {
    return null;
  }
}

/** Reads the card and forgets it, so it can only be added once. */
export function takePendingAdd(now: number = Date.now()): PendingAdd | null {
  const want = readPendingAdd(now);
  clearPendingAdd();
  return want;
}

/** For /auth: "We'll add <name> once you're in". Null when nothing is waiting. */
export function pendingAddName(now: number = Date.now()): string | null {
  const card = readPendingAdd(now)?.card;
  return card ? stripTrailingCardNumber(card.name, card.card_number) : null;
}
