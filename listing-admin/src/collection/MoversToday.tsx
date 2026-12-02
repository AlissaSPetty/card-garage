import { useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  DeltaValue,
  EmptyNote,
  HoldingArt,
  RowIdentity,
  Section,
  Sparkline,
  ViewAllButton,
} from "./CollectionPrimitives";
import {
  directionOf,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  holdingSubtitle,
  launchWeekCaption,
  launchWeekUncountedCards,
  netTodayCents,
  sparklinePoints,
  topMovers,
} from "./collectionMetrics";

/**
 * MoversToday.tsx — module 6 of the Ledger design.
 *
 * The 24-hour TCGplayer move for owned cards, biggest absolute move first.
 * Gains and drops share one list on purpose: the reader's question is "what
 * moved", and a separate "drops" heading is the one people scroll past.
 *
 * The move is a card-level figure (the catalog materializes one delta per
 * card, not per finish), so a card held in three finishes contributes once —
 * the alternative triples one card's move in the net total.
 *
 * The per-row sparkline is a 90-day TCGplayer series and therefore a paid
 * feature; without it the row still carries price and delta, which is the
 * information the module exists for.
 */

const COLLAPSED_ROWS = 5;
const EXPANDED_ROWS = 15;

export type MoversTodayProps = {
  lines: readonly PortfolioLine[];
  sparklineByCard: ReadonlyMap<string, number[]>;
  /** Sealed is text-first by design — do not add an image column back. */
  showArt?: boolean;
  /**
   * A read-only scope chip (OWNED ONLY / ALL TRACKED). The module is not
   * itself toggleable, so the handoff requires it state its scope rather than
   * leave the reader to infer it from a control elsewhere on the page.
   */
  scopeChip?: string | null;
  emptyNote?: string;
};

export default function MoversToday({
  lines,
  sparklineByCard,
  showArt = true,
  scopeChip = null,
  emptyNote = "Nothing in your collection moved today. Prices refresh nightly from TCGplayer.",
}: MoversTodayProps) {
  const [expanded, setExpanded] = useState(false);
  const movers = useMemo(() => topMovers(lines, EXPANDED_ROWS), [lines]);
  const net = useMemo(() => netTodayCents(lines), [lines]);
  const launchCaption = useMemo(() => launchWeekCaption(launchWeekUncountedCards(lines)), [lines]);
  const visible = expanded ? movers : movers.slice(0, COLLAPSED_ROWS);

  return (
    <Section
      title="Movers today"
      tone="raised"
      meta={
        <>
          {scopeChip && <span className="cg-cd-scope-chip">{scopeChip}</span>}
          {net != null && (
            <>
              net <DeltaValue value={net}>{fmtDeltaDollars(net)}</DeltaValue>
            </>
          )}
        </>
      }
      footer={
        <ViewAllButton
          expanded={expanded}
          hiddenCount={movers.length - COLLAPSED_ROWS}
          onToggle={() => setExpanded((open) => !open)}
        />
      }
    >
      {launchCaption && <p className="cg-cd-hero-footnote">{launchCaption}</p>}
      {movers.length === 0 ? (
        <EmptyNote>{emptyNote}</EmptyNote>
      ) : (
        <ul className="cg-cd-mover-list">
          {visible.map((mover) => {
            const values = sparklineByCard.get(mover.line.cardId);
            const direction = directionOf(mover.deltaCents);
            return (
              <li key={mover.line.cardId}>
                <CardRowLink cardId={mover.line.cardId} className="cg-cd-mover-row">
                  {showArt && (
                    <HoldingArt
                      imageUrl={mover.line.imageUrl}
                      name={mover.line.name}
                      cardId={mover.line.cardId}
                      size="xs"
                    />
                  )}
                  <RowIdentity
                    name={mover.line.name}
                    subtitle={holdingSubtitle(mover.line)}
                  />
                  {values && values.length >= 2 && (
                    <Sparkline
                      points={sparklinePoints(values, 78, 22)}
                      direction={direction}
                      title={`${mover.line.name} price trend, past 90 days`}
                    />
                  )}
                  <span className="cg-cd-mover-figures">
                    <span className="cg-cd-mover-price">
                      {fmtDollars(mover.line.unitValueCents)}
                    </span>
                    <DeltaValue value={mover.deltaCents} className="cg-cd-mover-delta">
                      {fmtDeltaDollars(mover.deltaCents)}
                      {mover.deltaPct != null && (
                        <span className="cg-cd-mover-pct"> {fmtPct(mover.deltaPct, 0)}</span>
                      )}
                    </DeltaValue>
                  </span>
                </CardRowLink>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
