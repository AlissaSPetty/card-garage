import { useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  DeltaValue,
  EmptyNote,
  RowIdentity,
  Section,
  ViewAllButton,
} from "./CollectionPrimitives";
import { formatMonths } from "./SealedHero";
import { heldLongest, medianHoldMonths } from "./sealedMetrics";
import { fmtPct } from "./collectionMetrics";

/**
 * HeldLongest.tsx — module 2.8b of the sealed handoff, beside Movers today.
 *
 * The sealed-specific module: sealed is a hold-time story in a way singles is
 * not, so "what have I been sitting on longest, and has it done anything"
 * earns a panel. Text-first with no thumbnails, like every sealed list.
 *
 * Holdings with no acquisition date are omitted rather than sorted last — a row
 * with no hold time has no place in a ranking of hold time, and showing it as
 * "0 months" would invent a fact.
 */

const COLLAPSED_ROWS = 5;
const EXPANDED_ROWS = 15;

export type HeldLongestProps = {
  lines: readonly PortfolioLine[];
  /** Read-only scope chip, so this panel's scope is never ambiguous. */
  scopeChip?: string | null;
  /** Injected in tests; defaults to now. */
  nowMs?: number;
};

export default function HeldLongest({ lines, scopeChip = null, nowMs }: HeldLongestProps) {
  const [expanded, setExpanded] = useState(false);
  const now = nowMs ?? Date.now();

  const ranked = useMemo(() => heldLongest(lines, EXPANDED_ROWS, now), [lines, now]);
  const median = useMemo(() => medianHoldMonths(lines, now), [lines, now]);
  const visible = expanded ? ranked : ranked.slice(0, COLLAPSED_ROWS);

  return (
    <Section
      title="Held longest"
      tone="raised"
      meta={scopeChip ? <span className="cg-cd-scope-chip">{scopeChip}</span> : null}
      footer={
        <>
          <ViewAllButton
            expanded={expanded}
            hiddenCount={ranked.length - COLLAPSED_ROWS}
            onToggle={() => setExpanded((open) => !open)}
          />
          {median != null && (
            <span className="cg-cd-bar-footnote">
              Median hold {formatMonths(median)}.
            </span>
          )}
        </>
      }
    >
      {ranked.length === 0 ? (
        <EmptyNote>
          Hold time appears once a holding records when it was acquired. Adding a product logs
          today&apos;s date.
        </EmptyNote>
      ) : (
        <ul className="cg-cd-mover-list">
          {visible.map((entry) => (
            <li key={`${entry.line.cardId}::${entry.line.cardType}`}>
              <CardRowLink cardId={entry.line.cardId} className="cg-cd-mover-row">
                <RowIdentity
                  name={entry.line.name}
                  subtitle={
                    entry.line.quantity > 1 ? `${entry.line.quantity} owned` : null
                  }
                />
                <span className="cg-cd-mover-figures">
                  <span className="cg-cd-mover-price">{formatMonths(entry.months)}</span>
                  {entry.growthPct == null ? (
                    <span className="cg-cd-muted">— since added</span>
                  ) : (
                    <DeltaValue value={entry.growthPct} className="cg-cd-mover-delta">
                      {fmtPct(entry.growthPct, 0)} since added
                    </DeltaValue>
                  )}
                </span>
              </CardRowLink>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
