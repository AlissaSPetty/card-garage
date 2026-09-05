import type { CollectionCapabilities } from "./useCollectionCapabilities";

/**
 * collectionWriteGate.ts — turns a `CollectionCapabilities` flag into the one
 * short phrase a disabled write control shows, and nothing more.
 *
 * Every mutation-bearing leaf (steppers, quick-add, CSV import, lot edit,
 * alert add) asks the SAME question here, so the app can't answer it three
 * different ways. The server is still the gate: the binder RPCs and RLS refuse
 * an archived or non-member write on their own (ZB0xx). This is the UX layer —
 * it exists so a refusal is visible BEFORE the click, not as an error toast
 * after it.
 *
 * The load-bearing subtlety is `caps.isMember`, and getting it wrong is the
 * obvious way to break the app for everyone:
 *
 *   `useCollectionCapabilities(null, …)` returns NO_ACCESS — every capability
 *   false — and `activeCollection.collection` is null in three ordinary,
 *   perfectly writable situations: while `useMyCollections` is still loading,
 *   when that query FAILS, and (in tests / a cold cache) whenever the
 *   membership list simply isn't in hand yet. Blocking on "capability is
 *   false" alone would therefore disable every stepper in the app on a slow
 *   or failed membership read, including the personal collection, which has
 *   no archive state at all.
 *
 * So a control is blocked only when we positively KNOW it is: a resolved
 * membership row (`isMember`) whose capability is false. Unresolved means "let
 * it through and let the server answer" — the pre-binder behaviour, and the
 * same pessimism/optimism split `useActiveCollection` already documents for
 * routing a write.
 */

/** Tooltip phrase for a control refused because the binder is archived. */
export const ARCHIVED_WRITE_REASON = "Archived — read only";

/** Fallback phrase — no current capability produces it, but a future one might. */
const GENERIC_WRITE_REASON = "Read only";

export type CollectionWriteGate = {
  /** True when the control must be disabled. False whenever we don't know. */
  blocked: boolean;
  /** One short phrase for a `title`/tooltip on the disabled control. */
  reason: string | null;
  /** A sentence for a panel-level note, naming the collection when known. */
  note: string | null;
};

const OPEN: CollectionWriteGate = { blocked: false, reason: null, note: null };

/**
 * @param caps        capabilities for the ACTIVE collection
 * @param capability  the specific flag this control needs (`caps.canWriteCards`,
 *                    `caps.canImport`, …) — passed in rather than picked here so
 *                    a control follows its own flag if the definitions diverge
 * @param collectionName active binder's name, for the sentence form
 */
export function collectionWriteGate(
  caps: CollectionCapabilities,
  capability: boolean,
  collectionName?: string | null,
): CollectionWriteGate {
  if (capability) return OPEN;
  // Unresolved membership (loading / failed read / personal fallback): the
  // server decides, not us. See the header note.
  if (!caps.isMember) return OPEN;

  const named = collectionName?.trim() ? `“${collectionName.trim()}”` : "This binder";
  if (caps.isArchived) {
    return {
      blocked: true,
      reason: ARCHIVED_WRITE_REASON,
      note: `${named} is archived, so it's read-only. Unarchive it to make changes.`,
    };
  }
  return {
    blocked: true,
    reason: GENERIC_WRITE_REASON,
    note: `${named} is read-only for you right now.`,
  };
}
