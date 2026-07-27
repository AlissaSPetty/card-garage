import { useMemo } from "react";
import { Link } from "react-router-dom";
import type { PortfolioLine } from "../usePortfolioValuation";
import { EmptyNote, SegmentedToggle, Section } from "./CollectionPrimitives";
import {
  concentrationNote,
  fmtDollars,
  valueByGroup,
  withRemainder,
  type GroupingMode,
  type ValueSlice,
} from "./collectionMetrics";

/**
 * WhereValueSits.tsx — module 4 of the Ledger design: concentration at a
 * glance, with a switchable grouping.
 *
 * The donut is a conic-gradient ring rather than SVG arcs — five segments with
 * no per-segment interaction do not justify path maths, and the gradient scales
 * cleanly at any size.
 *
 * Colour convention, inherited from the app's existing chart rules: segments
 * are ordinal (violet leader, then green, then a descending grey ramp), and
 * every legend row prints its own value and share. On dark surfaces this
 * palette sits close enough in contrast that colour alone must not carry the
 * reading — do not strip the printed values.
 */

/** Segments before the tail is folded into an explicit remainder. */
const DONUT_SEGMENTS = 5;

const SEGMENT_TONES = ["accent", "positive", "grey1", "grey2", "grey3"] as const;

const GROUPING_OPTIONS: readonly { value: GroupingMode; label: string }[] = [
  { value: "series", label: "Series" },
  { value: "set", label: "Set" },
  { value: "card", label: "Card" },
];

export type WhereValueSitsProps = {
  lines: readonly PortfolioLine[];
  totalValueCents: number;
  grouping: GroupingMode;
  onGroupingChange: (next: GroupingMode) => void;
};

export default function WhereValueSits({
  lines,
  totalValueCents,
  grouping,
  onGroupingChange,
}: WhereValueSitsProps) {
  const allSlices = useMemo(() => valueByGroup(lines, grouping), [lines, grouping]);
  const slices = useMemo(() => withRemainder(allSlices, DONUT_SEGMENTS), [allSlices]);
  const note = useMemo(() => concentrationNote(lines), [lines]);

  return (
    <Section
      title="Where value sits"
      control={
        <SegmentedToggle
          options={GROUPING_OPTIONS}
          value={grouping}
          onChange={onGroupingChange}
          ariaLabel="Group value by"
          size="sm"
        />
      }
      footer={note}
      className="cg-cd-donut-section"
    >
      {allSlices.length === 0 ? (
        <EmptyNote>Nothing to break down yet.</EmptyNote>
      ) : (
        <div className="cg-cd-donut-body">
          <div
            className="cg-cd-donut"
            style={{ background: conicGradient(slices) }}
            role="img"
            aria-label={donutSummary(slices, grouping)}
          >
            <span className="cg-cd-donut-hole">
              <span className="cg-cd-donut-total">{fmtDollars(totalValueCents)}</span>
              <span className="cg-cd-donut-caption">
                {allSlices.length} {groupingNoun(grouping, allSlices.length)}
              </span>
            </span>
          </div>

          <ul className="cg-cd-donut-legend">
            {slices.map((slice, index) => (
              <li key={slice.key} className="cg-cd-donut-legend-row">
                <i className={`cg-cd-swatch cg-cd-swatch--${SEGMENT_TONES[index]}`} />
                <span className="cg-cd-donut-legend-name">
                  {grouping === "card" && slice.key !== "__remainder__" ? (
                    <Link to={`/card/${slice.key}`}>{slice.name}</Link>
                  ) : (
                    slice.name
                  )}
                </span>
                <span className="cg-cd-donut-legend-value">{fmtDollars(slice.valueCents)}</span>
                <span className="cg-cd-donut-legend-share">{Math.round(slice.pct)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

/**
 * Build the ring. Stops are cumulative percentages; the last segment is pinned
 * to 100% so floating-point drift can never leave a hairline gap in the ring.
 */
function conicGradient(slices: readonly ValueSlice[]): string {
  const stops: string[] = [];
  let cursor = 0;
  slices.forEach((slice, index) => {
    const start = cursor;
    cursor = index === slices.length - 1 ? 100 : cursor + slice.pct;
    stops.push(
      `var(--cd-seg-${SEGMENT_TONES[index]}) ${start.toFixed(3)}% ${cursor.toFixed(3)}%`,
    );
  });
  return `conic-gradient(${stops.join(",")})`;
}

function groupingNoun(grouping: GroupingMode, count: number): string {
  if (grouping === "series") return count === 1 ? "series" : "series";
  if (grouping === "set") return count === 1 ? "set" : "sets";
  return count === 1 ? "card" : "cards";
}

function donutSummary(slices: readonly ValueSlice[], grouping: GroupingMode): string {
  const parts = slices.map((s) => `${s.name} ${Math.round(s.pct)}%`);
  return `Value by ${grouping}: ${parts.join(", ")}`;
}
