import { useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { relativeTime } from "../adminTime";
import { fmtCents } from "../priceFormat";
import {
  buildGuardRejectionNotes,
  guardDailyTitle,
  guardStatus,
  launchWeekSplitLabel,
  pctOf,
  refusalRateText,
  trendPct,
  withOtherBucket,
  type GuardRejectionBreakdownRow,
  type GuardRejectionSummary,
} from "../guardRejectionNotes";
import { supabase } from "../supabaseClient";
import { LoadError, useLoadError } from "./LoadError";
import { soldSourceLabel } from "./soldFreshness";

type GuardRejectionRow = {
  id: string;
  pokemon_card_image_id: string;
  card_type: string;
  source: string;
  rejected_average_cents: number | null;
  sample_size: number | null;
  baseline_market_cents: number | null;
  baseline_low_cents: number | null;
  baseline_high_cents: number | null;
  rejected_at: string;
};

// launch_week_count: appended by 20261107000000; optional until it is applied.
type GuardDailyRow = { day: string; count: number; launch_week_count?: number | null };

/**
 * Band-side colors, keyed by the SQL view's label: by meaning, never by
 * rank. If the mix shifts and "too low" becomes the biggest slice, it keeps its
 * own color instead of inheriting the leader's.
 *
 * Two hues + a neutral: the neutral is for "no usable baseline", which is an
 * absence of data rather than a third finding, so it deliberately reads gray.
 * The two real hues are validated for CVD separation and contrast in both
 * themes: see the .guard-widget palette block in styles.css.
 */
const GUARD_BAND_COLORS: Record<string, string> = {
  "above 400% of baseline": "var(--gw-series-1)",
  "below 25% of baseline": "var(--gw-series-2)",
  "no usable baseline": "var(--gw-neutral)",
  "inside band": "var(--gw-neutral)",
};

/** 1,284 → "1,284"; 15,700 → "15.7K". Keeps big tile values from wrapping. */
function compactNum(n: number): string {
  if (n < 10_000) return n.toLocaleString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/**
 * "of which N launch week" under a guard-rejection KPI (price-discovery PR 8).
 * Renders nothing when the count is absent or zero.
 */
function LaunchWeekSplit({ n, total }: { n: number | null | undefined; total: number }) {
  const label = launchWeekSplitLabel(n, total);
  if (!label) return null;
  return (
    <span
      className="gw-kpi-sub"
      title="Refused while the card's set was in presale or release week (days 0-7), when the TCG anchor is not yet a settled price."
    >
      {label}
    </span>
  );
}

/** Breakdown panels, in the order to read them. A note says what is normal for that panel. */
const GUARD_DIMENSIONS: { key: string; title: string; note?: string }[] = [
  {
    key: "baseline_price",
    title: "Card value",
  },
  {
    key: "source",
    title: "Price source",
    note: "Browse estimate reads asking prices, so it over-reads on cheap cards.",
  },
  {
    key: "card_set",
    title: "Set",
    note: "Tracks whichever set the newest-release enqueuer is feeding.",
  },
  { key: "finish", title: "Finish", note: "Expect this to track catalog mix." },
];

/**
 * Recalculated on every visit, per operator request: these are cheap aggregate
 * views. Both queries share this, because the details show percentages of the
 * summary's 30-day total.
 */
const GUARD_REFRESH = { staleTime: 0, refetchOnMount: "always", refetchInterval: 120_000 } as const;

const WARNING = {
  rate: "Refusal rate is high. Check the breakdown for one set or source driving it.",
  inside_band: "Refused prices fall inside the allowed range. The guard and this report disagree.",
};

const int = (n: number) => n.toLocaleString("en-US");

function KpiTiles({ summary }: { summary: GuardRejectionSummary }) {
  const trend = trendPct(summary.total_7d, summary.total_prev_7d);
  return (
    <div className="gw-hero-row">
      <div className="gw-kpis">
        <div className="gw-kpi">
          <span className="gw-kpi-value">{compactNum(summary.total_24h)}</span>
          <span className="gw-kpi-label">24 hours</span>
          <LaunchWeekSplit
            n={summary.launch_week_24h}
            total={summary.total_24h}
          />
        </div>
        <div className="gw-kpi">
          <span className="gw-kpi-value">
            {compactNum(summary.total_7d)}
            {trend !== null && (
              <span
                className={`gw-delta ${trend > 0 ? "gw-delta--up" : "gw-delta--down"}`}
              >
                {trend > 0 ? "▲" : "▼"}
                {Math.abs(trend) >= 999
                  ? "999+"
                  : Math.abs(trend).toFixed(0)}
                %
              </span>
            )}
          </span>
          <span className="gw-kpi-label">
            7 days{trend !== null ? " vs prior" : ""}
          </span>
          <LaunchWeekSplit
            n={summary.launch_week_7d}
            total={summary.total_7d}
          />
        </div>
        <div className="gw-kpi">
          <span className="gw-kpi-value">{compactNum(summary.total_30d)}</span>
          <span className="gw-kpi-label">30 days</span>
          <LaunchWeekSplit
            n={summary.launch_week_30d}
            total={summary.total_30d}
          />
        </div>
        <div className="gw-kpi">
          <span className="gw-kpi-value">
            {compactNum(summary.distinct_cards_30d)}
          </span>
          <span className="gw-kpi-label">cards affected</span>
        </div>
        <div className="gw-kpi">
          <span className="gw-kpi-value">
            {summary.ratio_p50 != null ? `${summary.ratio_p50.toFixed(1)}×` : "\u2014"}
          </span>
          <span
            className="gw-kpi-label"
            title={
              summary.ratio_p90 != null
                ? `p90 ${summary.ratio_p90.toFixed(1)}× · max ${summary.ratio_max?.toFixed(0)}×`
                : undefined
            }
          >
            median vs baseline
          </span>
        </div>
      </div>
    </div>
  );
}

/** The charts and the raw sample. Mounted only while the toggle is open, so nothing here loads before that. */
function GuardDetails({ summary }: { summary: GuardRejectionSummary }) {
  const query = useQuery({
    // Versioned by name: the persister restores old shapes. Rename on any shape change.
    queryKey: ["admin-guard-details"],
    queryFn: async () => {
      const [breakdown, daily, recent] = await Promise.all([
        supabase.from("admin_sold_guard_rejection_breakdown").select("dimension, label, count"),
        // "*" (not an explicit list) so the appended launch_week_count column
        // (20261107000000) is picked up without breaking before it exists.
        supabase.from("admin_sold_guard_rejection_daily").select("*"),
        supabase
          .from("sold_comp_guard_rejections")
          .select("id, pokemon_card_image_id, card_type, source, rejected_average_cents, sample_size, baseline_market_cents, baseline_low_cents, baseline_high_cents, rejected_at")
          // Rows with a reason were skipped for identity, not refused for price.
          .is("reason", null)
          .order("rejected_at", { ascending: false })
          .limit(20),
      ]);
      if (breakdown.error) throw breakdown.error;
      if (daily.error) throw daily.error;
      if (recent.error) throw recent.error;
      return {
        breakdown: (breakdown.data ?? []) as GuardRejectionBreakdownRow[],
        daily: (daily.data ?? []) as GuardDailyRow[],
        rows: (recent.data ?? []) as GuardRejectionRow[],
      };
    },
    ...GUARD_REFRESH,
  });
  const error = useLoadError(query);

  return (
    <>
      <KpiTiles summary={summary} />
      <LoadError error={error} />
      {query.data ? (
        <GuardCharts summary={summary} data={query.data} />
      ) : (
        !error && <p className="text-muted text-sm">Loading…</p>
      )}
    </>
  );
}

function GuardCharts({
  summary,
  data,
}: {
  summary: GuardRejectionSummary;
  data: { breakdown: GuardRejectionBreakdownRow[]; daily: GuardDailyRow[]; rows: GuardRejectionRow[] };
}) {
  const notes = buildGuardRejectionNotes(summary, data.breakdown);
  const findings = notes.filter((n) => n.kind === "finding");

  // Part-to-whole segments, ordered biggest-first so the dominant cause leads.
  // Colors are assigned by MEANING, not rank, so a shifting mix never repaints
  // a category (see GUARD_BAND_COLORS).
  const bandRows = data.breakdown
    .filter((r) => r.dimension === "band_side")
    .map((r) => ({ ...r, color: GUARD_BAND_COLORS[r.label] ?? "var(--gw-neutral)" }))
    .sort((a, b) => b.count - a.count);

  const daily = [...data.daily].sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  const dailyMax = Math.max(0, ...daily.map((d) => d.count));
  // A mean line turns "some bars are taller" into "this is above/below normal".
  const dailyMean = daily.length ? daily.reduce((sum, d) => sum + d.count, 0) / daily.length : 0;
  /** Share of the busiest day. Bars and the average line both use it, so they share one scale. */
  const share = (n: number) => ({ "--share": dailyMax ? n / dailyMax : 0 }) as CSSProperties;

  return (
    <>
      {findings.length > 0 && (
        <div className="gw-findings">
          {findings.map((note) => (
            <p key={note.headline} className="gw-finding">
              <strong>{note.headline}.</strong> {note.body}
            </p>
          ))}
        </div>
      )}

      {/* ----- Part-to-whole: why they were refused ----- */}
      {bandRows.length > 0 && (
        <div className="gw-block">
          <h3 className="gw-block-title">Why they were refused</h3>
          <div
            className="gw-stack"
            role="img"
            aria-label={bandRows
              .map((r) => `${r.label}: ${r.count.toLocaleString()}`)
              .join(", ")}
          >
            {bandRows.map((r) => (
              <span
                key={r.label}
                className="gw-stack-seg"
                style={{
                  width: `${pctOf(r.count, summary.total_30d)}%`,
                  background: r.color,
                }}
                title={`${r.label}: ${r.count.toLocaleString()} (${pctOf(r.count, summary.total_30d).toFixed(1)}%)`}
              />
            ))}
          </div>
          <ul className="gw-legend">
            {bandRows.map((r) => (
              <li key={r.label} className="gw-legend-item">
                <span className="gw-swatch" style={{ background: r.color }} />
                <span className="gw-legend-label">{r.label}</span>
                <span className="gw-legend-value tabular-nums">
                  {r.count.toLocaleString()}
                  <span className="gw-legend-pct">
                    {" "}
                    {pctOf(r.count, summary.total_30d).toFixed(1)}%
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ----- Daily volume ----- */}
      {daily.length > 0 && (
        <div className="gw-block">
          <h3 className="gw-block-title">
            Daily volume <span className="gw-block-note">· 14 days, UTC</span>
          </h3>
          <div className="gw-cols">
            {Math.round(dailyMean) > 0 && (
              <span
                className="gw-mean"
                style={share(dailyMean)}
                aria-hidden="true"
              >
                <span className="gw-mean-tag">
                  avg {compactNum(Math.round(dailyMean))}
                </span>
              </span>
            )}
            {daily.map((d) => (
              <div
                key={d.day}
                className="gw-col"
                title={guardDailyTitle(d.day, d.count, d.launch_week_count)}
              >
                <span className="gw-col-cap">
                  {d.count === dailyMax && d.count > 0 ? compactNum(d.count) : " "}
                </span>
                {/* Below-average days recede, so a step change reads as
                    shape rather than requiring the numbers. */}
                <span
                  className={`gw-col-bar${d.count >= dailyMean ? "" : " gw-col-bar--dim"}`}
                  style={share(d.count)}
                />
                <span className="gw-col-day">{d.day.slice(8)}</span>
              </div>
            ))}
          </div>
          <p className="gw-block-note gw-block-note--foot">
            A step change usually means the set population changed, not the guard.
          </p>
        </div>
      )}

      {/* ----- Breakdowns ----- */}
      <div className="gw-grid">
        {GUARD_DIMENSIONS.map(({ key, title, note }) => {
          const rows = withOtherBucket(
            data.breakdown.filter((r) => r.dimension === key),
            5,
          );
          if (rows.length === 0) return null;
          const max = rows[0].count || 1;
          return (
            <div key={key} className="gw-break">
              <h3 className="gw-block-title">{title}</h3>
              {note && <p className="gw-block-note">{note}</p>}
              {rows.map((r, i) => (
                <div key={r.label} className="gw-bar-row">
                  <span className="gw-bar-label" title={r.label}>
                    {key === "source" ? soldSourceLabel(r.label) : r.label}
                  </span>
                  <span className="gw-bar-track">
                    {/* Emphasis: the leader carries the accent, the rest a
                        lighter step of the same hue, so the dominant
                        cause is legible without reading any numbers. */}
                    <span
                      className={`gw-bar-fill${i === 0 ? "" : " gw-bar-fill--dim"}`}
                      style={{ width: `${Math.max(1.5, (r.count / max) * 100)}%` }}
                    />
                  </span>
                  <span className="gw-bar-value tabular-nums">
                    {compactNum(r.count)}
                    <span className="gw-bar-pct">
                      {" "}
                      {pctOf(r.count, summary.total_30d).toFixed(0)}%
                    </span>
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {/* ----- Collapsed: caveats + raw sample ----- */}
      <div className="gw-more">
        {notes.some((n) => n.kind === "reference") && (
          <details className="gw-details">
            <summary>How to read this</summary>
            {notes
              .filter((n) => n.kind === "reference")
              .map((note, i) => (
                <p key={i} className="gw-detail-note">
                  <strong>{note.headline}.</strong> {note.body}
                </p>
              ))}
          </details>
        )}

        <details className="gw-details">
          <summary>20 most recent rejections</summary>
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Card</th>
                  <th>Finish</th>
                  <th>Source</th>
                  <th title="Sample size">n</th>
                  <th>Rejected value</th>
                  <th title="TCG market (low–high)">Baseline</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id}>
                    <td className="text-xs" title={row.pokemon_card_image_id}>
                      <Link
                        to={`/card/${row.pokemon_card_image_id}`}
                        className="admin-nav-link"
                      >
                        {row.pokemon_card_image_id.slice(0, 8)}…
                      </Link>
                    </td>
                    <td>{row.card_type}</td>
                    <td className="text-xs">{soldSourceLabel(row.source)}</td>
                    <td>{row.sample_size ?? "\u2014"}</td>
                    <td>
                      {row.rejected_average_cents != null
                        ? fmtCents(row.rejected_average_cents)
                        : "\u2014"}
                    </td>
                    <td className="text-xs">
                      {row.baseline_market_cents != null
                        ? fmtCents(row.baseline_market_cents)
                        : "\u2014"}
                      {row.baseline_low_cents != null && row.baseline_high_cents != null
                        ? ` ($${Math.round(row.baseline_low_cents / 100).toLocaleString("en-US")}–$${Math.round(row.baseline_high_cents / 100).toLocaleString("en-US")})`
                        : ""}
                    </td>
                    <td className="admin-time-cell text-xs" title={row.rejected_at}>
                      {relativeTime(row.rejected_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </>
  );
}

/** Holds the open state, so it goes away with the toggle when there is nothing left to break down. */
function GuardBreakdown({ summary }: { summary: GuardRejectionSummary }) {
  const [open, setOpen] = useState(false);
  return (
    // currentTarget, not target: React also calls this when a toggle inside opens or closes.
    <details className="admin-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Show breakdown</summary>
      {open && <GuardDetails summary={summary} />}
    </details>
  );
}

/** How many sold prices the write guard refused: one line, with the charts behind a toggle. */
export default function GuardSummary() {
  const query = useQuery({
    queryKey: ["admin-guard-summary"],
    queryFn: async () => {
      const { data, error } = await supabase.from("admin_sold_guard_rejection_summary").select("*").maybeSingle();
      if (error) throw error;
      return (data ?? null) as GuardRejectionSummary | null;
    },
    ...GUARD_REFRESH,
  });
  const error = useLoadError(query);
  const summary = query.data;
  const skipped = summary?.identity_insufficient_7d ?? 0;
  const skippedText = skipped > 0 && ` ${int(skipped)} more skipped: too few listings matched the card.`;
  const rate = summary && refusalRateText(summary);
  const warning = summary && guardStatus(summary).reason;

  return (
    <section className="guard-widget">
      <h2 className="gw-title">Refused sold prices</h2>
      <LoadError error={error} />
      {summary === undefined ? (
        !error && <p className="text-muted text-sm">Loading…</p>
      ) : !summary || summary.total_30d === 0 ? (
        <p className="gw-line">No sold prices refused in 30 days.{skippedText}</p>
      ) : (
        <>
          <p className="gw-line">
            {int(summary.total_7d)} sold {summary.total_7d === 1 ? "price" : "prices"} refused in 7 days (
            {int(summary.total_prev_7d)} the week before).{" "}
            {rate ? `${rate} of today's checks.` : "No checks in the last 24 hours."}
            {skippedText}
          </p>
          {warning && <p className="admin-health-warning">{WARNING[warning]}</p>}
          <GuardBreakdown summary={summary} />
        </>
      )}
    </section>
  );
}
