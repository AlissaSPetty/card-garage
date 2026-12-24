import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { supabase } from "../supabaseClient";
import { Select } from "../ui";
import { LoadError, useLoadError } from "./LoadError";
import { useLastOkRun } from "./useLastOkRun";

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

/**
 * Functions whose last good run shows while the log is closed. Not
 * catalog-finalize-verifier: it logs only when it repairs a missed finalize, so
 * having no run on record is normal for it.
 */
export const RUN_LOG_FUNCTIONS = ["pokemon-card-images-ingest", "catalog-finalize"];

function formatDuration(ms: number | null): string {
  if (ms == null) return "\u2014";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function friendlyName(fn: string): string {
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

/** The paged table. Mounted only while the toggle is open, so it loads only then. */
function RunTable() {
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

  return (
    <>
      {ingestUpdated > 0 && (
        <p className="admin-refresh-note">refreshed {relativeTime(new Date(ingestUpdated).toISOString())}</p>
      )}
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
                      <span>{row.items_processed ?? "\u2014"}</span>
                      <span className="text-muted"> / {row.items_skipped ?? "\u2014"}</span>
                      <span className={row.items_failed ? "admin-fail-count" : " text-muted"}>
                        {" "}/ {row.items_failed ?? "\u2014"}
                      </span>
                    </td>
                    <td>{row.rows_written != null ? row.rows_written.toLocaleString() : "\u2014"}</td>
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
    </>
  );
}

/** Failed runs and the last good ones, with every run behind a toggle. */
export default function IngestRunLog() {
  const [open, setOpen] = useState(false);
  const failedQuery = useQuery({
    queryKey: ["admin-ingest-failed-7d"],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("ingest_run_log")
        .select("id", { count: "exact", head: true })
        .eq("ok", false)
        .gte("ran_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
      if (error) throw error;
      // HEAD request: postgrest-js turns a bodyless 404 into no error and no count.
      if (count == null) throw new Error("count missing");
      return count;
    },
    refetchInterval: 60_000,
  });
  const failedError = useLoadError(failedQuery);
  // Hooks in a loop are safe here: the list never changes length.
  const lastRuns = RUN_LOG_FUNCTIONS.map((name) => {
    const query = useLastOkRun(name);
    return { name: friendlyName(name), at: query.data, error: useLoadError(query) };
  });
  // Every request here reads one table, so one message covers them.
  const error = failedError ?? lastRuns.find((r) => r.error)?.error;
  const summary = lastRuns
    .filter((r) => r.at !== undefined)
    .map((r) => (r.at ? `${r.name} last succeeded ${relativeTime(r.at)}` : `${r.name} has no successful run on record`))
    .join(" · ");

  return (
    <section>
      <h2>
        Ingest runs
        {failedQuery.data !== undefined && `: ${failedQuery.data.toLocaleString("en-US")} failed in 7 days`}
      </h2>
      <LoadError error={error} />
      {summary ? <p className="text-sm">{summary}</p> : !error && <p className="text-muted text-sm">Loading…</p>}
      <details className="admin-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Show runs</summary>
        {open && <RunTable />}
      </details>
    </section>
  );
}
