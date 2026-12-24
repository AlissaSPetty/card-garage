import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { fmtCents } from "./priceFormat";
import {
  DEFAULT_SEALED_MSRP_FILTERS,
  ERAS,
  ERA_LABEL,
  MSRP_QUERY_KEYS,
  NO_CATEGORY,
  SEALED_MSRP_BULK_CAP,
  SEALED_MSRP_COUNTS_KEY,
  SEALED_MSRP_ROWS_KEY,
  SEALED_MSRP_SELECT,
  STATUSES,
  STATUS_LABEL,
  SWSH_ON,
  SWSH_ON_LABEL,
  applySealedMsrpFilters,
  categoryLabel,
  countMatching,
  isFarFromMarket,
  isHandEntered,
  parseDollars,
  sealedMsrpCoverage,
  sealedMsrpPreview,
  sealedMsrpResultSummary,
  type SealedMsrpAction,
  type SealedMsrpCount,
  type SealedMsrpEraFilter,
  type SealedMsrpFilters,
  type SealedMsrpResult,
  type SealedMsrpRow,
  type SealedMsrpStatus,
} from "./sealedMsrpAdmin";
import { Select } from "./ui";

/**
 * Sealed MSRPs panel on /admin (migration 20261122000000): price one product,
 * or filter to a group, select, and set one price for all of it. Filters run
 * server-side and the list is capped at the RPC's per-call cap, so "select all
 * shown" can always be submitted. Every write goes through
 * admin_sealed_msrp_bulk(), which has the final say on what is skipped.
 */

type Change = {
  action: SealedMsrpAction;
  ids: string[];
  cents?: number;
  overwrite?: boolean;
  /** Added to the result line, e.g. the product and the price it had. */
  context?: string;
};

const SEARCH_DEBOUNCE_MS = 300;
const inputStyle = { width: "7rem", margin: 0 } as const;
const rowStyle = { display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" } as const;

function errorText(err: unknown): string {
  return (err as { message?: string } | null)?.message ?? String(err);
}

export default function SealedMsrpPanel() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<SealedMsrpFilters>(DEFAULT_SEALED_MSRP_FILTERS);
  const [searchText, setSearchText] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [pendingCents, setPendingCents] = useState<number | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const bulkErrorId = useId();

  const closePreview = () => {
    setPendingCents(null);
    setOverwrite(false);
  };
  const updateSelection = (next: ReadonlySet<string>) => {
    setSelected(next);
    closePreview();
  };
  const updateFilters = (patch: Partial<SealedMsrpFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    updateSelection(new Set());
  };

  useEffect(() => {
    if (searchText === filters.search) return;
    const timer = window.setTimeout(() => updateFilters({ search: searchText }), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.search]);

  useEffect(() => {
    if (pendingCents != null) confirmRef.current?.focus();
  }, [pendingCents]);

  const countsQuery = useQuery({
    queryKey: [SEALED_MSRP_COUNTS_KEY],
    queryFn: async () => {
      const { data, error } = await supabase.from("admin_sealed_msrp_counts").select("era, category, status, n");
      if (error) throw error;
      return (data ?? []) as SealedMsrpCount[];
    },
  });
  const counts = countsQuery.data;

  const rowsQuery = useQuery({
    queryKey: [SEALED_MSRP_ROWS_KEY, filters],
    queryFn: async () => {
      const base = supabase.from("admin_sealed_msrp").select(SEALED_MSRP_SELECT, { count: "exact" });
      const { data, error, count } = await applySealedMsrpFilters(base, filters).limit(SEALED_MSRP_BULK_CAP);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as SealedMsrpRow[], total: count };
    },
    placeholderData: keepPreviousData,
  });
  const rows = rowsQuery.data?.rows;
  const total = rowsQuery.data?.total ?? null;

  const selectedRows = useMemo(() => (rows ?? []).filter((r) => selected.has(r.id)), [rows, selected]);
  const preview = pendingCents != null ? sealedMsrpPreview(selectedRows, pendingCents, overwrite) : null;

  const mutation = useMutation({
    mutationFn: async (change: Change) => {
      const { data, error } = await supabase.rpc("admin_sealed_msrp_bulk", {
        p_card_ids: change.ids,
        p_action: change.action,
        p_cents: change.cents ?? null,
        p_overwrite_manual: change.overwrite ?? false,
      });
      if (error) throw error;
      return (data ?? {}) as SealedMsrpResult;
    },
    onMutate: () => setMessage(null),
    onSuccess: (result, change) => {
      const summary = sealedMsrpResultSummary(change.action, result, change.cents);
      setMessage({ text: change.context ? `${change.context}: ${summary}` : summary, isError: false });
    },
    onError: (err) => setMessage({ text: `Failed: ${errorText(err)}`, isError: true }),
    onSettled: () => {
      for (const key of MSRP_QUERY_KEYS) void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const busy = mutation.isPending;

  const openPreview = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseDollars(bulkPrice);
    setBulkError(parsed.error);
    setMessage(null);
    setOverwrite(false);
    setPendingCents(parsed.cents);
  };

  const confirmBulk = () => {
    if (pendingCents == null) return;
    mutation.mutate(
      { action: "set", ids: selectedRows.map((r) => r.id), cents: pendingCents, overwrite },
      { onSuccess: () => updateSelection(new Set()), onError: closePreview },
    );
  };

  const optionCount = (patch: Partial<SealedMsrpFilters>) =>
    counts ? ` (${countMatching(counts, { ...filters, ...patch })})` : "";
  const categories = [...new Set((counts ?? []).map((c) => c.category))].sort((a, b) =>
    a == null ? 1 : b == null ? -1 : categoryLabel(a).localeCompare(categoryLabel(b)),
  );
  const filtersDirty =
    searchText !== "" || JSON.stringify(filters) !== JSON.stringify(DEFAULT_SEALED_MSRP_FILTERS);
  const overall = counts ? sealedMsrpCoverage(counts) : null;

  return (
    <section aria-labelledby="sealed-msrp-heading">
      <h2 id="sealed-msrp-heading">Sealed MSRPs</h2>
      <p className="text-muted text-xs" style={{ marginBottom: "0.5rem" }}>
        The retail price shown for sealed products. An estimate is the standard price for that type of product. Accuracy matters: when a product has no TCGplayer price, its sold comps are checked against the MSRP, so a wrong one lets bad sales through or rejects good ones.
      </p>

      {countsQuery.isError ? (
        <p className="error text-sm">Couldn't load coverage: {errorText(countsQuery.error)}</p>
      ) : (
        counts &&
        overall && (
          <>
            <p className="text-sm" data-testid="msrp-coverage" style={{ margin: "0 0 0.4rem" }}>
              <strong>
                {overall.priced.toLocaleString("en-US")} of {overall.total.toLocaleString("en-US")}
              </strong>{" "}
              sealed products have an MSRP ({overall.percent}).
            </p>
            <div className="admin-table-wrap" style={{ marginBottom: "0.75rem" }}>
              <table className="text-xs" aria-label="MSRP coverage by release era">
                <thead>
                  <tr>
                    <th>Released</th>
                    <th>Products</th>
                    <th>With MSRP</th>
                    <th>Hand-entered</th>
                    <th>Estimate</th>
                    <th>Missing</th>
                    <th title="Marked as having no MSRP">No MSRP</th>
                  </tr>
                </thead>
                <tbody>
                  {ERAS.map((era) => {
                    const c = sealedMsrpCoverage(counts, era);
                    return (
                      <tr key={era}>
                        <td>{ERA_LABEL[era]}</td>
                        <td>{c.total}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {c.priced} ({c.percent})
                        </td>
                        <td>{c.handEntered}</td>
                        <td>{c.estimate}</td>
                        <td>{c.missing}</td>
                        <td>{c.blanked}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )
      )}

      <div role="group" aria-label="Sealed MSRP filters" style={{ ...rowStyle, alignItems: "flex-end" }}>
        <label className="text-xs">
          Status
          <Select
            value={filters.status ?? ""}
            onChange={(e) => updateFilters({ status: (e.target.value || null) as SealedMsrpStatus | null })}
          >
            <option value="">All{optionCount({ status: null })}</option>
            {STATUSES.filter((s) => s !== "feed" || counts?.some((c) => c.status === "feed")).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
                {optionCount({ status: s })}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs">
          Released
          <Select
            value={filters.era ?? ""}
            onChange={(e) => updateFilters({ era: (e.target.value || null) as SealedMsrpEraFilter | null })}
          >
            <option value="">All{optionCount({ era: null })}</option>
            <option value={SWSH_ON}>
              {SWSH_ON_LABEL}
              {optionCount({ era: SWSH_ON })}
            </option>
            {ERAS.map((era) => (
              <option key={era} value={era}>
                {ERA_LABEL[era]}
                {optionCount({ era })}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs">
          Category
          <Select value={filters.category ?? ""} onChange={(e) => updateFilters({ category: e.target.value || null })}>
            <option value="">All{optionCount({ category: null })}</option>
            {categories.map((c) => (
              <option key={c ?? NO_CATEGORY} value={c ?? NO_CATEGORY}>
                {categoryLabel(c)}
                {optionCount({ category: c ?? NO_CATEGORY })}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs">
          Sort
          <Select
            value={filters.sort}
            onChange={(e) => updateFilters({ sort: e.target.value as SealedMsrpFilters["sort"] })}
          >
            <option value="price">TCGplayer price, high to low</option>
            <option value="release">Release date, newest first</option>
          </Select>
        </label>
        <label className="text-xs" title="Put a minus before a word to leave those products out">
          Name contains
          <input
            type="search"
            placeholder="elite trainer -center"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </label>
        {filtersDirty && (
          <button
            type="button"
            className="secondary"
            style={{ marginBottom: "0.75rem" }}
            onClick={() => {
              setSearchText("");
              updateFilters(DEFAULT_SEALED_MSRP_FILTERS);
            }}
          >
            Reset filters
          </button>
        )}
      </div>

      <form onSubmit={openPreview} aria-label="Set one price for the selection" style={{ ...rowStyle, marginBottom: "0.5rem" }}>
        <button
          type="button"
          className="secondary"
          disabled={!rows?.length || rowsQuery.isPlaceholderData || busy}
          onClick={() => updateSelection(new Set((rows ?? []).map((r) => r.id)))}
        >
          Select all shown{rows ? ` (${rows.length})` : ""}
        </button>
        {selected.size > 0 && (
          <button type="button" className="secondary" onClick={() => updateSelection(new Set())}>
            Clear selection
          </button>
        )}
        <span className="text-xs" data-testid="msrp-selected-count">
          {selectedRows.length} selected
        </span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="$49.99"
          aria-label="Price for the selection, in dollars"
          aria-invalid={bulkError != null}
          aria-describedby={bulkError ? bulkErrorId : undefined}
          style={inputStyle}
          value={bulkPrice}
          onChange={(e) => {
            setBulkPrice(e.target.value);
            setBulkError(null);
            closePreview();
          }}
        />
        <button type="submit" disabled={selectedRows.length === 0 || busy}>
          Preview
        </button>
        {bulkError && (
          <span id={bulkErrorId} role="alert" className="admin-error-text">
            {bulkError}
          </span>
        )}
      </form>

      {preview && (
        <div
          ref={confirmRef}
          tabIndex={-1}
          role="alertdialog"
          aria-label="Confirm MSRP change"
          aria-describedby="sealed-msrp-preview"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !busy) closePreview();
          }}
          style={{ border: "1px solid currentColor", borderRadius: 6, padding: "0.6rem", marginBottom: "0.6rem" }}
        >
          <div id="sealed-msrp-preview" data-testid="msrp-preview">
            <p className="text-sm" style={{ margin: 0 }}>
              {preview.headline}
            </p>
            {preview.notes.map((n) => (
              <p key={n} className="text-xs text-muted" style={{ margin: "0.3rem 0 0" }}>
                {n}
              </p>
            ))}
          </div>
          {preview.handEntered > 0 && (
            <label className="text-xs" style={{ margin: "0.5rem 0 0" }}>
              <input
                type="checkbox"
                style={{ width: "auto", margin: 0 }}
                checked={overwrite}
                disabled={busy}
                onChange={(e) => setOverwrite(e.target.checked)}
              />{" "}
              Overwrite hand-entered prices too
            </label>
          )}
          <div style={{ ...rowStyle, marginTop: "0.5rem" }}>
            <button type="button" disabled={busy || preview.change === 0} onClick={confirmBulk}>
              {busy ? "Saving…" : `Set price on ${preview.change}`}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={closePreview}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {message && (
        <p
          role={message.isError ? "alert" : "status"}
          className={message.isError ? "error text-sm" : "text-sm"}
          style={{ margin: "0 0 0.5rem" }}
        >
          {message.text}
        </p>
      )}

      {rowsQuery.isError ? (
        <p className="error text-sm">Couldn't load sealed products: {errorText(rowsQuery.error)}</p>
      ) : !rows ? (
        <p className="text-muted text-sm">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted text-sm">No sealed products match these filters.</p>
      ) : (
        <>
          <p className="text-xs text-muted" style={{ margin: "0 0 0.4rem" }} data-testid="msrp-showing">
            Showing {rows.length.toLocaleString("en-US")}
            {total != null ? ` of ${total.toLocaleString("en-US")}` : ""}
            {total != null && total > rows.length ? ". Narrow the filters to reach the rest." : "."}
          </p>
          <div className="admin-table-wrap">
            <table className="sealed-msrp-table" aria-label="Sealed products">
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">Select</span>
                  </th>
                  <th>Product</th>
                  <th>TCGplayer</th>
                  <th>MSRP</th>
                  <th>New MSRP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <SealedMsrpTableRow
                    key={row.id}
                    row={row}
                    busy={busy}
                    selected={selected.has(row.id)}
                    onToggle={() => {
                      const next = new Set(selected);
                      if (!next.delete(row.id)) next.add(row.id);
                      updateSelection(next);
                    }}
                    onChange={(change) => mutation.mutateAsync(change)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function SealedMsrpTableRow({
  row,
  busy,
  selected,
  onToggle,
  onChange,
}: {
  row: SealedMsrpRow;
  busy: boolean;
  selected: boolean;
  onToggle: () => void;
  onChange: (change: Change) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rowRef = useRef<HTMLTableRowElement>(null);
  const noteId = useId();

  const parsed = parseDollars(draft);
  const warning =
    parsed.cents != null && isFarFromMarket(parsed.cents, row.tcgplayer_price_cents)
      ? `Far from the ${fmtCents(row.tcgplayer_price_cents)} TCGplayer price. Check before saving.`
      : null;

  // The price being replaced goes in the result line, so it can be re-entered.
  const context =
    row.retail_price_cents != null ? `${row.name} (was ${fmtCents(row.retail_price_cents)})` : row.name;

  const submit = async (change: Pick<Change, "action" | "cents" | "overwrite">) => {
    // A saved row usually leaves the filtered list; move on to the next one so
    // keyboard entry down the list keeps its place.
    const next = rowRef.current?.nextElementSibling?.querySelector<HTMLInputElement>('input[type="text"]');
    try {
      await onChange({ ...change, ids: [row.id], context });
      setDraft("");
      const active = document.activeElement;
      if (active === document.body || rowRef.current?.contains(active)) next?.focus();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    setError(parsed.error);
    // Editing this one row is an explicit choice to replace the value shown.
    if (parsed.cents != null) void submit({ action: "set", cents: parsed.cents, overwrite: isHandEntered(row) });
  };

  const note = error ?? warning;
  return (
    <tr ref={rowRef}>
      <td>
        <input
          type="checkbox"
          style={{ width: "auto", margin: 0 }}
          aria-label={`Select ${row.name}`}
          checked={selected}
          onChange={onToggle}
        />
      </td>
      <td className="text-xs">
        <Link to={`/card/${row.id}`}>{row.name}</Link>
        <div className="text-muted">{[row.card_set, row.set_release_date ?? "no release date"].filter(Boolean).join(" · ")}</div>
      </td>
      <td>{fmtCents(row.tcgplayer_price_cents)}</td>
      <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
        {row.retail_price_cents != null && <div>{fmtCents(row.retail_price_cents)}</div>}
        <span className="text-muted">{STATUS_LABEL[row.status]}</span>
      </td>
      <td>
        <form onSubmit={save} className="sealed-msrp-edit">
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={`New MSRP for ${row.name}, in dollars`}
            aria-invalid={error != null}
            aria-describedby={note ? noteId : undefined}
            style={inputStyle}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
          />
          <button type="submit" disabled={busy} aria-label={`Save the MSRP for ${row.name}`}>
            Save
          </button>
          {(row.status === "manual" || row.status === "blanked") && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              title="Go back to the automatic MSRP for this type of product, if there is one"
              aria-label={`Clear the MSRP setting for ${row.name}`}
              onClick={() => void submit({ action: "clear" })}
            >
              Clear
            </button>
          )}
          {row.status !== "blanked" && (
            <button
              type="button"
              className="secondary"
              style={{ whiteSpace: "nowrap" }}
              disabled={busy}
              title="This product was never sold at a suggested retail price"
              aria-label={`Mark ${row.name} as having no MSRP`}
              onClick={() => void submit({ action: "blank" })}
            >
              No MSRP
            </button>
          )}
        </form>
        {note && (
          <p id={noteId} role={error ? "alert" : "status"} className={error ? "admin-error-text" : "text-xs"} style={{ margin: "0.25rem 0 0" }}>
            {note}
          </p>
        )}
      </td>
    </tr>
  );
}
