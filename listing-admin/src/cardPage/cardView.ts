import { useMemo } from "react";
import type { Session } from "@supabase/supabase-js";
import { isGraded, type CopyKind } from "../addCard/copies";
import { allLinkedBinSamples } from "../binListing";
import { tcgcsvPricesForFinish, tcgPrimaryCents, type TcgFinishPrices } from "../CardPricingPanel";
import { stripSetCodePrefix, stripTrailingCardNumber } from "../catalogTile";
import { gradedDisplayPriceCents } from "../gradedSummaries";
import { boxDisplayName } from "../setKinds";
import type { TcgFinish } from "../tcgFinishScope";
import { tcgPrimaryBasis } from "../tcgPriceBasis";
import { combineUnitValueCents } from "../usePortfolioValuation";
import { soldView, type SoldView } from "./model";
import type { CardPageData, CardRow } from "./useCardPageData";

export type FinishView = {
  finish: string;
  tcg: TcgFinishPrices | null;
  tcgCents: number | null;
  /** TCGplayer has no price from sales, so this is what one seller asks. */
  tcgAsking: boolean;
  sold: SoldView;
};

export type Listing = ReturnType<typeof allLinkedBinSamples>[number];

/** The page's data plus everything worked out from it. Passed whole to each section. */
export type CardView = CardPageData & {
  card: CardRow;
  session: Session | null;
  name: string;
  setName: string | null;
  place: string;
  views: Record<string, FinishView>;
  allListings: Listing[];
  /** What one copy is worth today. Null when we can't say. */
  unitCents: (kind: CopyKind) => number | null;
};

export function useCardView(data: CardPageData, session: Session | null): CardView | null {
  const { card, sealed, finishes, soldByFinish, listings, graded } = data;
  return useMemo(() => {
    if (!card) return null;
    const views: Record<string, FinishView> = {};
    for (const finish of finishes) {
      const tcg = tcgcsvPricesForFinish(card.tcgplayer_prices_by_finish, finish as TcgFinish);
      const basis = tcgPrimaryBasis(tcg);
      views[finish] = {
        finish,
        tcg,
        tcgCents: tcgPrimaryCents(tcg) ?? (finish === "Normal" ? card.tcgplayer_price_cents : null),
        tcgAsking: basis === "low" || basis === "direct",
        sold: soldView(soldByFinish[finish], finish, card, sealed),
      };
    }
    const setName = card.card_set ? stripSetCodePrefix(card.card_set) : null;
    const byFinish = Object.fromEntries(listings.rows.map((r) => [r.card_type, r]));
    return {
      ...data,
      card,
      session,
      name: sealed
        ? boxDisplayName(card.name, card.card_set)
        : stripTrailingCardNumber(card.name, card.card_number),
      setName,
      place: [setName, sealed ? null : card.card_number?.trim()].filter(Boolean).join(", "),
      views,
      allListings: allLinkedBinSamples(finishes as TcgFinish[], listings.observations, byFinish),
      unitCents: (kind) => {
        if (isGraded(kind)) {
          const row = graded.find((g) => g.grading_company === kind.company && g.grade === kind.grade);
          return row ? gradedDisplayPriceCents(row) : null;
        }
        // The same blend the saved "worth when added" uses, so a copy added
        // seconds ago never shows a change.
        return combineUnitValueCents(
          views[kind.finish]?.tcgCents ?? null,
          soldByFinish[kind.finish]?.average_price_cents ?? null,
        );
      },
    };
  }, [data, card, session, sealed, finishes, soldByFinish, listings, graded]);
}
