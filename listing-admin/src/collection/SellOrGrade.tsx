import { useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  CardRowLink,
  DeltaValue,
  EmptyNote,
  HoldingArt,
  LockedPanel,
  RowIdentity,
  SegmentedToggle,
  Section,
  SkeletonRows,
  ViewAllButton,
} from "./CollectionPrimitives";
import {
  DEFAULT_GRADING_ASSUMPTIONS,
  breakEvenGradedPriceCents,
  computeGradingRoi,
  type GradingRoiRow,
} from "../gradingRoi";
import {
  fmtDeltaDollars,
  fmtDollars,
  holdingKey,
  holdingSubtitle,
  holdingTag,
  isGraded,
} from "./collectionMetrics";
import {
  liquidityFor,
  liquidityLabel,
  type BinQuote,
  type GradedSummaryWithCard,
} from "./useCollectionInsights";

/**
 * SellOrGrade.tsx — module 7 of the Ledger design: the merged "what should I
 * do with this" table.
 *
 * Sell-now and grading candidates are one ranked list rather than two modules,
 * because they are the same decision seen from two sides. The toggle re-ranks;
 * **both metrics stay visible in every row in both modes**, so switching never
 * hides the number that would change your mind.
 *
 * The grading maths is conditional, never predictive: each row answers "if it
 * graded PSA 10, you net $X". Nothing here estimates what grade a card would
 * actually receive, and nothing should be added that does.
 *
 * Graded price data is paid-only and server-enforced (RLS, migration
 * 20260811000000), so a free viewer sees the module and its sell-side BIN
 * column — which is free product data — with the grading columns locked.
 */

const COLLAPSED_ROWS = 5;
const EXPANDED_ROWS = 15;

export type RankMode = "value" | "grade";

const MODE_OPTIONS: readonly { value: RankMode; label: string }[] = [
  { value: "value", label: "Highest value" },
  { value: "grade", label: "Grading candidate" },
];

export type SellOrGradeProps = {
  lines: readonly PortfolioLine[];
  binByHolding: ReadonlyMap<string, BinQuote>;
  salesByCard: ReadonlyMap<string, number>;
  gradedByCard: ReadonlyMap<string, GradedSummaryWithCard[]>;
  hasGradedAccess: boolean;
  /** The enrichment reads (BIN, 30 d sales, graded summaries) are still in flight. */
  isLoading?: boolean;
  mode: RankMode;
  onModeChange: (next: RankMode) => void;
};

type Candidate = {
  line: PortfolioLine;
  bin: BinQuote | null;
  /** BIN minus comp — negative means the market is asking less than your comp. */
  binGapCents: number | null;
  sales30d: number;
  /** Best-grade and second-grade ROI rows, when graded data is readable. */
  topGrade: GradingRoiRow | null;
  secondGrade: GradingRoiRow | null;
  breakEvenCents: number | null;
};

export default function SellOrGrade({
  lines,
  binByHolding,
  salesByCard,
  gradedByCard,
  hasGradedAccess,
  isLoading = false,
  mode,
  onModeChange,
}: SellOrGradeProps) {
  const [expanded, setExpanded] = useState(false);

  const candidates = useMemo<Candidate[]>(() => {
    return lines.slice(0, 60).map((line) => {
      const bin = binByHolding.get(holdingKey(line)) ?? null;
      const sales30d = salesByCard.get(line.cardId) ?? 0;

      // A slab is already graded — "should you grade this" is meaningless for
      // it, so those rows carry sell-side data only.
      const roiRows =
        isGraded(line) || line.isSealed || line.unitValueCents == null
          ? []
          : computeGradingRoi(gradedByCard.get(line.cardId) ?? [], {
              ...DEFAULT_GRADING_ASSUMPTIONS,
              // A copy you already own is priced at what you paid when you
              // logged it, else at its raw market value.
              rawCostCents: line.costBasisUnitCents ?? line.unitValueCents,
            }).filter((row) => Number.parseFloat(row.grade) >= 9);

      return {
        line,
        bin,
        binGapCents:
          bin == null || line.unitValueCents == null
            ? null
            : bin.priceCents - line.unitValueCents,
        sales30d,
        topGrade: roiRows[0] ?? null,
        secondGrade: roiRows[1] ?? null,
        breakEvenCents:
          roiRows.length === 0
            ? null
            : breakEvenGradedPriceCents({
                ...DEFAULT_GRADING_ASSUMPTIONS,
                rawCostCents: line.costBasisUnitCents ?? line.unitValueCents ?? 0,
              }),
      };
    });
  }, [lines, binByHolding, salesByCard, gradedByCard]);

  const ranked = useMemo(() => {
    const sorted = candidates.slice();
    if (mode === "grade") {
      // Rank by grading upside. Rows with no graded data sort last rather than
      // as zero profit — "unknown" and "breaks even" are different answers.
      sorted.sort((a, b) => {
        const av = a.topGrade?.profitCents ?? -Infinity;
        const bv = b.topGrade?.profitCents ?? -Infinity;
        return bv - av;
      });
    } else {
      sorted.sort((a, b) => (b.line.unitValueCents ?? 0) - (a.line.unitValueCents ?? 0));
    }
    return sorted.slice(0, EXPANDED_ROWS);
  }, [candidates, mode]);

  const liquidValueCents = useMemo(
    () =>
      lines.reduce(
        (sum, line) =>
          liquidityFor(salesByCard.get(line.cardId)) === "liquid" ? sum + line.lineTotalCents : sum,
        0,
      ),
    [lines, salesByCard],
  );
  const totalValueCents = useMemo(
    () => lines.reduce((sum, line) => sum + line.lineTotalCents, 0),
    [lines],
  );

  const visible = expanded ? ranked : ranked.slice(0, COLLAPSED_ROWS);

  // Every column past the comp — BIN, liquidity, grading ROI — comes from the
  // enrichment reads. Until the FIRST of them lands the table would be a wall
  // of dashes, which reads as "no data exists" rather than "not here yet". A
  // refetch over data already in hand keeps the table up.
  const pendingEnrichment =
    isLoading && binByHolding.size === 0 && salesByCard.size === 0 && gradedByCard.size === 0;

  return (
    <Section
      title="Sell or grade"
      meta={
        liquidValueCents > 0 ? (
          <>
            <i className="cg-cd-dot" aria-hidden="true" /> liquid value{" "}
            {fmtDollars(liquidValueCents)} of {fmtDollars(totalValueCents)}
          </>
        ) : null
      }
      control={
        <SegmentedToggle
          options={MODE_OPTIONS}
          value={mode}
          onChange={onModeChange}
          ariaLabel="Rank holdings by"
          size="sm"
        />
      }
      footer={
        <>
          <ViewAllButton
            expanded={expanded}
            hiddenCount={ranked.length - COLLAPSED_ROWS}
            onToggle={() => setExpanded((open) => !open)}
          />
          <p className="cg-cd-foot-note">
            Grading figures are conditional — they say what a copy would net{" "}
            <em>if</em> it came back at that grade, never what grade it would get. Net of the
            grading fee, both shipping legs and a{" "}
            {(DEFAULT_GRADING_ASSUMPTIONS.sellFeeRate * 100).toFixed(2)}% sale fee. Adjust the
            assumptions on any card&apos;s detail page.
          </p>
        </>
      }
    >
      {pendingEnrichment ? (
        <SkeletonRows count={5} />
      ) : ranked.length === 0 ? (
        <EmptyNote>Add a card to your collection to see what it&apos;s worth doing.</EmptyNote>
      ) : (
        <div className="cg-cd-table-scroll">
          <table className="cg-cd-table cg-cd-sg-table">
            <thead>
              <tr>
                <th scope="col" className="cg-cd-th-art">
                  <span className="sr-only">Card art</span>
                </th>
                <th scope="col">Holding</th>
                <th scope="col" className="cg-cd-num">
                  Your comp
                </th>
                <th scope="col" className="cg-cd-num">
                  Lowest BIN
                </th>
                <th scope="col" className="cg-cd-num">
                  Net at best grade
                </th>
                <th scope="col" className="cg-cd-num">
                  Next grade down
                </th>
                <th scope="col" className="cg-cd-num">
                  Break-even sale
                </th>
                <th scope="col" className="cg-cd-num">
                  Liquidity
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((candidate) => (
                <CandidateRow
                  key={holdingKey(candidate.line)}
                  candidate={candidate}
                  hasGradedAccess={hasGradedAccess}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!hasGradedAccess && (
        <LockedPanel>
          Graded prices — and the &ldquo;what would this net if it graded&rdquo; maths built on
          them — are a Collector Pro feature. Your comps, live asking prices and liquidity above
          stay free.
        </LockedPanel>
      )}
    </Section>
  );
}

function CandidateRow({
  candidate,
  hasGradedAccess,
}: {
  candidate: Candidate;
  hasGradedAccess: boolean;
}) {
  const { line, bin, binGapCents, sales30d, topGrade, secondGrade, breakEvenCents } = candidate;
  const liquidity = liquidityFor(sales30d);
  const alreadyGraded = isGraded(line);

  return (
    <tr>
      <td className="cg-cd-td-art">
        <HoldingArt
          imageUrl={line.imageUrl}
          name={line.name}
          cardId={line.cardId}
          size="xs"
        />
      </td>
      <td>
        <CardRowLink cardId={line.cardId} className="cg-cd-cell-link">
          <RowIdentity
            name={line.name}
            subtitle={holdingSubtitle(line)}
            tag={holdingTag(line)}
            tagTone={alreadyGraded ? "grade" : "finish"}
          />
        </CardRowLink>
      </td>
      <td className="cg-cd-num cg-cd-figure">{fmtDollars(line.unitValueCents)}</td>
      <td className="cg-cd-num">
        {bin == null ? (
          <span className="cg-cd-muted">—</span>
        ) : (
          // A BIN below your comp is the sell-side warning, so it reads as a
          // loss colour; above your comp is headroom.
          <DeltaValue value={binGapCents == null ? null : -binGapCents}>
            {fmtDollars(bin.priceCents)}
          </DeltaValue>
        )}
      </td>
      {!hasGradedAccess ? (
        <td className="cg-cd-num cg-cd-locked-cell" colSpan={3}>
          <span className="cg-cd-lock-glyph" aria-hidden="true">
            🔒
          </span>{" "}
          Pro
        </td>
      ) : alreadyGraded ? (
        <td className="cg-cd-num cg-cd-muted" colSpan={3}>
          already graded
        </td>
      ) : (
        <>
          <td className="cg-cd-num">
            {topGrade == null ? (
              <span className="cg-cd-muted">—</span>
            ) : (
              <DeltaValue value={topGrade.profitCents}>
                <span className="cg-cd-grade-label">
                  {topGrade.gradingCompany} {topGrade.grade}
                </span>{" "}
                {fmtDeltaDollars(topGrade.profitCents)}
              </DeltaValue>
            )}
          </td>
          <td className="cg-cd-num">
            {secondGrade == null ? (
              <span className="cg-cd-muted">—</span>
            ) : (
              <DeltaValue value={secondGrade.profitCents}>
                <span className="cg-cd-grade-label">
                  {secondGrade.gradingCompany} {secondGrade.grade}
                </span>{" "}
                {fmtDeltaDollars(secondGrade.profitCents)}
              </DeltaValue>
            )}
          </td>
          <td className="cg-cd-num cg-cd-muted">
            {breakEvenCents == null ? "—" : fmtDollars(breakEvenCents)}
          </td>
        </>
      )}
      <td className="cg-cd-num">
        <span
          className={`cg-cd-liq cg-cd-liq--${liquidity}`}
          title={
            liquidity === "liquid"
              ? `${sales30d} observed sales in the last 30 days — easy to move at the going price.`
              : liquidity === "slow"
                ? `${sales30d} observed ${sales30d === 1 ? "sale" : "sales"} in the last 30 days.`
                : "No sales observed in the last 30 days."
          }
        >
          {liquidityLabel(liquidity)}
        </span>
      </td>
    </tr>
  );
}
