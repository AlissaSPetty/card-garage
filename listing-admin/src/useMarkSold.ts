import { useMutation } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * "Mark sold" on a deal card — posts to the market-listing-mark-sold Edge
 * Function, which corroborates the user's assertion with a Browse getItem call
 * and, when the listing is confirmed gone, records it ended + records the BIN
 * price as a user_confirmed observed sale (see migration 20261008000000).
 *
 * The hook is intentionally thin: it does NOT invalidate the deal-finder query
 * on success. The card stays visible so the user keeps their confirmation; the
 * ended listing drops off market_deal_finder on the next organic refetch.
 * Requires a signed-in session — DealCard opens the sign-in prompt for
 * logged-out visitors before this is ever called.
 */

export type MarkSoldInput = {
  pokemon_card_image_id: string;
  card_type: string;
  ebay_item_id: string;
  bin_price_cents: number;
};

export type MarkSoldResult = {
  ok?: boolean;
  /** getItem corroborated the listing is gone (404/410 or available qty 0). */
  verified: boolean;
  sold: boolean;
  /** Present when the listing is still live and could not be verified. */
  availableQuantity?: number | null;
  /** True when this listing was already recorded sold by an earlier click. */
  alreadyRecorded?: boolean;
  error?: string;
};

export function useMarkSold() {
  return useMutation<MarkSoldResult, Error, MarkSoldInput>({
    mutationFn: async (input) => {
      const { data, error } = await supabase.functions.invoke<MarkSoldResult>(
        "market-listing-mark-sold",
        { body: input },
      );
      if (error) throw new Error(error.message);
      const payload = data as MarkSoldResult | null;
      if (!payload) throw new Error("Unexpected response from server");
      if (payload.error) throw new Error(payload.error);
      return payload;
    },
  });
}
