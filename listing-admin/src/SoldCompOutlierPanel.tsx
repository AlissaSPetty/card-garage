import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { LoadError, errorText } from "./admin/LoadError";
import { usePricechartingMatches } from "./admin/usePricechartingMatches";
import { relativeTime } from "./adminTime";
import {
  BAD_DATA_PC_REASON,
  BULK_OUTLIER_REVIEW_CAP,
  CORROBORATION_LABEL,
  EMPTY_OUTLIER_FILTERS,
  LIKELY_CAUSE_LABEL,
  OUTLIER_ROW_SELECT,
  PC_FLAGS,
  applyOutlierFilters,
  bulkActionStates,
  bulkPreview,
  bulkResultSummary,
  outlierKey,
  outlierPhaseChip,
  rowRejectAction,
  rowWrongMatchResult,
  selectAllMatching,
  sourceShortLabel,
  visibleOutlierRows,
  type BulkAction,
  type BulkResult,
  type OutlierFilters,
  type OutlierRow,
  type OutlierSide,
  type PcFlag,
} from "./outlierReview";
import { Select } from "./ui";

/**
 * Sold Comp Outliers panel on /admin, with bulk review (data-audit PR 9,
 * migration 20261080000000). Filters run server-side; every count shown is a
 * server count (the facets view or `count: "exact"`), never a length of a
 * row-capped read. The row list is capped at the RPC's per-call cap, so
 * "select all matching" can always select everything it shows.
 *
 * Three bulk actions, each behind a preview + confirm step:
 *  - Wrong match (PriceCharting only): negative-caches the mapping, deletes
 *    the card's PriceCharting snapshots and the comp, records bad_data. For
 *    PriceCharting this — not a bad_data verdict — is what sticks.
 *  - Looks right (any source): confirmed_correct, pinned to the current value.
 *    Never offered unfiltered: needs a source/side/flag/set filter.
 *  - Bad data: review_sold_comp('bad_data') per row. Refused while a
 *    PriceCharting row outside launch week is selected.
 *
 * Per row: Looks right, plus Wrong match (PriceCharting, with a confirm) or Bad
 * data (`rowRejectAction()`). Each PriceCharting row names the product it is
 * matched to, so the match can be judged before that permanent action.
 *
 * Launch week (price-discovery PR 6, 20261104000000): "Hide launch week" is ON
 * by default (server-side, and guarded client-side so "select all matching"
 * respects it); each row carries a phase chip; Wrong match is disabled while
 * any selected row is in presale / launch week (the RPC skips those pairs).
 *
 * Condition gap (outlier-condition-gap, 20261109000000): rows the view labels
 * likely_cause = 'condition_gap' are hidden by default the same way ("Hide
 * condition gaps", server-side + client guard); shown, they carry a "Likely
 * cause" chip. Bulk actions act on whatever is visible — nothing is reviewed
 * or deleted by the label itself.
 */

type RowResult = { key: string; saved: boolean; text: string };

type Facet = { dimension: string; label: string; n: number };

export const OUTLIER_ROWS_KEY = "admin-sold-comp-outliers";
export const OUTLIER_FACETS_KEY = "admin-sold-comp-outlier-facets";

const RPC_BY_ACTION: Record<BulkAction, string> = {
  wrong_match: "mark_pricecharting_wrong_match_bulk",
  confirmed_correct: "review_sold_comps_bulk",
  bad_data: "review_sold_comps_bulk",
};

const ACTION_LABEL: Record<BulkAction, string> = {
  wrong_match: "Wrong match",
  confirmed_correct: "Looks right",
  bad_data: "Bad data",
};

export default function SoldCompOutlierPanel() {
  const queryClient = useQueryClient();
  const [filters, setFiltersState] = useState<OutlierFilters>(EMPTY_OUTLIER_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [resultText, setResultText] = useState<string | null>(null);
  const [truncatedNote, setTruncatedNote] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [rowResult, setRowResult] = useState<RowResult | null>(null);

  const setFilters = (next: OutlierFilters) => {
    setFiltersState(next);
    setSelected(new Set());
    setPending(null);
    setTruncatedNote(false);
    setConfirmKey(null);
    setRowResult(null);
  };

  const { data: facets } = useQuery({
    queryKey: [OUTLIER_FACETS_KEY],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("admin_sold_comp_outlier_facets")
        .select("dimension, label, n");
      if (error) throw error;
      return (data ?? []) as Facet[];
    },
    refetchInterval: 120_000,
  });

  const { data: listing, isError } = useQuery({
    queryKey: [OUTLIER_ROWS_KEY, filters],
    queryFn: async () => {
      const base = supabase
        .from("admin_sold_comp_outliers")
        .select(OUTLIER_ROW_SELECT, { count: "exact" });
      const { data, error, count } = await applyOutlierFilters(base, filters).limit(BULK_OUTLIER_REVIEW_CAP);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as OutlierRow[], total: count ?? null };
    },
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });

  // Client-side mirror of the server's launch-week / condition-gap filters (see visibleOutlierRows).
  const rows = useMemo(
    () => (listing?.rows ? visibleOutlierRows(listing.rows, filters) : null),
    [listing?.rows, filters],
  );
  const total = listing?.total ?? null;
  const matches = usePricechartingMatches(
    (rows ?? []).filter((r) => r.source === "pricecharting").map((r) => r.pokemon_card_image_id),
  );

  const facet = (dimension: string, label: string): number | null =>
    facets?.find((f) => f.dimension === dimension && f.label === label)?.n ?? null;
  const facetList = (dimension: string): Facet[] =>
    (facets ?? []).filter((f) => f.dimension === dimension).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  const sideCount = (side: OutlierSide): number | null => {
    const parts = facetList("source_side").filter(
      (f) => f.label.endsWith(`:${side}`) && (filters.source == null || f.label === `${filters.source}:${side}`),
    );
    return facets ? parts.reduce((s, f) => s + f.n, 0) : null;
  };

  const selectedRows = useMemo(
    () => (rows ?? []).filter((r) => selected.has(outlierKey(r))),
    [rows, selected],
  );
  const states = bulkActionStates(selectedRows, filters);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: [OUTLIER_ROWS_KEY] });
    queryClient.invalidateQueries({ queryKey: [OUTLIER_FACETS_KEY] });
  };

  // One row. A saved verdict says nothing: the row changes or leaves the list.
  const rowMutation = useMutation({
    mutationFn: async ({ row, action }: { row: OutlierRow; action: BulkAction }) => {
      if (action === "wrong_match") {
        const { data, error } = await supabase.rpc(RPC_BY_ACTION.wrong_match, {
          p_items: [{ card_id: row.pokemon_card_image_id, card_type: row.card_type }],
        });
        if (error) throw error;
        return rowWrongMatchResult(row.card_name, (data ?? {}) as BulkResult);
      }
      const { error } = await supabase.rpc("review_sold_comp", {
        p_card_id: row.pokemon_card_image_id,
        p_card_type: row.card_type,
        p_verdict: action,
      });
      if (error) throw error;
      return null;
    },
    onMutate: () => {
      setResultText(null);
      setRowResult(null);
    },
    onSuccess: (result, { row }) => {
      if (!result) return;
      setResultText(result.text);
      setRowResult({ key: outlierKey(row), ...result });
    },
    onError: (err, { row }) => {
      const text = `Failed: ${errorText(err)}`;
      setResultText(text);
      setRowResult({ key: outlierKey(row), saved: false, text });
    },
    onSettled: invalidate,
  });

  const bulkMutation = useMutation({
    mutationFn: async (input: { action: BulkAction; rows: OutlierRow[] }) => {
      const items = input.rows.map((r) => ({ card_id: r.pokemon_card_image_id, card_type: r.card_type }));
      const args: Record<string, unknown> = { p_items: items };
      if (input.action !== "wrong_match") args.p_verdict = input.action;
      const { data, error } = await supabase.rpc(RPC_BY_ACTION[input.action], args);
      if (error) throw error;
      return { action: input.action, result: (data ?? {}) as BulkResult };
    },
    onMutate: () => setRowResult(null),
    onSuccess: ({ action, result }) => {
      setResultText(bulkResultSummary(action, result));
      setSelected(new Set());
      setPending(null);
      setTruncatedNote(false);
    },
    onError: (err: unknown) => {
      setResultText(`Failed: ${err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)}`);
      setPending(null);
    },
    onSettled: invalidate,
  });

  const toggle = (row: OutlierRow) => {
    setPending(null);
    setSelected((prev) => {
      const next = new Set(prev);
      const k = outlierKey(row);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const selectAll = () => {
    const { keys, truncated } = selectAllMatching(rows ?? [], total);
    setSelected(keys);
    setTruncatedNote(truncated);
    setPending(null);
  };

  const toggleFlag = (flag: PcFlag) => {
    const has = filters.pcFlags.includes(flag);
    setFilters({
      ...filters,
      pcFlags: has ? filters.pcFlags.filter((f) => f !== flag) : [...filters.pcFlags, flag],
    });
  };

  const preview = pending ? bulkPreview(pending, selectedRows) : null;
  const filtersDirty =
    filters.source != null ||
    filters.side != null ||
    filters.pcFlags.length > 0 ||
    filters.cardSet != null ||
    filters.review !== "all" ||
    filters.hideLaunchWeek !== EMPTY_OUTLIER_FILTERS.hideLaunchWeek ||
    filters.hideConditionGap !== EMPTY_OUTLIER_FILTERS.hideConditionGap;
  const conditionGapCount = facet("likely_cause", "condition_gap");

  return (
    <section>
      <h2>
        Sold Comp Outliers
      </h2>
      <p className="text-muted text-xs" style={{ marginBottom: "0.5rem" }}>
        Sold comps whose price is outside 25%–400% of their finish's TCGplayer baseline — likely parse errors, wrong-card matches, or lots/slabs that slipped through. "Looks right" acknowledges a row (it stops counting toward the digest until its value changes); "Bad data" deletes the comp and its snapshots; "Wrong match" (PriceCharting only) also negative-caches the mapping so the next refresh cannot re-create it.
      </p>

      <div className="outlier-filters" role="group" aria-label="Outlier filters" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center", marginBottom: "0.5rem" }}>
        <label className="text-xs">
          Source{" "}
          <Select
            aria-label="Source"
            value={filters.source ?? ""}
            onChange={(e) => setFilters({ ...filters, source: e.target.value || null })}
          >
            <option value="">All</option>
            {facetList("source").map((f) => (
              <option key={f.label} value={f.label}>
                {sourceShortLabel(f.label)} ({f.n})
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs">
          Side{" "}
          <Select
            aria-label="Side"
            value={filters.side ?? ""}
            onChange={(e) => setFilters({ ...filters, side: (e.target.value || null) as OutlierSide | null })}
          >
            <option value="">Both</option>
            {(["low", "high"] as const).map((s) => {
              const n = sideCount(s);
              return (
                <option key={s} value={s}>
                  {s === "low" ? "Low (< 0.25×)" : "High (> 4×)"}{n != null ? ` (${n})` : ""}
                </option>
              );
            })}
          </Select>
        </label>
        <label className="text-xs">
          Set{" "}
          <Select
            aria-label="Card set"
            value={filters.cardSet ?? ""}
            onChange={(e) => setFilters({ ...filters, cardSet: e.target.value || null })}
          >
            <option value="">All sets</option>
            {facetList("card_set").map((f) => (
              <option key={f.label} value={f.label}>
                {f.label || "(none)"} ({f.n})
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs">
          Review{" "}
          <Select
            aria-label="Review state"
            value={filters.review}
            onChange={(e) => setFilters({ ...filters, review: e.target.value as OutlierFilters["review"] })}
          >
            <option value="all">All</option>
            <option value="unreviewed">Unreviewed{facet("review", "unreviewed") != null ? ` (${facet("review", "unreviewed")})` : ""}</option>
            <option value="reviewed">Reviewed{facet("review", "reviewed") != null ? ` (${facet("review", "reviewed")})` : ""}</option>
          </Select>
        </label>
        <span className="text-xs" role="group" aria-label="PriceCharting flags">
          PriceCharting flags:{" "}
          {PC_FLAGS.map((f) => (
            <label key={f.key} style={{ marginRight: "0.5em" }}>
              <input
                type="checkbox"
                checked={filters.pcFlags.includes(f.key)}
                onChange={() => toggleFlag(f.key)}
              />{" "}
              {f.label}
              {facet("pc_flag", f.key) != null ? ` (${facet("pc_flag", f.key)})` : ""}
            </label>
          ))}
        </span>
        <label
          className="text-xs"
          title="Hide cards in presale or launch week (release day 0-7): their price disagreement is most likely launch hype, and Wrong match is refused for them until day 8."
        >
          <input
            type="checkbox"
            checked={filters.hideLaunchWeek}
            onChange={() => setFilters({ ...filters, hideLaunchWeek: !filters.hideLaunchWeek })}
          />{" "}
          Hide launch week
        </label>
        <label
          className="text-xs"
          title={LIKELY_CAUSE_LABEL.condition_gap.title}
        >
          <input
            type="checkbox"
            checked={filters.hideConditionGap}
            onChange={() => setFilters({ ...filters, hideConditionGap: !filters.hideConditionGap })}
          />{" "}
          Hide condition gaps
          {conditionGapCount != null ? ` (${conditionGapCount})` : ""}
        </label>
        {filtersDirty && (
          <button type="button" onClick={() => setFilters(EMPTY_OUTLIER_FILTERS)}>
            Reset filters
          </button>
        )}
      </div>

      {total != null && (
        <p className="text-xs text-muted" style={{ margin: "0 0 0.4rem" }} data-testid="outlier-match-count">
          {total} match the filter
          {total > BULK_OUTLIER_REVIEW_CAP ? ` — showing the first ${BULK_OUTLIER_REVIEW_CAP} (the per-action cap)` : ""}.
        </p>
      )}

      <div className="outlier-bulk-bar" role="group" aria-label="Bulk review" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center", marginBottom: "0.5rem" }}>
        <button type="button" onClick={selectAll} disabled={!rows || rows.length === 0 || bulkMutation.isPending}>
          {total != null && total > BULK_OUTLIER_REVIEW_CAP
            ? `Select first ${BULK_OUTLIER_REVIEW_CAP} of ${total} matching`
            : `Select all matching${total != null ? ` (${total})` : ""}`}
        </button>
        {selected.size > 0 && (
          <button type="button" onClick={() => { setSelected(new Set()); setPending(null); setTruncatedNote(false); }}>
            Clear selection
          </button>
        )}
        <span className="text-xs" data-testid="outlier-selected-count">{selectedRows.length} selected</span>
        {(["wrong_match", "confirmed_correct", "bad_data"] as const).map((action) => (
          <button
            key={action}
            type="button"
            disabled={!states[action].enabled || bulkMutation.isPending}
            title={states[action].reason ?? undefined}
            onClick={() => setPending(action)}
          >
            {ACTION_LABEL[action]}…
          </button>
        ))}
        {/* A disabled button's title can't be reached by keyboard or touch. */}
        {states.bad_data.reason === BAD_DATA_PC_REASON && (
          <span className="text-xs text-muted">{BAD_DATA_PC_REASON}</span>
        )}
      </div>
      {truncatedNote && (
        <p className="text-xs" role="note" style={{ margin: "0 0 0.4rem" }}>
          {total} rows match, but one action takes at most {BULK_OUTLIER_REVIEW_CAP}. Selected the first {BULK_OUTLIER_REVIEW_CAP}; run the action, then select again for the rest.
        </p>
      )}

      {preview && pending && (
        <div className="admin-confirm" role="alertdialog" aria-label="Confirm bulk action" style={{ border: "1px solid currentColor", borderRadius: 6, padding: "0.6rem", marginBottom: "0.6rem" }}>
          <p className="text-sm" style={{ margin: 0 }} data-testid="outlier-preview">{preview.headline}</p>
          {preview.notes.map((n) => (
            <p key={n} className="text-xs text-muted" style={{ margin: "0.3rem 0 0" }}>{n}</p>
          ))}
          <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              // A refetch can change the selected rows while this is open.
              disabled={bulkMutation.isPending || !states[pending].enabled}
              onClick={() => bulkMutation.mutate({ action: pending, rows: selectedRows })}
            >
              Confirm {ACTION_LABEL[pending].toLowerCase()} ({selectedRows.length})
            </button>
            <button type="button" onClick={() => setPending(null)} disabled={bulkMutation.isPending}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {resultText && (
        <p className="text-xs" role="status" style={{ margin: "0 0 0.5rem" }}>{resultText}</p>
      )}

      {isError ? (
        <p className="error text-sm">Couldn't load outliers.</p>
      ) : !rows ? (
        <p className="text-muted text-sm">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="success text-sm">
          {filtersDirty ? "No outliers match these filters." : "No outliers — all sold comps are within the plausibility range."}
        </p>
      ) : (
        <>
        <LoadError error={matches.error} />
        <div className="admin-table-wrap">
          <table className="outlier-table">
            <thead>
              <tr>
                <th><span className="sr-only">Select</span></th>
                <th>Card</th>
                <th title="Price-discovery phase of the card (price_discovery_phase)">Phase</th>
                <th>Finish</th>
                <th>Source</th>
                <th title="Sample size">n</th>
                <th>Sold comp</th>
                <th>TCGplayer</th>
                <th title="sold comp / TCGplayer">Ratio</th>
                <th title="Does the comp agree with its own finish's TCGplayer market? (sold_comp_corroboration)">TCG check</th>
                <th title="Likely cause, when the view can tell (sold_comp_likely_condition_gap); blank = unknown">Likely cause</th>
                <th title="PriceCharting mapping flags">Flags</th>
                <th>Last updated</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const k = outlierKey(row);
                const flags = PC_FLAGS.filter((f) => row[f.column as keyof OutlierRow] === true).map((f) => f.label);
                const chip = outlierPhaseChip(row);
                if (row.source === "pricecharting" && row.pc_mapping_live === false) flags.push("negative-cached");
                return (
                  <tr key={k} className={row.review_verdict === "confirmed_correct" ? undefined : "admin-row--warn"}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.card_name} ${row.card_type}`}
                        checked={selected.has(k)}
                        onChange={() => toggle(row)}
                      />
                    </td>
                    <td className="text-xs" title={row.pokemon_card_image_id}>
                      <Link to={`/card/${row.pokemon_card_image_id}`} className="admin-nav-link">
                        {row.card_name}
                      </Link>
                      {row.card_set && <div className="text-muted">{row.card_set}</div>}
                      {row.source === "pricecharting" && <div>{matches.matchText(row.pokemon_card_image_id)}</div>}
                    </td>
                    <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
                      {chip ? (
                        <span
                          className="tcg-basis-badge tcg-basis-badge--sm tcg-basis-badge--neutral"
                          title={chip.title}
                          data-testid="outlier-phase-chip"
                        >
                          {chip.label}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{row.card_type}</td>
                    <td className="text-xs">
                      {sourceShortLabel(row.source)}
                      {row.launch_week_included === true && (
                        <span
                          className="text-muted"
                          title="This observed comp still includes presale / launch-week sales: not enough later sales yet to leave them out."
                          data-testid="outlier-lw-included"
                        >
                          {" "}· incl. launch wk
                        </span>
                      )}
                    </td>
                    <td>{row.sample_size ?? "—"}</td>
                    <td>${(row.average_price_cents / 100).toFixed(2)}</td>
                    <td title={row.baseline_finish ? `Baseline: ${row.baseline_finish}` : undefined}>
                      ${(row.tcgplayer_price_cents / 100).toFixed(2)}
                    </td>
                    <td className={row.price_ratio < 0.25 || row.price_ratio > 4 ? "admin-fail-count" : ""}>
                      {row.price_ratio}×
                    </td>
                    <td className="text-xs">{CORROBORATION_LABEL[row.corroboration] ?? "—"}</td>
                    <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
                      {row.likely_cause && LIKELY_CAUSE_LABEL[row.likely_cause] ? (
                        <span
                          className="tcg-basis-badge tcg-basis-badge--sm tcg-basis-badge--neutral"
                          title={LIKELY_CAUSE_LABEL[row.likely_cause].title}
                          data-testid="outlier-likely-cause"
                        >
                          {LIKELY_CAUSE_LABEL[row.likely_cause].label}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="text-xs">{flags.length > 0 ? flags.join(", ") : "—"}</td>
                    <td className="admin-time-cell text-xs" title={row.updated_at}>
                      {relativeTime(row.updated_at)}
                    </td>
                    <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
                      <OutlierReviewCell
                        row={row}
                        busy={rowMutation.isPending}
                        confirming={confirmKey === k}
                        result={rowResult?.key === k ? rowResult : null}
                        onConfirming={(open) => setConfirmKey(open ? k : null)}
                        onAction={(action) =>
                          rowMutation.mutate({ row, action }, { onSettled: () => setConfirmKey((open) => (open === k ? null : open)) })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

/** The review buttons of one row, with the confirm step of "Wrong match" in their place while it is open. */
function OutlierReviewCell({
  row,
  busy,
  confirming,
  result,
  onConfirming,
  onAction,
}: {
  row: OutlierRow;
  busy: boolean;
  confirming: boolean;
  result: RowResult | null;
  onConfirming: (open: boolean) => void;
  onAction: (action: BulkAction) => void;
}) {
  const reject = rowRejectAction(row);
  const confirmRef = useRef<HTMLDivElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const questionId = useId();
  const saved = result?.saved === true;

  useEffect(() => {
    if (confirming) {
      wasConfirming.current = true;
      confirmRef.current?.focus();
    } else if (wasConfirming.current && !busy) {
      wasConfirming.current = false;
      // Focus was in the confirm that just closed. A saved row is about to
      // leave the list, so go on to the next card; else back to the button.
      if (document.activeElement && document.activeElement !== document.body) return;
      const next = rejectRef.current?.closest("tr")?.nextElementSibling?.querySelector<HTMLElement>("a");
      (saved && next ? next : rejectRef.current)?.focus();
    }
  }, [confirming, busy, saved]);

  if (row.review_verdict === "confirmed_correct") {
    return (
      <span className="admin-status" title="Acknowledged: re-enters the queue if the value changes">
        ✓ verified
      </span>
    );
  }
  if (confirming) {
    return (
      <div
        ref={confirmRef}
        tabIndex={-1}
        role="alertdialog"
        aria-label={`Confirm wrong match for ${row.card_name}`}
        aria-describedby={questionId}
        className="outlier-confirm"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) onConfirming(false);
        }}
      >
        <p id={questionId}>
          Stop using this PriceCharting match? The card won't get a PriceCharting price again.
        </p>
        <button type="button" disabled={busy} onClick={() => onAction("wrong_match")}>
          Wrong match
        </button>{" "}
        <button type="button" className="secondary" disabled={busy} onClick={() => onConfirming(false)}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        title="Acknowledge: the price is real; stop alarming on this row until its value changes"
        onClick={() => onAction("confirmed_correct")}
      >
        Looks right
      </button>{" "}
      <button
        ref={rejectRef}
        type="button"
        disabled={busy}
        title={
          reject === "wrong_match"
            ? "Stop using this PriceCharting match and delete the prices it gave this card"
            : "Delete this comp and its snapshots: the pipeline will re-fetch through the guards"
        }
        onClick={() => (reject === "wrong_match" ? onConfirming(true) : onAction("bad_data"))}
      >
        {ACTION_LABEL[reject]}
      </button>
      {result && <div className="outlier-row-result">{result.text}</div>}
    </>
  );
}
