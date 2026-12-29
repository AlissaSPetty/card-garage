import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useSignInPrompt } from "./SignInPrompt";
import { useMarkSold } from "./useMarkSold";
import "./deals.css";

/**
 * "Mark sold" on a live eBay listing (deals page and card page). The mark shows
 * at once; market-listing-mark-sold then checks the listing with eBay and, if it
 * is gone, records the sale. One call can only show a listing ended, not that it
 * sold, so the words never claim more than that.
 */

export type MarkSoldControlProps = {
  cardId: string;
  cardType: string;
  /** null = nothing to verify against; the control renders nothing. */
  ebayItemId: string | null;
  binPriceCents: number;
  /** Logged-out click opens the sign-in prompt instead of mutating. */
  session?: Session | null;
  /** "inline" sits inside a listing row on the card page. */
  variant?: "deal" | "inline";
};

export default function MarkSoldControl({
  cardId,
  cardType,
  ebayItemId,
  binPriceCents,
  session,
}: MarkSoldControlProps) {
  const [marked, setMarked] = useState(false);
  const markSold = useMarkSold();
  const prompt = useSignInPrompt(
    "Sign in to mark it sold",
    "It helps keep prices right for everyone. We’ll bring you back here after.",
  );

  // No eBay item id = nothing to verify against.
  if (!ebayItemId) return null;

  const onClick = () => {
    if (!session) {
      prompt.open();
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
    let label = "Marking sold…";
    let note: string | null = null;

    if (markSold.isError) {
      label = "Couldn’t mark it sold";
      note = markSold.error?.message ?? "Something went wrong. Try again.";
    } else if (res) {
      if (res.verified) {
        // getItem confirms the listing ENDED (404/410/qty-0), not that it sold
        // vs. was cancelled or expired — so the label claims only what we know.
        label = "Listing ended";
        note = res.alreadyRecorded
          ? "The listing has ended and was already recorded. It’ll drop off shortly."
          : "The listing has ended, so it’s recorded as a sale. It’ll drop off shortly.";
      } else {
        label = "Marked sold";
        note = "It’s still listed on eBay, so we couldn’t confirm it ended.";
      }
    }

    return (
      <div className="sd-sold" role="status" aria-live="polite">
        <span className="sd-sold-label">{label}</span>
        {note && <span className="cx-row-sub">{note}</span>}
        {markSold.isError && (
          <button
            type="button"
            className="cx-link sd-tap"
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
      <button type="button" className="cx-link sd-marksold" onClick={onClick}>
        Mark sold
      </button>
      {prompt.element}
    </>
  );
}
