import { useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  EmptyNote,
  HoldingArt,
  MeterBar,
  RowIdentity,
  Section,
  ViewAllButton,
} from "./CollectionPrimitives";
import {
  barPctOfLeader,
  fmtDollars,
  holdingSubtitle,
  valueByGroup,
  type ValueSlice,
} from "./collectionMetrics";

/**
 * ValueBreakdowns.tsx — module 5 of the Ledger design: the three ranked
 * "where is my money" lists.
 *
 * Series and sets render as labelled magnitude bars sized as a share OF THE
 * LEADER, not of the portfolio: the question these answer is "how do my sets
 * compare to each other", and scaling to the portfolio total would flatten
 * every bar into invisibility for a diversified collection. The donut beside
 * them already carries share-of-total.
 *
 * Bars use a single hue with the leader emphasised — an ordinal encoding, not
 * a categorical one. Rank is the only thing being encoded, so more than one
 * hue would imply a distinction that is not there.
 */

const COLLAPSED_ROWS = 6;
const EXPANDED_ROWS = 20;
const TOP_CARDS = 10;

export type ValueBreakdownsProps = {
  lines: readonly PortfolioLine[];
};

export default function ValueBreakdowns({ lines }: ValueBreakdownsProps) {
  const series = useMemo(() => valueByGroup(lines, "series"), [lines]);
  const sets = useMemo(() => valueByGroup(lines, "set"), [lines]);
  const cards = useMemo(() => valueByGroup(lines, "card"), [lines]);

  // One representative holding per card, so the ranked card list can show art
  // and a subtitle without another lookup structure.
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
    <div className="cg-cd-breakdowns">
      <RankedBars
        title="Highest-value series"
        slices={series}
        meta={(slice) =>
          `${slice.setCount} ${slice.setCount === 1 ? "set" : "sets"} · ${slice.cardCount}`
        }
        tone="accent"
      />
      <RankedBars
        title="Highest-value sets"
        slices={sets}
        meta={(slice) => `${slice.cardCount} ${slice.cardCount === 1 ? "card" : "cards"}`}
        tone="neutral"
      />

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
    </div>
  );
}

/**
 * A ranked bar list with an in-place VIEW ALL. Expansion is capped at
 * EXPANDED_ROWS — a collector with 200 sets does not want 200 bars, and the
 * donut's remainder segment already accounts for the tail's value.
 */
function RankedBars({
  title,
  slices,
  meta,
  tone,
}: {
  title: string;
  slices: readonly ValueSlice[];
  meta: (slice: ValueSlice) => string;
  tone: "accent" | "neutral";
}) {
  const [expanded, setExpanded] = useState(false);
  const leader = slices[0]?.valueCents ?? 0;
  const limit = expanded ? EXPANDED_ROWS : COLLAPSED_ROWS;
  const visible = slices.slice(0, limit);
  const hidden = Math.max(0, Math.min(slices.length, EXPANDED_ROWS) - COLLAPSED_ROWS);

  return (
    <Section
      title={title}
      tone="raised"
      footer={
        <ViewAllButton
          expanded={expanded}
          hiddenCount={hidden}
          onToggle={() => setExpanded((open) => !open)}
          labelWhenCollapsed={`View all ${slices.length} →`}
        />
      }
    >
      {slices.length === 0 ? (
        <EmptyNote>Nothing here yet.</EmptyNote>
      ) : (
        <ul className="cg-cd-bar-list">
          {visible.map((slice, index) => (
            <li key={slice.key} className="cg-cd-bar-row">
              <div className="cg-cd-bar-head">
                <span className="cg-cd-bar-name">{slice.name}</span>
                <span className="cg-cd-bar-value">{fmtDollars(slice.valueCents)}</span>
              </div>
              <div className="cg-cd-bar-track-row">
                <MeterBar
                  pct={barPctOfLeader(slice.valueCents, leader)}
                  tone={index === 0 ? tone : "neutral"}
                  size="sm"
                />
                <span className="cg-cd-bar-meta">{meta(slice)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
