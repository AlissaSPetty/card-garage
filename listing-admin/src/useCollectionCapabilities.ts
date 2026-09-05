import { useMemo } from "react";
import { isPaidTier, type SubscriptionTier } from "./tierConfig";
import type { MyCollection } from "./useMyCollections";

/**
 * Central source of truth for read/write posture across:
 *   membership × archive × visibility × tier
 *
 * Every mutation-bearing leaf (steppers, add-card, quick-add, CSV import,
 * invite panel, transfer button, archive/unarchive, delete-lot, edit-lot,
 * alert-add) consumes this hook. Replaces ad-hoc session/tier/RLS-refusal
 * signals scattered across the collection components.
 */
export type CollectionCapabilities = {
  /** User is any kind of member (owner or collaborator). */
  isMember: boolean;
  /** User is the owner. */
  isOwner: boolean;
  /** Collection is archived (read-only). */
  isArchived: boolean;
  /** Collection is publicly visible. */
  isPublic: boolean;
  /** This is the user's personal (is_default) collection. */
  isPersonal: boolean;

  /** Can write cards/quantities (member + not archived). */
  canWriteCards: boolean;
  /** Can write lots / cost-basis (member + not archived; never anon). */
  canWriteLots: boolean;
  /** Can create alerts (member + not archived + not personal... alert cap is per-user). */
  canWriteAlerts: boolean;
  /** Owner can invite collaborators (owner + not personal). */
  canInvite: boolean;
  /** Owner can rename/visibility/archive/delete (owner + not personal). */
  canManage: boolean;
  /** Owner can initiate an ownership transfer (owner + not personal). */
  canTransfer: boolean;
  /** Member can import from another owned collection (member + not archived). */
  canImport: boolean;

  /** Tier-gated features for THIS user (independent of binder ownership). */
  tierGates: {
    /** Paid: graded price data. */
    graded: boolean;
    /** Paid: price history chart. */
    priceHistory: boolean;
  };
};

const NO_ACCESS: CollectionCapabilities = {
  isMember: false,
  isOwner: false,
  isArchived: false,
  isPublic: false,
  isPersonal: false,
  canWriteCards: false,
  canWriteLots: false,
  canWriteAlerts: false,
  canInvite: false,
  canManage: false,
  canTransfer: false,
  canImport: false,
  tierGates: { graded: false, priceHistory: false },
};

export function computeCollectionCapabilities(
  collection: Pick<MyCollection, "role" | "archived_at" | "visibility" | "is_default"> | null | undefined,
  tier: SubscriptionTier,
  isOperator: boolean,
): CollectionCapabilities {
  if (!collection) return NO_ACCESS;

  const isMember = true; // caller has a row in useMyCollections
  const isOwner = collection.role === "owner";
  const isArchived = collection.archived_at != null;
  const isPublic = collection.visibility === "public";
  const isPersonal = collection.is_default;
  const paid = isPaidTier(tier) || isOperator;

  return {
    isMember,
    isOwner,
    isArchived,
    isPublic,
    isPersonal,
    canWriteCards: !isArchived,
    canWriteLots: !isArchived,
    canWriteAlerts: !isArchived,
    canInvite: isOwner && !isPersonal,
    canManage: isOwner && !isPersonal,
    canTransfer: isOwner && !isPersonal,
    canImport: !isArchived,
    tierGates: {
      graded: paid,
      priceHistory: paid,
    },
  };
}

/** Non-member viewing a public binder. */
export function publicViewerCapabilities(
  tier: SubscriptionTier,
  isOperator: boolean,
): CollectionCapabilities {
  const paid = isPaidTier(tier) || isOperator;
  return {
    ...NO_ACCESS,
    isPublic: true,
    tierGates: { graded: paid, priceHistory: paid },
  };
}

export function useCollectionCapabilities(
  collection: Pick<MyCollection, "role" | "archived_at" | "visibility" | "is_default"> | null | undefined,
  tier: SubscriptionTier,
  isOperator: boolean,
): CollectionCapabilities {
  return useMemo(
    () => computeCollectionCapabilities(collection, tier, isOperator),
    [collection, tier, isOperator],
  );
}
