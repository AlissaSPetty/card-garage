import { useMemo } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  EmptyNote,
  HoldingArt,
  RowIdentity,
  Section,
} from "./CollectionPrimitives";
import { fmtDollars, holdingSubtitle, valueByGroup } from "./collectionMetrics";

/**
 * HighestValueCards.tsx — the ranked top cards, split out of ValueBreakdowns so
 * it can sit beside the donut. The full holdings list is the place to go deeper,
 * so this stays a short "what carries the collection" answer rather than a
 * second, expandable list.
 */

const TOP_CARDS = 5;

export type HighestValueCardsProps = {
  lines: readonly PortfolioLine[];
};

export default function HighestValueCards({ lines }: HighestValueCardsProps) {
  const cards = useMemo(() => valueByGroup(lines, "card"), [lines]);

  // One representative holding per card, so the ranked list can show art and a
  // subtitle without another lookup structure.
  const lineByCardId = useMemo(() => {
    const map = new Map<string, PortfolioLine>();
    for (const line of lines) {
      const existing = map.get(line.cardId);
      if (existing == null || line.lineTotalCents > existing.lineTotalCents) {
        map.set(line.cardId, line);
      }
    }
    return map;
  }, [lines]);

  return (
    <Section title="Highest-value cards" meta={`top ${TOP_CARDS}`}>
      {cards.length === 0 ? (
        <EmptyNote>No cards to rank yet.</EmptyNote>
      ) : (
        <ol className="cg-cd-rank-list">
          {cards.slice(0, TOP_CARDS).map((slice, index) => {
            const line = lineByCardId.get(slice.key);
            return (
              <li key={slice.key}>
                <CardRowLink cardId={slice.key} className="cg-cd-rank-row">
                  <span className="cg-cd-rank-num">{index + 1}</span>
                  <HoldingArt
                    imageUrl={line?.imageUrl ?? null}
                    name={slice.name}
                    cardId={slice.key}
                    size="xs"
                  />
                  <RowIdentity
                    name={slice.name}
                    subtitle={line ? holdingSubtitle(line) : null}
                  />
                  <span className="cg-cd-rank-value">{fmtDollars(slice.valueCents)}</span>
                </CardRowLink>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
