import { useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Theme } from "./theme";
import { supabase } from "./supabaseClient";
import { relativeTime } from "./adminTime";
import SoldCompOutlierPanel from "./SoldCompOutlierPanel";
import SealedMsrpPanel from "./SealedMsrpPanel";
import {
  buildGuardRejectionNotes,
  guardDailyTitle,
  launchWeekSplitLabel,
  buildGuardVerdict,
  oneInN,
  withOtherBucket,
  pctOf,
  trendPct,
  type GuardRejectionBreakdownRow,
  type GuardRejectionSummary,
} from "./guardRejectionNotes";
import { failedGroupEffectivelyAcked as failedGroupIsAcked } from "./failedGroupAck";
import { Select } from "./ui";
import HealthDigestPanel from "./admin/HealthDigestPanel";
import { LoadError, useLoadError } from "./admin/LoadError";
import PipelineTable from "./admin/PipelineTable";
import { soldSourceLabel } from "./admin/soldFreshness";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type IngestRunRow = {
  id: number;
  ran_at: string;
  function_name: string;
  triggered_by: string;
  ok: boolean;
  done: boolean;
  duration_ms: number | null;
  items_processed: number | null;
  items_skipped: number | null;
  items_failed: number | null;
  rows_written: number | null;
  error_summary: string | null;
  meta: Record<string, unknown> | null;
};

type FailedGroup = {
  group_id: number;
  name: string;
  attempts: number;
  max_attempts: number;
  last_attempt_at: string;
  last_error: string | null;
  /** Ack columns (migration 20261027000000). The ack is PINNED to
      acknowledged_error: it only counts while that still equals last_error, so
      a group that later fails a DIFFERENT way re-enters the digest WARN. */
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  acknowledged_note: string | null;
  acknowledged_error: string | null;
};

type CronErrorRow = {
  id: string;
  job_name: string;
  status_code: number | null;
  response: string | null;
  detected_at: string;
};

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
 * Breakdown panels, in the order an operator should read them: what the guard
 * rejected (band side) → where the value came from (source) → what kind of card
 * (price, set) → finish. Each carries the note needed to read it correctly,
 * because every one of these has a plausible wrong reading.
 */
/**
 * Band-side colors, keyed by the SQL view's label — i.e. by meaning, never by
 * rank. If the mix shifts and "too low" becomes the biggest slice, it keeps its
 * own color instead of inheriting the leader's.
 *
 * Two hues + a neutral: the neutral is for "no usable baseline", which is an
 * absence of data rather than a third finding, so it deliberately reads gray.
 * The two real hues are validated for CVD separation and contrast in both
 * themes — see the .guard-widget palette block in styles.css.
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

const GUARD_DIMENSIONS: { key: string; title: string; note: string }[] = [
  {
    key: "baseline_price",
    title: "Card value",
    note: "Sub-$1 dominating is expected. Expensive cards here would not be.",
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

function formatDuration(ms: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function friendlyName(fn: string): string {
  if (fn === "pokemon-card-images-ingest") return "Catalog Fetch";
  if (fn === "catalog-finalize") return "Finalize";
  if (fn === "catalog-finalize-verifier") return "Finalize Verifier";
  if (fn === "market-observed-qty-poll") return "Qty Poll";
  if (fn === "market-comps-ingest") return "BIN Comps";
  return fn;
}

function rowStatus(row: IngestRunRow): "ok" | "warn" | "partial" | "error" {
  if (!row.ok) return "error";
  if (!row.done) return "partial";
  if (row.items_failed && row.items_failed > 0) return "warn";
  return "ok";
}

function metaNote(row: IngestRunRow): string | null {
  if (!row.meta) return null;
  if (row.function_name === "catalog-finalize") {
    const gen = row.meta.generation;
    return gen != null ? `gen ${gen}` : null;
  }
  if (row.function_name === "catalog-finalize-verifier") {
    const gen = row.meta.generation;
    const ingestAt = row.meta.ingest_completed_at;
    const genNote = gen != null ? `gen ${gen}` : null;
    const lagNote = ingestAt
      ? `${Math.round((new Date(row.ran_at).getTime() - new Date(String(ingestAt)).getTime()) / 1000)}s after ingest`
      : null;
    return [genNote, lagNote].filter(Boolean).join(" · ") || null;
  }
  if (row.function_name === "pokemon-card-images-ingest") {
    const total = row.meta.total_groups;
    return total != null ? `${total} groups total` : null;
  }
  return null;
}

const INGEST_LOG_PAGE_SIZE = 10;

export default function AdminPage(_props: Props) {
  const [ingestPage, setIngestPage] = useState(1);
  const ingestLogQuery = useQuery({
    queryKey: ["admin-ingest-run-log", ingestPage],
    queryFn: async () => {
      const from = (ingestPage - 1) * INGEST_LOG_PAGE_SIZE;
      const { data, error, count } = await supabase
        .from("ingest_run_log")
        .select("id, ran_at, function_name, triggered_by, ok, done, duration_ms, items_processed, items_skipped, items_failed, rows_written, error_summary, meta", { count: "exact" })
        .order("ran_at", { ascending: false })
        .range(from, from + INGEST_LOG_PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: (data ?? []) as IngestRunRow[], total: count ?? 0 };
    },
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const { data: ingestLog, dataUpdatedAt: ingestUpdated, isFetching: ingestFetching } = ingestLogQuery;
  const ingestLogError = useLoadError(ingestLogQuery);
  const ingestRows = ingestLog?.rows;
  const ingestTotal = ingestLog?.total ?? 0;
  const ingestTotalPages = Math.max(1, Math.ceil(ingestTotal / INGEST_LOG_PAGE_SIZE));
  const ingestPageSafe = Math.min(ingestPage, ingestTotalPages);

  const failedGroupsQuery = useQuery({
    queryKey: ["admin-failed-groups"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tcgcsv_ingest_failed_groups")
        .select("group_id, name, attempts, max_attempts, last_attempt_at, last_error, acknowledged_at, acknowledged_by, acknowledged_note, acknowledged_error")
        .order("last_attempt_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as FailedGroup[];
    },
    refetchInterval: 60_000,
  });
  const failedGroups = failedGroupsQuery.data;
  const failedGroupsError = useLoadError(failedGroupsQuery);

  const queryClient = useQueryClient();
  // Failed-catalog-group acknowledgement (20261027000000), same shape as the
  // outlier verdict above: acknowledging pins the CURRENT last_error and stops
  // the row counting toward the digest's catalog_failed_groups WARN. The row
  // stays here and stays retryable — acknowledged is not deleted, and the ack
  // expires by itself if the group starts failing a different way.
  const failedGroupAckMutation = useMutation({
    mutationFn: async (input: { groupId: number; acknowledge: boolean }) => {
      const { error } = await supabase.rpc(
        input.acknowledge
          ? "acknowledge_failed_catalog_group"
          : "unacknowledge_failed_catalog_group",
        { p_group_id: input.groupId },
      );
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-failed-groups"] });
    },
  });

  const guardRejectionsQuery = useQuery({
    // -v3: the cached shape changed again (added summary/breakdown/daily). The
    // IDB persister would otherwise rehydrate an older shape and crash the
    // render. Bump this suffix on any future shape change here.
    queryKey: ["admin-guard-rejections-v3"],
    queryFn: async () => {
      // All aggregation happens in Postgres. Doing it client-side would mean
      // ~16 paginated round-trips (PostgREST caps a response at 1000 rows) and
      // 15k+ rows over the wire on every /admin load.
      const [summary, breakdown, daily, recent] = await Promise.all([
        supabase.from("admin_sold_guard_rejection_summary").select("*").maybeSingle(),
        supabase.from("admin_sold_guard_rejection_breakdown").select("dimension, label, count"),
        // "*" (not an explicit list) so the appended launch_week_count column
        // (20261107000000) is picked up without breaking before it exists.
        supabase.from("admin_sold_guard_rejection_daily").select("*"),
        supabase
          .from("sold_comp_guard_rejections")
          .select("id, pokemon_card_image_id, card_type, source, rejected_average_cents, sample_size, baseline_market_cents, baseline_low_cents, baseline_high_cents, rejected_at")
          .order("rejected_at", { ascending: false })
          .limit(20),
      ]);
      if (summary.error) throw summary.error;
      if (breakdown.error) throw breakdown.error;
      if (daily.error) throw daily.error;
      if (recent.error) throw recent.error;
      return {
        summary: (summary.data ?? null) as GuardRejectionSummary | null,
        breakdown: (breakdown.data ?? []) as GuardRejectionBreakdownRow[],
        daily: (daily.data ?? []) as GuardDailyRow[],
        rows: (recent.data ?? []) as GuardRejectionRow[],
      };
    },
    // Recalculated on every visit to /admin, per operator request — these are
    // cheap aggregate views, not a 15k-row scan on the client.
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 120_000,
  });
  const guardRejections = guardRejectionsQuery.data;
  const guardRejectionsError = useLoadError(guardRejectionsQuery);

  const guardSummary = guardRejections?.summary ?? null;
  const guardTrend = guardSummary
    ? trendPct(guardSummary.total_7d, guardSummary.total_prev_7d)
    : null;
  const guardNotes = buildGuardRejectionNotes(
    guardSummary,
    guardRejections?.breakdown ?? [],
  );
  const guardVerdict = buildGuardVerdict(guardSummary, guardRejections?.breakdown ?? []);
  // Whatever the verdict already said must not repeat as a finding below it.
  const guardFindings = guardNotes.filter(
    (n) => n.kind === "finding" && !guardVerdict.subsumes.includes(n.headline),
  );

  // Part-to-whole segments, ordered biggest-first so the dominant cause leads.
  // Colors are assigned by MEANING, not rank, so a shifting mix never repaints
  // a category (see GUARD_BAND_COLORS).
  const guardBandRows = (guardRejections?.breakdown ?? [])
    .filter((r) => r.dimension === "band_side")
    .map((r) => ({ ...r, color: GUARD_BAND_COLORS[r.label] ?? "var(--gw-neutral)" }))
    .sort((a, b) => b.count - a.count);

  const guardDaily = [...(guardRejections?.daily ?? [])].sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  const guardDailyMax = Math.max(0, ...guardDaily.map((d) => d.count));
  // A mean line turns "some bars are taller" into "this is above/below normal".
  const guardRatePlain = oneInN(guardSummary?.rejection_rate_pct ?? null);
  const guardDailyMean = guardDaily.length
    ? guardDaily.reduce((sum, d) => sum + d.count, 0) / guardDaily.length
    : 0;

  const cronErrorsQuery = useQuery({
    queryKey: ["admin-cron-errors"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cron_http_errors")
        .select("id, job_name, status_code, response, detected_at")
        .gte("detected_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .order("detected_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as CronErrorRow[];
    },
    refetchInterval: 60_000,
  });
  const cronErrorsRaw = cronErrorsQuery.data;
  const cronErrorsError = useLoadError(cronErrorsQuery);
  // Mirrors the digest's severity split (migration 20260718000000): a
  // response of exactly "request timed out" means the request was delivered
  // and pg_net just stopped waiting — WARN, not a real failure. Only
  // non-timeout rows (bad status code, or truly no response) are real issues.
  const cronErrors = cronErrorsRaw?.filter((row) => row.response !== "request timed out");
  const cronTimeouts = cronErrorsRaw?.filter((row) => row.response === "request timed out");

  // Failed-group ack split (20261027000000). The badge must show the
  // UNACKNOWLEDGED count, because that is what the digest's
  // catalog_failed_groups WARN counts — an acknowledged row is still listed
  // below, just not alarming. `failedGroupIsAcked` (failedGroupEffectivelyAcked)
  // holds only while its pin still matches the current error (SQL:
  // `acknowledged_error is not distinct from last_error`).
  const unackedFailedGroups = (failedGroups ?? []).filter((g) => !failedGroupIsAcked(g)).length;
  const ackedFailedGroups = (failedGroups ?? []).filter(failedGroupIsAcked).length;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">Ingest Health</h1>
        </div>
      </header>

      <HealthDigestPanel />

      <PipelineTable />

      {/* ------------------------------------------------------------------ */}
      {/* Sold Write-Guard Rejections                                        */}
      {/* ------------------------------------------------------------------ */}
      <section className="guard-widget">
        <header className="gw-head">
          <div>
            <h2 className="gw-title">Sold Write-Guard Rejections</h2>
            <p className="gw-sub">
              Sold values refused for falling outside 25%–400% of the TCG baseline.
            </p>
          </div>
        </header>

        {guardSummary && guardSummary.total_30d > 0 && (
          <div className={`gw-verdict gw-verdict--${guardVerdict.tone}`}>
            <span className="gw-verdict-chip">
              <span className="gw-chip-dot" aria-hidden="true" />
              {guardVerdict.headline}
            </span>
            <p className="gw-verdict-detail">{guardVerdict.detail}</p>
            <p className="gw-verdict-action">{guardVerdict.action}</p>
          </div>
        )}

        <LoadError error={guardRejectionsError} />
        {!guardRejections ? (
          !guardRejectionsError && <p className="text-muted text-sm">Loading…</p>
        ) : !guardSummary || guardSummary.total_30d === 0 ? (
          <p className="success text-sm">No guard rejections logged in the last 30 days.</p>
        ) : (
          <>
            {/* ----- Hero + KPI tiles ----- */}
            <div className="gw-hero-row">
              <div className="gw-hero">
                <span className="gw-hero-value">
                  {guardSummary.rejection_rate_pct != null
                    ? `${guardSummary.rejection_rate_pct.toFixed(1)}%`
                    : compactNum(guardSummary.total_24h)}
                </span>
                <span className="gw-hero-label">
                  {guardSummary.rejection_rate_pct != null
                    ? `of ${compactNum(guardSummary.processed_24h)} finishes refused · last 24 h`
                    : "rejections · last 24 h (no rate: worker idle)"}
                </span>
                {guardRatePlain && <span className="gw-hero-plain">{guardRatePlain}</span>}
              </div>

              <div className="gw-kpis">
                <div className="gw-kpi">
                  <span className="gw-kpi-value">{compactNum(guardSummary.total_24h)}</span>
                  <span className="gw-kpi-label">24 hours</span>
                  <LaunchWeekSplit
                    n={guardSummary.launch_week_24h}
                    total={guardSummary.total_24h}
                  />
                </div>
                <div className="gw-kpi">
                  <span className="gw-kpi-value">
                    {compactNum(guardSummary.total_7d)}
                    {guardTrend !== null && (
                      <span
                        className={`gw-delta ${guardTrend > 0 ? "gw-delta--up" : "gw-delta--down"}`}
                      >
                        {guardTrend > 0 ? "▲" : "▼"}
                        {Math.abs(guardTrend) >= 999
                          ? "999+"
                          : Math.abs(guardTrend).toFixed(0)}
                        %
                      </span>
                    )}
                  </span>
                  <span className="gw-kpi-label">
                    7 days{guardTrend !== null ? " vs prior" : ""}
                  </span>
                  <LaunchWeekSplit
                    n={guardSummary.launch_week_7d}
                    total={guardSummary.total_7d}
                  />
                </div>
                <div className="gw-kpi">
                  <span className="gw-kpi-value">{compactNum(guardSummary.total_30d)}</span>
                  <span className="gw-kpi-label">30 days</span>
                  <LaunchWeekSplit
                    n={guardSummary.launch_week_30d}
                    total={guardSummary.total_30d}
                  />
                </div>
                <div className="gw-kpi">
                  <span className="gw-kpi-value">
                    {compactNum(guardSummary.distinct_cards_30d)}
                  </span>
                  <span className="gw-kpi-label">cards affected</span>
                </div>
                <div className="gw-kpi">
                  <span className="gw-kpi-value">
                    {guardSummary.ratio_p50 != null ? `${guardSummary.ratio_p50.toFixed(1)}×` : "—"}
                  </span>
                  <span
                    className="gw-kpi-label"
                    title={
                      guardSummary.ratio_p90 != null
                        ? `p90 ${guardSummary.ratio_p90.toFixed(1)}× · max ${guardSummary.ratio_max?.toFixed(0)}×`
                        : undefined
                    }
                  >
                    median vs baseline
                  </span>
                </div>
              </div>
            </div>

            {/* ----- Findings ----- */}
            <div className="gw-findings">
              {guardFindings
                .map((note, i) => (
                  <p key={i} className={`gw-finding gw-finding--${note.tone}`}>
                    <strong>{note.headline}.</strong> {note.body}
                  </p>
                ))}
            </div>

            {/* ----- Part-to-whole: why they were refused ----- */}
            {guardBandRows.length > 0 && (
              <div className="gw-block">
                <h3 className="gw-block-title">Why they were refused</h3>
                <div
                  className="gw-stack"
                  role="img"
                  aria-label={guardBandRows
                    .map((r) => `${r.label}: ${r.count.toLocaleString()}`)
                    .join(", ")}
                >
                  {guardBandRows.map((r) => (
                    <span
                      key={r.label}
                      className="gw-stack-seg"
                      style={{
                        width: `${pctOf(r.count, guardSummary.total_30d)}%`,
                        background: r.color,
                      }}
                      title={`${r.label}: ${r.count.toLocaleString()} (${pctOf(r.count, guardSummary.total_30d).toFixed(1)}%)`}
                    />
                  ))}
                </div>
                <ul className="gw-legend">
                  {guardBandRows.map((r) => (
                    <li key={r.label} className="gw-legend-item">
                      <span className="gw-swatch" style={{ background: r.color }} />
                      <span className="gw-legend-label">{r.label}</span>
                      <span className="gw-legend-value tabular-nums">
                        {r.count.toLocaleString()}
                        <span className="gw-legend-pct">
                          {" "}
                          {pctOf(r.count, guardSummary.total_30d).toFixed(1)}%
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* ----- Daily volume ----- */}
            {guardDaily.length > 0 && (
              <div className="gw-block">
                <h3 className="gw-block-title">
                  Daily volume <span className="gw-block-note">· 14 days, UTC</span>
                </h3>
                <div className="gw-cols">
                  {guardDailyMax > 0 && (
                    <span
                      className="gw-mean"
                      style={{ bottom: `${(guardDailyMean / guardDailyMax) * 100}%` }}
                      aria-hidden="true"
                    >
                      <span className="gw-mean-tag">
                        avg {compactNum(Math.round(guardDailyMean))}
                      </span>
                    </span>
                  )}
                  {guardDaily.map((d) => (
                    <div
                      key={d.day}
                      className="gw-col"
                      title={guardDailyTitle(d.day, d.count, d.launch_week_count)}
                    >
                      <span className="gw-col-cap">
                        {d.count === guardDailyMax && d.count > 0 ? compactNum(d.count) : " "}
                      </span>
                      {/* Below-average days recede, so a step change reads as
                          shape rather than requiring the numbers. */}
                      <span
                        className={`gw-col-bar${d.count >= guardDailyMean ? "" : " gw-col-bar--dim"}`}
                        style={{
                          height: `${guardDailyMax ? Math.max(2, (d.count / guardDailyMax) * 100) : 2}%`,
                        }}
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
                  (guardRejections.breakdown ?? []).filter((r) => r.dimension === key),
                  5,
                );
                if (rows.length === 0) return null;
                const max = rows[0].count || 1;
                return (
                  <div key={key} className="gw-break">
                    <h3 className="gw-block-title">{title}</h3>
                    <p className="gw-block-note">{note}</p>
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
                            {pctOf(r.count, guardSummary.total_30d).toFixed(0)}%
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
              {guardNotes.some((n) => n.kind === "reference") && (
                <details className="gw-details">
                  <summary>How to read this</summary>
                  {guardNotes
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
                      {(guardRejections.rows ?? []).map((row) => (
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
                          <td>{row.sample_size ?? "—"}</td>
                          <td>
                            {row.rejected_average_cents != null
                              ? `$${(row.rejected_average_cents / 100).toFixed(2)}`
                              : "—"}
                          </td>
                          <td className="text-xs">
                            {row.baseline_market_cents != null
                              ? `$${(row.baseline_market_cents / 100).toFixed(2)}`
                              : "—"}
                            {row.baseline_low_cents != null && row.baseline_high_cents != null
                              ? ` ($${(row.baseline_low_cents / 100).toFixed(0)}–$${(row.baseline_high_cents / 100).toFixed(0)})`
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
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Sold Comp Outliers (bulk review — data-audit PR 9)                    */}
      {/* ------------------------------------------------------------------ */}
      <SoldCompOutlierPanel />

      <SealedMsrpPanel />

      <section>
        <h2>
          Ingest Run Log
          {ingestUpdated > 0 && (
            <span className="admin-refresh-note">
              refreshed {relativeTime(new Date(ingestUpdated).toISOString())}
            </span>
          )}
        </h2>
        <LoadError error={ingestLogError} />
        {!ingestRows ? (
          !ingestLogError && <p className="text-muted text-sm">Loading…</p>
        ) : ingestRows.length === 0 ? (
          <p className="text-muted text-sm">No runs recorded yet.</p>
        ) : (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Function</th>
                  <th>Time</th>
                  <th>Status</th>
                  <th title="Triggered by">By</th>
                  <th title="Items processed / skipped / failed">Proc / Skip / Fail</th>
                  <th title="Rows written to primary table">Rows</th>
                  <th>Duration</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {ingestRows.map((row) => {
                  const status = rowStatus(row);
                  const note = metaNote(row);
                  return (
                    <tr key={row.id} className={status === "error" ? "admin-row--error" : status === "warn" ? "admin-row--warn" : ""}>
                      <td className="admin-fn-cell">
                        <span className="admin-fn-name">{friendlyName(row.function_name)}</span>
                      </td>
                      <td className="admin-time-cell" title={row.ran_at}>
                        {relativeTime(row.ran_at)}
                      </td>
                      <td>
                        <span className={`admin-status admin-status--${status}`}>
                          {status === "ok" ? "OK" : status === "warn" ? "Warn" : status === "partial" ? "Partial" : "Error"}
                        </span>
                      </td>
                      <td className="text-muted text-xs">{row.triggered_by}</td>
                      <td className="admin-counts-cell">
                        <span>{row.items_processed ?? "—"}</span>
                        <span className="text-muted"> / {row.items_skipped ?? "—"}</span>
                        <span className={row.items_failed ? "admin-fail-count" : " text-muted"}>
                          {" "}/ {row.items_failed ?? "—"}
                        </span>
                      </td>
                      <td>{row.rows_written != null ? row.rows_written.toLocaleString() : "—"}</td>
                      <td className="text-muted text-xs">{formatDuration(row.duration_ms)}</td>
                      <td className="admin-notes-cell">
                        {row.error_summary && (
                          <span className="admin-error-text" title={row.error_summary}>
                            {row.error_summary.length > 60
                              ? row.error_summary.slice(0, 60) + "…"
                              : row.error_summary}
                          </span>
                        )}
                        {note && !row.error_summary && (
                          <span className="text-muted text-xs">{note}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {ingestTotal > INGEST_LOG_PAGE_SIZE && (
          <div className="pagination-bar">
            <span className="tabular-nums">
              {(ingestPageSafe - 1) * INGEST_LOG_PAGE_SIZE + 1}–
              {Math.min(ingestPageSafe * INGEST_LOG_PAGE_SIZE, ingestTotal)} of {ingestTotal}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={ingestPageSafe <= 1 || ingestFetching}
              onClick={() => setIngestPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <label className="pagination-page-inline">
              <span className="tabular-nums">Page</span>
              <Select
                className="pagination-page-select"
                value={ingestPageSafe}
                disabled={ingestFetching}
                onChange={(e) => setIngestPage(Number(e.target.value))}
                aria-label={`Page, ${ingestTotalPages} total`}
              >
                {Array.from({ length: ingestTotalPages }, (_, i) => i + 1).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
              <span className="tabular-nums">of {ingestTotalPages}</span>
            </label>
            <button
              type="button"
              className="secondary"
              disabled={ingestPageSafe >= ingestTotalPages || ingestFetching}
              onClick={() => setIngestPage((p) => Math.min(ingestTotalPages, p + 1))}
            >
              Next
            </button>
          </div>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Cron HTTP Errors                                                     */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <h2>
          Cron HTTP Errors (last 24 h)
          {cronErrors && cronErrors.length > 0 && (
            <span className="admin-status admin-status--error" style={{ marginLeft: "0.6em" }}>
              {cronErrors.length}
            </span>
          )}
        </h2>
        <LoadError error={cronErrorsError} />
        {!cronErrors ? (
          !cronErrorsError && <p className="text-muted text-sm">Loading…</p>
        ) : cronErrors.length === 0 ? (
          <p className="success text-sm">No HTTP errors from pg_cron in the last 24 h.</p>
        ) : (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Status</th>
                  <th>Detected</th>
                  <th>Response</th>
                </tr>
              </thead>
              <tbody>
                {cronErrors.map((row) => (
                  <tr key={row.id} className="admin-row--error">
                    <td className="text-xs">{row.job_name}</td>
                    <td>{row.status_code ?? "—"}</td>
                    <td className="admin-time-cell text-xs" title={row.detected_at}>
                      {relativeTime(row.detected_at)}
                    </td>
                    <td className="admin-error-text text-xs" title={row.response ?? ""}>
                      {row.response
                        ? row.response.length > 100
                          ? row.response.slice(0, 100) + "…"
                          : row.response
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cronTimeouts && cronTimeouts.length > 0 && (
          <p className="text-muted text-sm" style={{ marginTop: "0.5rem" }}>
            {cronTimeouts.length} cron request{cronTimeouts.length === 1 ? "" : "s"} timed out
            (delivered, pg_net just stopped waiting — not a failure):{" "}
            {cronTimeouts.map((row, i) => (
              <span key={row.id} title={row.detected_at}>
                {i > 0 && ", "}
                {row.job_name} ({relativeTime(row.detected_at)})
              </span>
            ))}
          </p>
        )}
      </section>

      <section>
        <h2>
          Failed Catalog Groups
          {unackedFailedGroups > 0 && (
            <span className="admin-status admin-status--warn" style={{ marginLeft: "0.6em" }}>
              {unackedFailedGroups}
            </span>
          )}
          {ackedFailedGroups > 0 && (
            <span className="text-muted text-xs" style={{ marginLeft: "0.6em", fontWeight: 400 }}>
              ({ackedFailedGroups} acknowledged)
            </span>
          )}
        </h2>
        <p className="text-muted text-xs" style={{ marginBottom: "0.5rem" }}>
          Groups whose nightly tcgcsv ingest failed closed — those sets are running on stale prices. "Acknowledge" marks a known-benign failure (a set tcgcsv dropped, a legitimately unpriced group): the row stays here and stays retryable, it just stops counting toward the digest's catalog_failed_groups WARN until its error changes.
        </p>
        <LoadError error={failedGroupsError} />
        {!failedGroups ? (
          !failedGroupsError && <p className="text-muted text-sm">Loading…</p>
        ) : failedGroups.length === 0 ? (
          <p className="success text-sm">No failed groups — catalog is clean.</p>
        ) : (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Group ID</th>
                  <th>Name</th>
                  <th>Attempts</th>
                  <th>Last attempt</th>
                  <th>Last error</th>
                  <th>Ack</th>
                </tr>
              </thead>
              <tbody>
                {failedGroups.map((g) => {
                  const acked = failedGroupIsAcked(g);
                  return (
                    <tr key={g.group_id} className={acked ? undefined : "admin-row--error"}>
                      <td>{g.group_id}</td>
                      <td>{g.name}</td>
                      <td>
                        {g.attempts} / {g.max_attempts}
                      </td>
                      <td className="text-muted text-xs" title={g.last_attempt_at}>
                        {relativeTime(g.last_attempt_at)}
                      </td>
                      <td
                        className={acked ? "text-muted text-xs" : "admin-error-text text-xs"}
                        title={g.last_error ?? ""}
                      >
                        {g.last_error
                          ? g.last_error.length > 80
                            ? g.last_error.slice(0, 80) + "…"
                            : g.last_error
                          : "—"}
                      </td>
                      <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
                        {acked ? (
                          <>
                            <span
                              className="admin-status"
                              title={
                                g.acknowledged_note
                                  ? `Acknowledged: ${g.acknowledged_note} — re-warns if the error changes`
                                  : "Acknowledged — re-warns if the error changes"
                              }
                            >
                              ✓ acknowledged
                            </span>{" "}
                            <button
                              type="button"
                              disabled={failedGroupAckMutation.isPending}
                              title="Clear the acknowledgement — this group counts toward the digest WARN again"
                              onClick={() =>
                                failedGroupAckMutation.mutate({
                                  groupId: g.group_id,
                                  acknowledge: false,
                                })}
                            >
                              Un-ack
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={failedGroupAckMutation.isPending}
                            title="Acknowledge: this failure is known/benign — stop counting it toward the digest WARN until its error changes"
                            onClick={() =>
                              failedGroupAckMutation.mutate({
                                groupId: g.group_id,
                                acknowledge: true,
                              })}
                          >
                            Acknowledge
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
