import { useState } from "react";
import { gradedDisplayPriceCents, type GradedSummaryRow } from "../gradedSummaries";
import { timeAgo } from "../timeAgo";
import { Btn, Chip, ChipRow, ConfidenceBars, cx, ErrorState, SkeletonList } from "../ui";
import type { CardView } from "./cardView";
import type { Grade } from "./CardHero";
import { price } from "./model";

const FIRST = 5;
const TREND: Record<string, string> = { up: "going up", down: "going down", stable: "steady", flat: "steady" };
const LEVEL: Record<string, 1 | 2 | 3> = { low: 1, medium: 2, high: 3 };
const SHORT = { 1: "Low", 2: "Medium", 3: "High" } as const;

export const sameGrade = (a: Grade | null, r: GradedSummaryRow) =>
  a != null && a.company === r.grading_company && a.grade === r.grade;

/** What each grade sells for. Tapping one makes it the page's price. */
export function GradedPrices({
  view,
  grade,
  onGrade,
}: {
  view: CardView;
  grade: Grade | null;
  onGrade: (g: Grade) => void;
}) {
  const { graded, gradedReady, gradedError, retryGraded } = view;
  const [company, setCompany] = useState("All");
  const [all, setAll] = useState(false);
  if (gradedError) {
    return (
      <ErrorState title="Graded prices didn’t load" onRetry={retryGraded}>
        Check your connection and try again.
      </ErrorState>
    );
  }
  if (!gradedReady) return <SkeletonList count={5} label="Loading graded prices" />;
  const companies = [...new Set(graded.map((r) => r.grading_company))];
  const rows = company === "All" ? graded : graded.filter((r) => r.grading_company === company);
  const shown = all ? rows : rows.slice(0, FIRST);
  const newest = graded.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), "");
  return (
    <section aria-label="Graded prices">
      {graded.length === 0 ? (
        <p className="cx-sub cp-gap">We haven’t seen a graded copy sell yet.</p>
      ) : (
        <>
          {companies.length > 1 && (
            <ChipRow label="Grading company">
              {["All", ...companies].map((c) => (
                <Chip key={c} pressed={c === company} onClick={() => setCompany(c)}>
                  {c}
                </Chip>
              ))}
            </ChipRow>
          )}
          <ul className="cp-grades">
            {shown.map((r) => {
              const cents = gradedDisplayPriceCents(r);
              const on = sameGrade(grade, r);
              const level = LEVEL[r.smart_price_confidence ?? ""] ?? (r.sale_count < 3 ? 1 : 2);
              return (
                <li key={`${r.grading_company} ${r.grade}`}>
                  <button
                    type="button"
                    className={cx("cx-row cx-row--tap cp-grade-row", on && "is-on")}
                    aria-pressed={on}
                    onClick={() => onGrade({ company: r.grading_company, grade: r.grade })}
                  >
                    <span className="cp-grade">
                      {r.grading_company} {r.grade}
                    </span>
                    <span className="cx-row-main cx-row-sub">
                      {r.sale_count} sale{r.sale_count === 1 ? "" : "s"}
                      {r.market_trend && TREND[r.market_trend] ? `, ${TREND[r.market_trend]}` : ""}
                    </span>
                    <span className="cx-row-right">
                      <span className="cx-row-title">{cents == null ? "No price yet" : price(cents)}</span>
                      <ConfidenceBars level={level} label={SHORT[level]} />
                    </span>
                    {on && (
                      <span className="cx-row-sub cp-grade-more">
                        {[
                          r.average_price_cents != null && `Average price ${price(r.average_price_cents)}.`,
                          r.min_price_cents != null &&
                            r.max_price_cents != null &&
                            r.min_price_cents !== r.max_price_cents &&
                            `Sold from ${price(r.min_price_cents)} to ${price(r.max_price_cents)}.`,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > FIRST && (
            <Btn variant="quiet" block onClick={() => setAll((v) => !v)}>
              {all ? "Show fewer grades" : `Show ${rows.length - FIRST} more grade${rows.length - FIRST === 1 ? "" : "s"}`}
            </Btn>
          )}
          {newest && <p className="cx-sub cp-fine">eBay sales, updated {timeAgo(newest)}.</p>}
        </>
      )}
    </section>
  );
}
