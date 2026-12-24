import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { supabase } from "../supabaseClient";
import { budgetTone, formatBudget } from "./apiBudgets";
import { DIGEST_HISTORY_DAYS, shortDay, utcDay, type DigestIssue } from "./healthDigest";
import { LoadError, useLoadError } from "./LoadError";
import {
  budgetNearCap,
  finalizeOverdue,
  pricesStale,
  stageStatus,
  trendSeries,
  workerInTrouble,
  type StageCheck,
  type StageStatus,
} from "./pipelineRows";
import { summarizeFreshness, type SoldSourceStat } from "./soldFreshness";
import { TrendLine } from "./TrendLine";
import { useApiBudgets, type BudgetState } from "./useApiBudgets";
import { useLastOkRun } from "./useLastOkRun";

type CatalogMeta = { tcgcsv_catalog_generation: number; tcgcsv_ingest_running: boolean };
type SoldHealth = { runs_24h: number; processed: number; errors: number };
type SoldQueueDepth = {
  oldest_ready_enqueued_at: string | null;
  stuck_at_attempt_cap?: number | null;
  dead_letter_total: number;
};
type SoldErrorReason = { reason: string; count: number };
type ObservedCoverage = { qty_delta_30d: number; cards_usable: number };
type DigestTrendRow = {
  day_utc: string;
  issues: DigestIssue[];
  stale: number | null;
  qty: number | null;
  deal: number | null;
};

const int = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string) => `${int(n)} ${one}${n === 1 ? "" : "s"}`;
const pct = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

/** Cached data counts even when a refresh failed; the error shows beside it. */
function check<T>(data: T | undefined, error: unknown, inTrouble: (data: T) => boolean): StageCheck {
  if (data !== undefined) return inTrouble(data);
  return error ? "failed" : "loading";
}

const STATUS: Record<Exclude<StageStatus, "loading">, { label: string; className: string }> = {
  ok: { label: "OK", className: "admin-status admin-status--ok" },
  check: { label: "Check", className: "admin-status admin-status--warn" },
  unknown: { label: "Unknown", className: "admin-status admin-pipe-unknown" },
};

function Row({
  stage,
  status,
  errors = [],
  trend,
  children,
}: {
  stage: string;
  status: StageStatus;
  errors?: unknown[];
  trend?: ReactNode;
  /** Falsy while nothing has loaded. */
  children: ReactNode;
}) {
  const failed = errors.some(Boolean);
  return (
    <tr>
      <th scope="row">{stage}</th>
      <td className="admin-pipe-now">
        {errors.map((e, i) => (
          <LoadError key={i} error={e} />
        ))}
        {children || (!failed && <span className="text-muted">Loading…</span>)}
      </td>
      <td className="admin-pipe-trend-cell">{trend}</td>
      <td className="admin-pipe-status">
        {status !== "loading" && <span className={STATUS[status].className}>{STATUS[status].label}</span>}
      </td>
    </tr>
  );
}

function CatalogRow() {
  const metaQuery = useQuery({
    queryKey: ["admin-catalog-meta"],
    queryFn: async () => {
      const { data, error } = await supabase.from("listing_catalog_meta").select("*").single();
      if (error) throw error;
      return data as CatalogMeta;
    },
    refetchInterval: 30_000,
  });
  const lastOk = useLastOkRun("catalog-finalize");
  const metaError = useLoadError(metaQuery);
  const lastOkError = useLoadError(lastOk);
  const meta = metaQuery.data;

  return (
    <Row
      stage="Catalog"
      errors={[metaError, lastOkError]}
      status={stageStatus([
        check(lastOk.data, lastOkError, (at) => finalizeOverdue(at, new Date(lastOk.dataUpdatedAt))),
      ])}
    >
      {[
        meta && `Generation ${meta.tcgcsv_catalog_generation}`,
        meta && (meta.tcgcsv_ingest_running ? "Ingest running" : "Idle"),
        lastOk.data !== undefined && (lastOk.data ? `finalized ${relativeTime(lastOk.data)}` : "never finalized"),
      ]
        .filter(Boolean)
        .join(" · ")}
    </Row>
  );
}

/** Whether the newest digest warned about this. False without a digest: the Deal coverage row reports that. */
const warned = (latest: DigestTrendRow | undefined, code: string) =>
  latest?.issues.some((i) => i.code === code) ?? false;

function SoldWorkerRow({ latest }: { latest: DigestTrendRow | undefined }) {
  const healthQuery = useQuery({
    queryKey: ["admin-sold-health"],
    queryFn: async () => {
      const { data, error } = await supabase.from("market_sold_fetch_health").select("*").single();
      if (error) throw error;
      return data as SoldHealth;
    },
    refetchInterval: 30_000,
  });
  const queueQuery = useQuery({
    queryKey: ["admin-sold-queue-depth"],
    queryFn: async () => {
      const { data, error } = await supabase.from("market_sold_queue_depth").select("*").single();
      if (error) throw error;
      return data as SoldQueueDepth;
    },
    refetchInterval: 30_000,
  });
  const reasonsQuery = useQuery({
    queryKey: ["admin-sold-error-reasons"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("market_sold_error_reasons")
        .select("reason, count")
        .order("count", { ascending: false });
      if (error) throw error;
      return (data ?? []) as SoldErrorReason[];
    },
    refetchInterval: 30_000,
  });
  const healthError = useLoadError(healthQuery);
  const queueError = useLoadError(queueQuery);
  const reasonsError = useLoadError(reasonsQuery);
  const health = healthQuery.data;
  const queue = queueQuery.data;
  const reasons = reasonsQuery.data ?? [];
  // Items the retry ladder isn't draining. A healthy queue has none.
  const stuck = queue?.stuck_at_attempt_cap ?? 0;

  const summary = [
    health &&
      (health.runs_24h === 0
        ? "No runs in 24 h"
        : `${int(health.processed)} processed, ${count(health.errors, "error")} in 24 h`),
    queue &&
      (queue.oldest_ready_enqueued_at
        ? `oldest ready ${relativeTime(queue.oldest_ready_enqueued_at)}`
        : "queue empty"),
    queue && `${int(queue.dead_letter_total)} dead-lettered`,
    stuck > 0 && `${int(stuck)} stuck at cap`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Row
      stage="Sold worker"
      errors={[healthError, queueError, reasonsError]}
      status={stageStatus([
        check(health, healthError, workerInTrouble),
        check(queue, queueError, () => stuck > 0),
        warned(latest, "dead_letter_backlog"),
      ])}
    >
      {(summary || reasons.length > 0) && (
        <>
          {summary}
          {reasons.length > 0 && (
            <div className="text-muted text-xs">
              Errors by reason: {reasons.map((r) => `${r.reason} ${int(r.count)}`).join(" · ")}
            </div>
          )}
        </>
      )}
    </Row>
  );
}

function SoldPricesRow({ trend }: { trend: ReactNode }) {
  const query = useQuery({
    // Versioned: the persister restores old shapes. Bump on any column change.
    queryKey: ["admin-sold-source-summary-v2"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("admin_sold_source_summary")
        .select(
          "source, total, fresh_7d, aging_21d, stale_21d, empty_placeholders, priced_stale_21d, most_recent_updated_at",
        );
      if (error) throw error;
      return (data ?? []) as SoldSourceStat[];
    },
    refetchInterval: 60_000,
  });
  const error = useLoadError(query);
  const prices = query.data && summarizeFreshness(query.data);

  return (
    <Row
      stage="Sold prices"
      errors={[error]}
      trend={trend}
      status={stageStatus([check(prices, error, (p) => pricesStale(p.stalePct))])}
    >
      {prices &&
        `${count(prices.priced, "priced comp")}` +
          (prices.stalePct == null ? "" : ` · ${Math.round(prices.stalePct)}% stale (over 21 days)`)}
    </Row>
  );
}

function ObservedSalesRow({ latest, trend }: { latest: DigestTrendRow | undefined; trend: ReactNode }) {
  const query = useQuery({
    queryKey: ["admin-observed-coverage"],
    queryFn: async () => {
      const [summary, usableCount] = await Promise.all([
        supabase.from("admin_observed_coverage").select("*").single(),
        supabase
          .from("market_observed_sold_summary")
          .select("pokemon_card_image_id", { count: "exact", head: true })
          .gte("sample_size", 3),
      ]);
      if (summary.error) throw summary.error;
      if (usableCount.error) throw usableCount.error;
      // HEAD request: postgrest-js turns a bodyless 404 into no error and no count.
      if (usableCount.count == null) throw new Error("count missing");
      return { ...summary.data, cards_usable: usableCount.count } as ObservedCoverage;
    },
    refetchInterval: 120_000,
  });
  const error = useLoadError(query);
  const observed = query.data;
  const stalled = warned(latest, "qty_delta_stalled");

  return (
    <Row
      stage="Observed sales"
      errors={[error]}
      trend={trend}
      status={stageStatus([check(observed, error, (o) => o.qty_delta_30d === 0), stalled])}
    >
      {[
        observed &&
          `${count(observed.qty_delta_30d, "confirmed sale")} in 30 days · ${count(observed.cards_usable, "card")} usable`,
        stalled && `no new sales in 3 days (${shortDay(latest!.day_utc)})`,
      ]
        .filter(Boolean)
        .join(" · ")}
    </Row>
  );
}

function DealCoverageRow({
  latest,
  loaded,
  error,
  trend,
}: {
  latest: DigestTrendRow | undefined;
  loaded: boolean;
  error: unknown;
  trend: ReactNode;
}) {
  // Nothing measured is neither fine nor failing, so the status stays blank.
  const measured = latest && latest.deal != null ? latest : undefined;
  return (
    <Row
      stage="Deal coverage"
      errors={[error]}
      trend={trend}
      status={stageStatus([
        check(measured, !loaded && error, (d) => warned(d, "deal_coverage_low")),
      ])}
    >
      {loaded &&
        (!latest
          ? "No health checks recorded yet."
          : measured
            ? `${pct(measured.deal!)} of eligible cards fresh (${shortDay(measured.day_utc)})`
            : `Not measured (${shortDay(latest.day_utc)})`)}
    </Row>
  );
}

function BudgetLine({ label, budget, error }: BudgetState) {
  const tone = budget && budgetTone(budget.calls_used, budget.daily_cap);
  return (
    <li>
      {label}
      {budget === null && ":"}{" "}
      <LoadError error={error} />
      {budget === undefined
        ? !error && <span className="text-muted">Loading…</span>
        : !budget
          ? "none yet"
          : (
              <>
                <span className={tone ? `admin-stat-value--${tone}` : undefined}>
                  {formatBudget(budget.calls_used, budget.daily_cap)}
                </span>
                {budget.tokens_available != null && ` · ${int(budget.tokens_available)} tokens left`}
              </>
            )}
    </li>
  );
}

function BudgetsRow() {
  const budgets = useApiBudgets();
  return (
    <Row stage="API budgets" status={stageStatus(budgets.map((b) => check(b.budget, b.error, budgetNearCap)))}>
      <ul className="admin-pipe-budgets" role="list">
        {budgets.map((b) => (
          <BudgetLine key={b.label} {...b} />
        ))}
      </ul>
    </Row>
  );
}

/** One row per stage of the data pipeline: where it stands, its 30-day trend, and whether to look into it. */
export default function PipelineTable() {
  const digestQuery = useQuery({
    queryKey: ["admin-digest-trends"],
    queryFn: async () => {
      // Single keys, never all of `metrics`: it is large, and this is persisted to IndexedDB.
      const { data, error } = await supabase
        .from("data_health_digest")
        .select(
          "day_utc, issues, stale:metrics->stale_ratio_pct, qty:metrics->qty_delta_30d, deal:metrics->deal_coverage_pct",
        )
        .order("day_utc", { ascending: false })
        .limit(DIGEST_HISTORY_DAYS);
      if (error) throw error;
      return (data ?? []) as unknown as DigestTrendRow[];
    },
    refetchInterval: 5 * 60_000,
  });
  const digestError = useLoadError(digestQuery);
  const digests = digestQuery.data;

  const trend = (key: "stale" | "qty" | "deal", label: string, format: (n: number) => string) => {
    if (!digests) return digestError ? <span className="text-muted text-xs">Couldn't load</span> : null;
    const values = trendSeries(
      digests.map((d) => ({ day_utc: d.day_utc, value: d[key] })),
      utcDay(new Date(digestQuery.dataUpdatedAt)),
    );
    return <TrendLine values={values} label={label} format={format} />;
  };

  return (
    <section className="admin-pipe">
      <h2 id="admin-pipe-title">Pipeline</h2>
      <table aria-labelledby="admin-pipe-title">
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col">Now</th>
            <th scope="col">30 days</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          <CatalogRow />
          <SoldWorkerRow latest={digests?.[0]} />
          <SoldPricesRow trend={trend("stale", "Stale share", pct)} />
          <ObservedSalesRow latest={digests?.[0]} trend={trend("qty", "Confirmed sales", int)} />
          <DealCoverageRow
            latest={digests?.[0]}
            loaded={digests !== undefined}
            error={digestError}
            trend={trend("deal", "Deal coverage", pct)}
          />
          <BudgetsRow />
        </tbody>
      </table>
    </section>
  );
}
