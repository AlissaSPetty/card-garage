import { useMemo, useState } from "react";
import { fmtCents } from "./priceFormat";
import PaidFeatureLock from "./PaidFeatureLock";
import type { GradedSummaryRow } from "./gradedSummaries";
import {
  DEFAULT_GRADING_ASSUMPTIONS,
  breakEvenGradedPriceCents,
  computeGradingRoi,
  isHeadlineGrade,
  totalOutlayCents,
  type GradingRoiAssumptions,
} from "./gradingRoi";

export type GradingRoiPanelProps = {
  tierReady: boolean;
  /** Same gate as GradedPricesTable — this panel is derived from paid data. */
  gradedAllowed: boolean;
  sessionUserId: string | undefined;
  signInHref: string;
  gradedSummaries: GradedSummaryRow[];
  /** Higher of the raw sold average and TCGplayer market, per rawValueCents(). */
  rawValueCents: number | null;
  /** The signed-in user's cost basis for a raw copy, when they own one. */
  ownedCostBasisCents?: number | null;
};

function centsInput(value: number, onChange: (cents: number) => void, label: string) {
  return (
    <label className="roi-input">
      <span className="text-muted text-sm">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        value={(value / 100).toFixed(2)}
        onChange={(e) => {
          const n = Number.parseFloat(e.target.value);
          onChange(Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0);
        }}
      />
    </label>
  );
}

/**
 * "Is it worth grading?" — conditional net profit per grade, computed from the
 * graded sold aggregates already on this page. Paid-gated because every number
 * in it is derived from `graded_card_sold_summaries`, which free/anon read as
 * empty (RLS, migration 20260811000000).
 */
export default function GradingRoiPanel({
  tierReady,
  gradedAllowed,
  sessionUserId,
  signInHref,
  gradedSummaries,
  rawValueCents,
  ownedCostBasisCents,
}: GradingRoiPanelProps) {
  const [overrides, setOverrides] = useState<Partial<GradingRoiAssumptions>>({});
  const [showAllGrades, setShowAllGrades] = useState(false);
  const [showAssumptions, setShowAssumptions] = useState(false);

  // Cost basis wins when the user owns a raw copy — grading a card you already
  // hold is a different decision from buying one to grade.
  const defaultRawCost = ownedCostBasisCents ?? rawValueCents ?? 0;
  const assumptions: GradingRoiAssumptions = {
    ...DEFAULT_GRADING_ASSUMPTIONS,
    rawCostCents: defaultRawCost,
    ...overrides,
  };

  const rows = useMemo(
    () => computeGradingRoi(gradedSummaries, assumptions),
    [gradedSummaries, assumptions],
  );

  if (tierReady && !gradedAllowed) {
    return (
      <div className="cd-section">
        <div className="cd-section-head">
          <h3>Grading ROI</h3>
        </div>
        <PaidFeatureLock
          message="See what this card nets if you grade it — a paid feature."
          sessionUserId={sessionUserId}
          signInHref={signInHref}
          variant="centered"
        />
      </div>
    );
  }

  if (!gradedAllowed || rows.length === 0) return null;

  const visible = showAllGrades ? rows : rows.filter((r) => isHeadlineGrade(r.grade));
  if (visible.length === 0 && !showAllGrades) return null;
  const hiddenCount = rows.length - visible.length;
  const breakEven = breakEvenGradedPriceCents(assumptions);
  const set = (patch: Partial<GradingRoiAssumptions>) =>
    setOverrides((prev) => ({ ...prev, ...patch }));

  return (
    <div className="cd-section">
      <div className="cd-section-head">
        <h3>Grading ROI</h3>
        <span className="text-muted text-sm">
          {breakEven != null ? `break-even ${fmtCents(breakEven)}` : ""}
        </span>
      </div>

      <p className="text-muted text-sm cd-section-pad-sm">
        If this card comes back at each grade, here&apos;s what you&apos;d net after fees —
        starting from {fmtCents(assumptions.rawCostCents)} for the raw copy
        {ownedCostBasisCents != null ? " (your logged cost basis)" : ""} and{" "}
        {fmtCents(totalOutlayCents(assumptions))} all-in.
      </p>

      <div className="cd-market-table-wrap">
        <table className="market-pricing-table cd-market-table">
          <thead>
            <tr>
              <th scope="col">Grader</th>
              <th scope="col">Grade</th>
              <th scope="col" className="ta-right">Sells for</th>
              <th scope="col" className="ta-right">After fees</th>
              <th scope="col" className="ta-right">Profit</th>
              <th scope="col" className="ta-right">ROI</th>
              <th scope="col" className="ta-right">Sales</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={`${r.gradingCompany}-${r.grade}`}>
                <td>
                  <span className={`cd-grader-badge cd-grader-badge--${r.gradingCompany.toLowerCase()}`}>
                    {r.gradingCompany}
                  </span>
                </td>
                <td className="tabular-nums">{r.grade}</td>
                <td className="tabular-nums ta-right">
                  {fmtCents(r.gradedPriceCents)}
                  {r.lowConfidence && (
                    <span
                      className="text-muted cd-help-marker"
                      title="Low-confidence market estimate (thin recent sales)"
                    >
                      {" "}◦
                    </span>
                  )}
                </td>
                <td className="tabular-nums text-muted ta-right">{fmtCents(r.netProceedsCents)}</td>
                <td className={`tabular-nums ta-right ${r.profitCents >= 0 ? "roi-positive" : "roi-negative"}`}>
                  {r.profitCents >= 0 ? "+" : "−"}
                  {fmtCents(Math.abs(r.profitCents))}
                </td>
                <td className={`tabular-nums ta-right ${r.profitCents >= 0 ? "roi-positive" : "roi-negative"}`}>
                  {r.roi == null ? "—" : `${r.roi >= 0 ? "+" : "−"}${Math.abs(r.roi * 100).toFixed(0)}%`}
                </td>
                <td className="tabular-nums text-muted ta-right">{r.saleCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(hiddenCount > 0 || showAllGrades) && (
        <p className="cd-section-pad-sm">
          <button type="button" className="secondary" onClick={() => setShowAllGrades((v) => !v)}>
            {showAllGrades ? "Show top grades only" : `Show all grades (${hiddenCount} more)`}
          </button>
        </p>
      )}

      <p className="cd-section-pad-sm">
        <button type="button" className="secondary" onClick={() => setShowAssumptions((v) => !v)}>
          {showAssumptions ? "Hide assumptions" : "Adjust assumptions"}
        </button>
      </p>

      {showAssumptions && (
        <div className="roi-assumptions">
          {centsInput(assumptions.rawCostCents, (c) => set({ rawCostCents: c }), "Raw card cost")}
          {centsInput(assumptions.gradingFeeCents, (c) => set({ gradingFeeCents: c }), "Grading fee")}
          {centsInput(assumptions.shipToGraderCents, (c) => set({ shipToGraderCents: c }), "Ship to grader")}
          {centsInput(assumptions.returnShipCents, (c) => set({ returnShipCents: c }), "Return ship")}
          {centsInput(assumptions.shipToBuyerCents, (c) => set({ shipToBuyerCents: c }), "Ship to buyer")}
          <label className="roi-input">
            <span className="text-muted text-sm">Sale fees %</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={99}
              step="0.25"
              value={(assumptions.sellFeeRate * 100).toFixed(2)}
              onChange={(e) => {
                const n = Number.parseFloat(e.target.value);
                set({ sellFeeRate: Number.isFinite(n) ? Math.min(Math.max(n, 0), 99) / 100 : 0 });
              }}
            />
          </label>
        </div>
      )}

      <p className="text-muted text-sm cd-section-note">
        Grades are outcomes, not predictions — this shows what each grade would be worth, not
        which grade you&apos;ll get. Graded prices via PokemonPriceTracker; fees are editable
        estimates and default to common eBay/PSA rates, not live quotes. Raw card cost defaults to
        the higher of TCGplayer market and eBay sold (asking prices capped at TCGplayer), or your
        logged cost basis if you own a copy.
      </p>
    </div>
  );
}
