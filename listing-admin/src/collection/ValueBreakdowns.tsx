import { useMemo, useState, type ReactNode } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import { EmptyNote, MeterBar, Section, ViewAllButton } from "./CollectionPrimitives";
import { barPctOfLeader, fmtDollars, valueByGroup, type ValueSlice } from "./collectionMetrics";

/**
 * ValueBreakdowns.tsx — module 5 of the Ledger design: the ranked
 * "where is my money" lists. The card-level ranking lives in
 * `HighestValueCards.tsx`, beside the donut.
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

export type ValueBreakdownsProps = {
  lines: readonly PortfolioLine[];
};

export default function ValueBreakdowns({ lines }: ValueBreakdownsProps) {
  const series = useMemo(() => valueByGroup(lines, "series"), [lines]);
  const sets = useMemo(() => valueByGroup(lines, "set"), [lines]);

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
    </div>
  );
}

/**
 * A ranked bar list with an in-place VIEW ALL. Expansion is capped at
 * EXPANDED_ROWS — a collector with 200 sets does not want 200 bars, and the
 * donut's remainder segment already accounts for the tail's value.
 *
 * Exported so the Sealed scope can render its single "Value by product line"
 * panel from the same component rather than a near-copy.
 */
export function RankedBars({
  title,
  slices,
  meta,
  tone,
  emptyNote = "Nothing here yet.",
  footerNote,
}: {
  title: string;
  slices: readonly ValueSlice[];
  meta: (slice: ValueSlice) => string;
  tone: "accent" | "neutral";
  emptyNote?: string;
  /**
   * An extra line under the VIEW ALL — the sealed panel's premium-over-MSRP
   * count. Renders only when supplied, because MSRP coverage is effectively
   * nil (`retail_price_cents` is hand-entered with no ingest writer) and a
   * zero-filled row would read as a finding rather than as no data.
   */
  footerNote?: ReactNode;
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
        <>
          <ViewAllButton
            expanded={expanded}
            hiddenCount={hidden}
            onToggle={() => setExpanded((open) => !open)}
            labelWhenCollapsed={`View all ${slices.length} →`}
          />
          {footerNote != null && <span className="cg-cd-bar-footnote">{footerNote}</span>}
        </>
      }
    >
      {slices.length === 0 ? (
        <EmptyNote>{emptyNote}</EmptyNote>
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
