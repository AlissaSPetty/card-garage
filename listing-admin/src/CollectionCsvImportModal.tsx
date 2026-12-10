/**
 * Bulk "add to collection" from a CSV file — singles or sealed products.
 * Flow: pick a file → parse client-side (parseCollectionCsv.ts) → best-effort
 * match every row to a catalog card (matchCsvRowToCard.ts) → preview
 * (matched / ambiguous / not found / invalid, ambiguous rows get a manual
 * picker) → user confirms → commit (importCollectionRows.ts, same
 * collection_adjust_quantity / user_collection_card_lots writes as the
 * dashboard's price-paid popover).
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TcgFinish } from "./tcgFinishScope";
import { userCollectionQueryKey } from "./useCollection";
import { PERSONAL_COLLECTION_TARGET, type CollectionTarget } from "./activeCollection";
import {
  parseSealedCsvRows,
  parseSinglesCsvRows,
  sealedCsvTemplate,
  singlesCsvTemplate,
  type ParsedSealedCsvRow,
  type ParsedSinglesCsvRow,
} from "./csvImport/parseCollectionCsv";
import {
  matchSealedCsvRow,
  matchSinglesCsvRow,
  type CardMatchCandidate,
  type CsvRowMatch,
} from "./csvImport/matchCsvRowToCard";
import { importCollectionRows, type ResolvedImportRow } from "./csvImport/importCollectionRows";
import { IconClose } from "./ui/icons";
import { Select } from "./ui";

const SEALED_CARD_TYPE = "Normal";

function downloadCsvTemplate(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

type PreviewRow = {
  rowIndex: number;
  name: string;
  set: string | null;
  cardNumber: string | null;
  finish: TcgFinish | null;
  quantity: number | null;
  priceCents: number | null | "invalid";
  acquiredAt: string;
  parseError: string | null;
  match: CsvRowMatch | null;
  manualCardId: string | null;
  included: boolean;
  imported: boolean;
  importError: string | null;
};

function toPreviewRow(r: ParsedSinglesCsvRow | ParsedSealedCsvRow, isSingles: boolean): PreviewRow {
  const singles = isSingles ? (r as ParsedSinglesCsvRow) : null;
  return {
    rowIndex: r.rowIndex,
    name: r.name,
    set: singles?.set ?? null,
    cardNumber: singles?.cardNumber ?? null,
    finish: singles?.finish ?? null,
    quantity: r.quantity,
    priceCents: r.priceCents,
    acquiredAt: r.acquiredAt,
    parseError: r.error,
    match: null,
    manualCardId: null,
    included: r.error == null,
    imported: false,
    importError: null,
  };
}

function resolvedCardId(row: PreviewRow): string | null {
  if (row.match?.status === "matched") return row.match.card.id;
  if (row.match?.status === "ambiguous") return row.manualCardId;
  return null;
}

function candidateLabel(c: CardMatchCandidate): string {
  const set = c.card_set ?? "Sealed";
  const num = c.card_number?.trim() ? ` #${c.card_number}` : "";
  return `${c.name} — ${set}${num}`;
}

export default function CollectionCsvImportModal({
  userId,
  defaultMode,
  onClose,
  /**
   * Active collection the import writes into (collaborative binders). Defaults
   * to the personal collection — the pre-binder behaviour — so a caller that
   * has not been wired up yet still imports somewhere real rather than nowhere.
   */
  target = PERSONAL_COLLECTION_TARGET,
  /**
   * `caps.canImport` for the ACTIVE collection (collaborative binders).
   * Defaults true — the pre-binder behaviour, and the behaviour whenever the
   * membership list hasn't resolved (see `collectionWriteGate.ts`). False
   * means an archived binder: the whole flow is refused up front rather than
   * letting someone parse and match a 500-row file that every write would then
   * bounce.
   */
  canImport = true,
  /** Sentence explaining the refusal, from `collectionWriteGate().note`. */
  blockedNote = null,
}: {
  userId: string;
  defaultMode: "singles" | "sealed";
  onClose: () => void;
  target?: CollectionTarget;
  canImport?: boolean;
  blockedNote?: string | null;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"singles" | "sealed">(defaultMode);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [matching, setMatching] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ added: number; errorCount: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const isSingles = mode === "singles";

  async function handleFile(file: File) {
    setFileError(null);
    setResult(null);
    setFileName(file.name);
    const text = await file.text();
    const parsed = isSingles ? parseSinglesCsvRows(text) : parseSealedCsvRows(text);
    if (parsed.length === 0) {
      setFileError("No rows found in this file.");
      setRows([]);
      return;
    }
    const initial = parsed.map((r) => toPreviewRow(r, isSingles));
    setRows(initial);
    setMatching(true);
    const resolved: PreviewRow[] = [];
    for (const row of initial) {
      if (row.parseError) {
        resolved.push(row);
        continue;
      }
      try {
        const match = isSingles
          ? await matchSinglesCsvRow({ name: row.name, set: row.set ?? "", cardNumber: row.cardNumber ?? "" })
          : await matchSealedCsvRow({ name: row.name });
        resolved.push({ ...row, match, included: match.status !== "not_found" });
      } catch (e) {
        resolved.push({
          ...row,
          parseError: e instanceof Error ? e.message : "Match lookup failed.",
          included: false,
        });
      }
    }
    setRows(resolved);
    setMatching(false);
  }

  const resolvableRows = rows.filter(
    (r) => r.included && !r.imported && !r.parseError && resolvedCardId(r) != null,
  );
  const matchedCount = rows.filter((r) => r.match?.status === "matched").length;
  const ambiguousCount = rows.filter((r) => r.match?.status === "ambiguous").length;
  const notFoundCount = rows.filter((r) => r.match?.status === "not_found").length;
  const invalidCount = rows.filter((r) => r.parseError).length;

  async function handleImport() {
    // Belt-and-braces: the button below is disabled in this state, but the
    // handler is the only thing that actually writes, so it refuses too.
    if (!canImport) return;
    // Capture the rows targeted by this import pass — resolvableRows is a live
    // derivation of `rows`, but toImport/outcome.errors index into this snapshot.
    const targets = resolvableRows;
    const toImport: ResolvedImportRow[] = targets.map((r) => ({
      cardId: resolvedCardId(r)!,
      cardType: isSingles ? (r.finish as string) : SEALED_CARD_TYPE,
      quantity: r.quantity!,
      priceCents: r.priceCents === "invalid" ? null : r.priceCents,
      acquiredAt: r.acquiredAt,
    }));
    setImporting(true);
    setImportProgress({ done: 0, total: toImport.length });
    const outcome = await importCollectionRows(userId, toImport, {
      onProgress: (done, total) => setImportProgress({ done, total }),
      target,
    });
    setImporting(false);
    const errorsByRowIndex = new Map(
      outcome.errors.map((e) => [targets[e.index].rowIndex, e.message]),
    );
    // Mark succeeded rows as imported (excluded from future resolvableRows/import
    // passes) so a second click on "Import" can never re-add the same quantity —
    // only rows that actually failed remain eligible for a retry.
    setRows((prev) =>
      prev.map((r) => {
        if (!targets.some((t) => t.rowIndex === r.rowIndex)) return r;
        const err = errorsByRowIndex.get(r.rowIndex);
        return err != null ? { ...r, importError: err } : { ...r, imported: true };
      }),
    );
    setResult({ added: outcome.added, errorCount: outcome.errors.length });
    void queryClient.invalidateQueries({
      queryKey: userCollectionQueryKey(userId, target.collectionId),
    });
  }

  return (
    <div className="db-csv-overlay" role="dialog" aria-modal="true" aria-label="Import collection from CSV" onClick={importing ? undefined : onClose}>
      <div className="db-csv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="db-csv-modal-head">
          <h3>Import from CSV</h3>
          <button type="button" className="secondary db-csv-close-btn" onClick={onClose} disabled={importing} aria-label="Close" title="Close">
            <IconClose size={16} aria-hidden />
          </button>
        </div>

        <div className="db-catalog-mode-toggle" role="tablist" aria-label="Import type">
          <button
            type="button"
            role="tab"
            aria-selected={isSingles}
            className={isSingles ? "active" : ""}
            onClick={() => { setMode("singles"); setRows([]); setFileName(null); setResult(null); }}
          >
            Singles
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isSingles}
            className={!isSingles ? "active" : ""}
            onClick={() => { setMode("sealed"); setRows([]); setFileName(null); setResult(null); }}
          >
            Sealed Products
          </button>
        </div>

        <p className="text-muted text-sm">
          {isSingles
            ? "Columns: name, set, card_number, finish, quantity, price_paid (optional), date_acquired (optional)."
            : "Columns: name, quantity, price_paid (optional), date_acquired (optional)."}
          {" "}
          <button
            type="button"
            className="db-csv-template-link"
            onClick={() =>
              isSingles
                ? downloadCsvTemplate(singlesCsvTemplate(), "singles-collection-template.csv")
                : downloadCsvTemplate(sealedCsvTemplate(), "sealed-collection-template.csv")
            }
          >
            Download empty template
          </button>
        </p>

        {/* Stated before the file picker, not after a parse: matching 500 rows
            and then refusing every write is the worse failure. */}
        {!canImport && (
          <p className="cd-lot-error" role="status">
            {blockedNote ??
              "This collection is read-only, so nothing can be imported into it."}
          </p>
        )}

        <input
          type="file"
          accept=".csv,text/csv"
          disabled={!canImport}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
          }}
        />
        {fileName && <p className="text-muted text-sm">{fileName}</p>}
        {fileError && <p className="cd-lot-error">{fileError}</p>}

        {matching && <p className="text-muted text-sm">Matching rows to the catalog…</p>}

        {!matching && rows.length > 0 && (
          <>
            <p className="text-muted text-sm">
              {matchedCount} matched · {ambiguousCount} ambiguous · {notFoundCount} not found
              {invalidCount > 0 ? ` · ${invalidCount} invalid` : ""}
            </p>
            <div className="db-csv-table-wrap">
              <table className="db-csv-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    {isSingles && <th>Set</th>}
                    {isSingles && <th>#</th>}
                    {isSingles && <th>Finish</th>}
                    <th>Qty</th>
                    <th>Price paid</th>
                    <th>Status</th>
                    <th>Include</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const canInclude = !row.parseError && !row.imported && resolvedCardId(row) != null;
                    return (
                      <tr key={row.rowIndex}>
                        <td>{row.rowIndex}</td>
                        <td>{row.name || "—"}</td>
                        {isSingles && <td>{row.set || "—"}</td>}
                        {isSingles && <td>{row.cardNumber || "—"}</td>}
                        {isSingles && <td>{row.finish ?? "—"}</td>}
                        <td>{row.quantity ?? "—"}</td>
                        <td>{row.priceCents === "invalid" ? "invalid" : row.priceCents != null ? `$${(row.priceCents / 100).toFixed(2)}` : "—"}</td>
                        <td>
                          {row.imported ? (
                            <span className="db-csv-status db-csv-status--ok">Imported</span>
                          ) : row.importError ? (
                            <span className="db-csv-status db-csv-status--error">{row.importError}</span>
                          ) : row.parseError ? (
                            <span className="db-csv-status db-csv-status--error">{row.parseError}</span>
                          ) : row.match?.status === "matched" ? (
                            <span className="db-csv-status db-csv-status--ok">Matched</span>
                          ) : row.match?.status === "not_found" ? (
                            <span className="db-csv-status db-csv-status--error">Not found</span>
                          ) : row.match?.status === "ambiguous" ? (
                            <Select
                              value={row.manualCardId ?? ""}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.rowIndex === row.rowIndex
                                      ? { ...r, manualCardId: e.target.value || null, included: e.target.value !== "" }
                                      : r,
                                  ),
                                )
                              }
                            >
                              <option value="">Pick a match…</option>
                              {row.match.candidates.map((c) => (
                                <option key={c.id} value={c.id}>{candidateLabel(c)}</option>
                              ))}
                            </Select>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            checked={row.included}
                            disabled={!canInclude}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) => (r.rowIndex === row.rowIndex ? { ...r, included: e.target.checked } : r)),
                              )
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="db-csv-actions">
              <button
                type="button"
                className="cd-lot-save"
                disabled={importing || resolvableRows.length === 0 || !canImport}
                title={!canImport ? (blockedNote ?? undefined) : undefined}
                onClick={() => void handleImport()}
              >
                {importing
                  ? `Importing… ${importProgress ? `${importProgress.done}/${importProgress.total}` : ""}`
                  : resolvableRows.length > 0
                    ? `Import ${resolvableRows.length} card${resolvableRows.length === 1 ? "" : "s"}`
                    : "Done"}
              </button>
            </div>
          </>
        )}

        {result && (
          <p className={result.errorCount > 0 ? "cd-lot-error" : "text-muted text-sm"}>
            Added {result.added} card{result.added === 1 ? "" : "s"} to your collection.
            {result.errorCount > 0
              ? ` ${result.errorCount} row(s) failed — click Import again to retry just those.`
              : ""}
          </p>
        )}
      </div>
    </div>
  );
}
