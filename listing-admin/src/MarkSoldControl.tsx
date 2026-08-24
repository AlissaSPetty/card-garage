import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useSignInPrompt } from "./SignInPrompt";
import { useMarkSold } from "./useMarkSold";

/**
 * The "Mark sold" affordance + its optimistic state machine, shared by every
 * surface that shows a live BIN listing the user can assert sold:
 *   - `DealCard` (the `/deals` page and the alerts "25% off" tab), and
 *   - `AlertsTable` rows on the alerts ALL tab whose card currently has a deal.
 *
 * On click it flips to an immediate optimistic "Marking sold…" (shown even if
 * verification later fails), then market-listing-mark-sold corroborates with a
 * getItem call: if the listing is gone it records the sale + drops the deal off
 * the finder; if it is still live the copy stays honest ("couldn't verify").
 * eBay cannot confirm a specific *sale* from one call — only that a listing
 * ended — so this never claims more than it knows.
 *
 * The hooks (sign-in prompt, mutation, local optimistic flag) live here so each
 * listing in a list owns its own instance.
 */

export type MarkSoldControlProps = {
  cardId: string;
  cardType: string;
  /** null = nothing to verify against; the control renders nothing. */
  ebayItemId: string | null;
  binPriceCents: number;
  /** Logged-out click opens the sign-in prompt instead of mutating. */
  session?: Session | null;
  /**
   * "deal" (default) = the deal-card actions column.
   * "inline" = compact, for the alerts table's actions cell.
   */
  variant?: "deal" | "inline";
};

export default function MarkSoldControl({
  cardId,
  cardType,
  ebayItemId,
  binPriceCents,
  session,
  variant = "deal",
}: MarkSoldControlProps) {
  const [marked, setMarked] = useState(false);
  const markSold = useMarkSold();
  const prompt = useSignInPrompt("Sign in to mark listings as sold.");

  // No eBay item id = nothing to verify against.
  if (!ebayItemId) return null;

  const btnClass = variant === "inline" ? "cg-cd-chip-btn cg-cd-marksold-btn" : "deal-card-marksold";
  const statusWrap = variant === "inline" ? "deal-card-sold cg-cd-marksold-status" : "deal-card-sold";

  const onClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!session) {
      prompt.open(e);
      return;
    }
    // Immediate optimistic indicator — shown even if verification later fails.
    setMarked(true);
    markSold.mutate({
      pokemon_card_image_id: cardId,
      card_type: cardType,
      ebay_item_id: ebayItemId,
      bin_price_cents: binPriceCents,
    });
  };

  if (marked) {
    const res = markSold.data;
    let cls = statusWrap;
    let label = "Marking sold…";
    let note: string | null = null;

    if (markSold.isError) {
      cls += " deal-card-sold--error";
      label = "✕ Couldn't mark sold";
      note = markSold.error?.message ?? "Something went wrong. Try again.";
    } else if (res) {
      if (res.verified) {
        cls += " deal-card-sold--verified";
        // getItem confirms the listing ENDED (404/410/qty-0), not that it sold
        // vs. was cancelled or expired — so the label claims only what we know.
        label = "✓ Listing ended";
        note = res.alreadyRecorded
          ? "The listing has ended — already recorded. This deal will clear shortly."
          : "The listing has ended — recorded as a sale. This deal will clear shortly.";
      } else {
        cls += " deal-card-sold--unverified";
        label = "Marked sold";
        note = "Still listed on eBay — we couldn't verify it ended.";
      }
    }

    return (
      <div className={cls} role="status" aria-live="polite">
        <span className="deal-card-sold-label">{label}</span>
        {note && <span className="deal-card-sold-note">{note}</span>}
        {markSold.isError && (
          <button
            type="button"
            className="deal-card-sold-retry"
            onClick={() => {
              markSold.reset();
              setMarked(false);
            }}
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <button type="button" className={btnClass} onClick={onClick}>
        Mark sold
      </button>
      {prompt.element}
    </>
  );
}
