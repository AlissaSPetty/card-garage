/**
 * What each plan includes, in words. Every number comes from tierConfig.ts
 * (which mirrors the server caps), so a cap change cannot leave the copy behind.
 */
import {
  ALERT_CAP_BY_TIER,
  COLLABORATOR_CAP_BY_TIER,
  COLLECTION_CAP_BY_TIER,
  PRIVATE_BINDER_CAP_BY_TIER,
  type SubscriptionTier,
} from "../tierConfig";

/** Matches the Stripe price and STRIPE_TRIAL_DAYS in stripe-create-checkout. */
export const PRO_PRICE = "$12 a month";
export const PRO_TRIAL_DAYS = 14;
export const PRO_NAME = "Seller Pro";

/** Only Seller Pro is sold; the other ids can exist on an account set up by hand. */
export const TIER_NAME: Record<SubscriptionTier, string> = {
  free: "Free",
  collector_pro: "Collector Pro",
  seller_pro: PRO_NAME,
  collector_seller: "Collector + Seller",
  shop: "Shop",
};

export type PlanFact = { title: string; sub?: string };

const people = (n: number) => (n === 1 ? "1 other person" : `${n} other people`);

export const FREE_BINDERS = COLLECTION_CAP_BY_TIER.free;
export const FREE_PRIVATE_BINDERS = PRIVATE_BINDER_CAP_BY_TIER.free;
export const FREE_COLLABORATORS = COLLABORATOR_CAP_BY_TIER.free;

export const FREE_FACTS: readonly PlanFact[] = [
  { title: "Every card and box", sub: "With today’s TCGplayer price and recent eBay sales" },
  { title: "Your whole collection", sub: "And what it’s worth today" },
  { title: "Deals and eBay listings" },
  {
    title: `${FREE_BINDERS} binders`,
    sub: `${FREE_PRIVATE_BINDERS} can be private, with ${people(FREE_COLLABORATORS)} in each`,
  },
];

export const PRO_FACTS: readonly PlanFact[] = [
  { title: "Value charts", sub: "Your whole collection over 30, 60, 90 days or a year" },
  { title: "Price history", sub: "On every card and box" },
  { title: "Graded prices", sub: "PSA, CGC, BGS and SGC" },
  { title: `${ALERT_CAP_BY_TIER.seller_pro} price alerts`, sub: "We email you when a price is hit" },
  {
    title: `${COLLECTION_CAP_BY_TIER.seller_pro} binders`,
    sub:
      PRIVATE_BINDER_CAP_BY_TIER.seller_pro === -1 && COLLABORATOR_CAP_BY_TIER.seller_pro === -1
        ? "All of them can be private, with as many people as you like"
        : undefined,
  },
];
