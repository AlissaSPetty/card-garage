import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { applyThemeToDocument, type Theme } from "./theme";
import { supabase } from "./supabaseClient";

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

type SoldHealth = {
  runs_24h: number;
  items_dequeued: number;
  processed: number;
  empty_results: number;
  errors: number;
  time_budget_hits: number;
  api_budget_hits: number;
  last_run_at: string | null;
};

type FailedGroup = {
  group_id: number;
  name: string;
  attempts: number;
  max_attempts: number;
  last_attempt_at: string;
  last_error: string | null;
};

type CatalogMeta = {
  tcgcsv_catalog_generation: number;
  tcgcsv_ingest_running: boolean;
  updated_at: string;
};

function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 90) return `${Math.round(diff)}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  return `${Math.round(diff / 86400)}d ago`;
}

function formatDuration(ms: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function friendlyName(fn: string): string {
  if (fn === "pokemon-card-images-ingest") return "Catalog Fetch";
  if (fn === "catalog-finalize") return "Finalize";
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
  if (row.function_name === "pokemon-card-images-ingest") {
    const total = row.meta.total_groups;
    return total != null ? `${total} groups total` : null;
  }
  return null;
}

export default function AdminPage({ session, theme, setTheme, onSignOut }: Props) {
  const { data: ingestRows, dataUpdatedAt: ingestUpdated } = useQuery({
    queryKey: ["admin-ingest-run-log"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ingest_run_log")
        .select("id, ran_at, function_name, triggered_by, ok, done, duration_ms, items_processed, items_skipped, items_failed, rows_written, error_summary, meta")
        .order("ran_at", { ascending: false })
        .limit(60);
      if (error) throw error;
      return (data ?? []) as IngestRunRow[];
    },
    refetchInterval: 30_000,
  });

  const { data: soldHealth } = useQuery({
    queryKey: ["admin-sold-health"],
    queryFn: async () => {
      const { data, error } = await supabase.from("market_sold_fetch_health").select("*").single();
      if (error) throw error;
      return data as SoldHealth;
    },
    refetchInterval: 30_000,
  });

  const { data: failedGroups } = useQuery({
    queryKey: ["admin-failed-groups"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tcgcsv_ingest_failed_groups")
        .select("group_id, name, attempts, max_attempts, last_attempt_at, last_error")
        .order("last_attempt_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as FailedGroup[];
    },
    refetchInterval: 60_000,
  });

  const { data: catalogMeta } = useQuery({
    queryKey: ["admin-catalog-meta"],
    queryFn: async () => {
      const { data, error } = await supabase.from("listing_catalog_meta").select("*").single();
      if (error) throw error;
      return data as CatalogMeta;
    },
    refetchInterval: 30_000,
  });

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">Ingest Health</h1>
          {catalogMeta && (
            <p className="app-header-meta">
              Generation {catalogMeta.tcgcsv_catalog_generation}
              {" · "}
              <span className={catalogMeta.tcgcsv_ingest_running ? "admin-running" : "admin-idle"}>
                {catalogMeta.tcgcsv_ingest_running ? "Ingest running" : "Idle"}
              </span>
              {" · "}
              updated {relativeTime(catalogMeta.updated_at)}
            </p>
          )}
        </div>
        <div className="app-header-actions">
          <Link to="/" className="admin-nav-link">
            ← Dashboard
          </Link>
          <button
            type="button"
            className="secondary theme-toggle"
            onClick={() => {
              const next = theme === "light" ? "dark" : "light";
              setTheme(next);
              applyThemeToDocument(next);
            }}
          >
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
          <button type="button" className="secondary" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>

      <section>
        <h2>
          Ingest Run Log
          {ingestUpdated > 0 && (
            <span className="admin-refresh-note">
              refreshed {relativeTime(new Date(ingestUpdated).toISOString())}
            </span>
          )}
        </h2>
        {!ingestRows ? (
          <p className="text-muted text-sm">Loading…</p>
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
      </section>

      <section>
        <h2>Sold Comps Worker (last 24 h)</h2>
        {!soldHealth ? (
          <p className="text-muted text-sm">Loading…</p>
        ) : (
          <>
            <div className="admin-stat-row">
              <div className="admin-stat">
                <span className="admin-stat-value">{soldHealth.runs_24h}</span>
                <span className="admin-stat-label">runs</span>
              </div>
              <div className="admin-stat">
                <span className="admin-stat-value">{soldHealth.items_dequeued}</span>
                <span className="admin-stat-label">dequeued</span>
              </div>
              <div className="admin-stat">
                <span className="admin-stat-value admin-stat-value--good">{soldHealth.processed}</span>
                <span className="admin-stat-label">processed</span>
              </div>
              <div className="admin-stat">
                <span className="admin-stat-value">{soldHealth.empty_results}</span>
                <span className="admin-stat-label">empty</span>
              </div>
              <div className="admin-stat">
                <span className={`admin-stat-value ${soldHealth.errors > 0 ? "admin-stat-value--errors" : ""}`}>
                  {soldHealth.errors}
                </span>
                <span className="admin-stat-label">errors</span>
              </div>
              <div className="admin-stat">
                <span className="admin-stat-value">{soldHealth.time_budget_hits}</span>
                <span className="admin-stat-label">time limit hits</span>
              </div>
              <div className="admin-stat">
                <span className="admin-stat-value">{soldHealth.api_budget_hits}</span>
                <span className="admin-stat-label">budget hits</span>
              </div>
            </div>
            {soldHealth.last_run_at && (
              <p className="text-muted text-xs" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                Last run {relativeTime(soldHealth.last_run_at)}
              </p>
            )}
            {soldHealth.errors > soldHealth.processed * 3 && (
              <p className="admin-health-warning">
                High error rate ({soldHealth.errors} errors vs {soldHealth.processed} processed) — Finding API 503s are expected; check proxy if processed count is also zero.
              </p>
            )}
          </>
        )}
      </section>

      <section>
        <h2>
          Failed Catalog Groups
          {failedGroups && failedGroups.length > 0 && (
            <span className="admin-status admin-status--warn" style={{ marginLeft: "0.6em" }}>
              {failedGroups.length}
            </span>
          )}
        </h2>
        {!failedGroups ? (
          <p className="text-muted text-sm">Loading…</p>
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
                </tr>
              </thead>
              <tbody>
                {failedGroups.map((g) => (
                  <tr key={g.group_id} className="admin-row--error">
                    <td>{g.group_id}</td>
                    <td>{g.name}</td>
                    <td>
                      {g.attempts} / {g.max_attempts}
                    </td>
                    <td className="text-muted text-xs" title={g.last_attempt_at}>
                      {relativeTime(g.last_attempt_at)}
                    </td>
                    <td className="admin-error-text text-xs" title={g.last_error ?? ""}>
                      {g.last_error
                        ? g.last_error.length > 80
                          ? g.last_error.slice(0, 80) + "…"
                          : g.last_error
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
