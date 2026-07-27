import { useMemo } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  EmptyNote,
  HoldingArt,
  RowIdentity,
  Section,
} from "./CollectionPrimitives";
import {
  fmtDollars,
  holdingSubtitle,
  valueByGroup,
  type ValueSlice,
} from "./collectionMetrics";

/**
 * HighestValueCards.tsx — the ranked top cards, split out of ValueBreakdowns so
 * it can sit beside the donut. The full holdings list is the place to go deeper,
 * so this stays a short "what carries the collection" answer rather than a
 * second, expandable list.
 *
 * Reused under the Sealed scope for highest-value *products*, which is why the
 * noun, the art column and the subtitle are all overridable. Every override
 * defaults to the shipped singles behaviour.
 */

const TOP_CARDS = 5;

export type HighestValueCardsProps = {
  lines: readonly PortfolioLine[];
  title?: string;
  /** Plural noun for the empty note. */
  noun?: string;
  /** Sealed is text-first by design — do not add an image column back. */
  showArt?: boolean;
  limit?: number;
  /** Row metadata line; defaults to the singles set/number subtitle. */
  subtitleFor?: (line: PortfolioLine | undefined, slice: ValueSlice) => string | null;
};

export default function HighestValueCards({
  lines,
  title = "Highest-value cards",
  noun = "cards",
  showArt = true,
  limit = TOP_CARDS,
  subtitleFor,
}: HighestValueCardsProps) {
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
    <Section title={title} meta={`top ${limit}`}>
      {cards.length === 0 ? (
        <EmptyNote>No {noun} to rank yet.</EmptyNote>
      ) : (
        <ol className="cg-cd-rank-list">
          {cards.slice(0, limit).map((slice, index) => {
            const line = lineByCardId.get(slice.key);
            return (
              <li key={slice.key}>
                <CardRowLink cardId={slice.key} className="cg-cd-rank-row">
                  <span className="cg-cd-rank-num">{index + 1}</span>
                  {showArt && (
                    <HoldingArt
                      imageUrl={line?.imageUrl ?? null}
                      name={slice.name}
                      cardId={slice.key}
                      size="xs"
                    />
                  )}
                  <RowIdentity
                    name={slice.name}
                    subtitle={
                      subtitleFor
                        ? subtitleFor(line, slice)
                        : line
                          ? holdingSubtitle(line)
                          : null
                    }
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
