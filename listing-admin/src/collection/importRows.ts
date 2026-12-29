import type { ParsedMixedCsvRow } from "../csvImport/parseCollectionCsv";
import type { CardMatchCandidate, CsvRowMatch } from "../csvImport/matchCsvRowToCard";
import type { TcgFinish } from "../tcgFinishScope";

/** One row of the file, from reading it to saving it. */
export type ImportRow = {
  index: number;
  /** The row number someone sees in their spreadsheet: the first row is the column names. */
  fileRow: number;
  kind: "card" | "box";
  name: string;
  set: string;
  cardNumber: string;
  finish: TcgFinish | null;
  quantity: number | null;
  priceCents: number | null | "invalid";
  acquiredAt: string;
  parseError: string | null;
  match: CsvRowMatch | null;
  manualCardId: string | null;
  included: boolean;
  skipped: boolean;
  imported: boolean;
  importError: string | null;
};

const LOOKUP_FAILED = "lookup-failed";

export function toImportRow({ kind, row }: ParsedMixedCsvRow): ImportRow {
  const card = kind === "card" ? row : null;
  return {
    index: row.rowIndex,
    fileRow: row.rowIndex + 1,
    kind,
    name: row.name,
    set: card?.set ?? "",
    cardNumber: card?.cardNumber ?? "",
    finish: card?.finish ?? null,
    quantity: row.quantity,
    priceCents: row.priceCents,
    acquiredAt: row.acquiredAt,
    parseError: row.error,
    match: null,
    manualCardId: null,
    included: row.error == null,
    skipped: false,
    imported: false,
    importError: null,
  };
}

export function matchFailed(row: ImportRow): ImportRow {
  return { ...row, parseError: LOOKUP_FAILED, included: false };
}

export function pickedCard(r: ImportRow): CardMatchCandidate | null {
  if (r.match?.status === "matched") return r.match.card;
  if (r.match?.status === "ambiguous") return r.match.candidates.find((c) => c.id === r.manualCardId) ?? null;
  return null;
}

/** Will be saved by the next tap on Add. A saved row never is again. */
export function ready(r: ImportRow): boolean {
  return r.included && !r.imported && !r.parseError && pickedCard(r) != null;
}

export function needsHelp(r: ImportRow): boolean {
  return !r.parseError && r.match?.status === "ambiguous";
}

/** "Row 12: Charizard, Reverse Holo, 1" */
export function rowSummary(r: ImportRow): string {
  return `Row ${r.fileRow}: ${[r.name, r.finish, r.quantity].filter(Boolean).join(", ")}`;
}

/** `errors` point into `batch`, the rows that were sent. */
export function applyImportErrors(
  rows: readonly ImportRow[],
  batch: readonly ImportRow[],
  errors: readonly { index: number; message: string }[],
): ImportRow[] {
  const sent = new Set(batch.map((r) => r.index));
  const failed = new Map(errors.map((e) => [batch[e.index]!.index, e.message]));
  return rows.map((r) => {
    if (!sent.has(r.index)) return r;
    const message = failed.get(r.index);
    return message == null ? { ...r, imported: true, importError: null } : { ...r, importError: message };
  });
}

/** Why a row wasn't added, and what to do about it. */
export function problemWords(r: ImportRow): string {
  if (r.importError) return "It didn’t save. Try again";
  const e = r.parseError;
  if (e === LOOKUP_FAILED) return "We couldn’t look this one up. Try the file again";
  if (e) {
    if (e.startsWith("Missing name")) return "The name is blank";
    if (e.startsWith("Missing set")) return "The set is blank";
    if (e.startsWith("Missing card_number")) return "The card number is blank";
    if (e.startsWith("Unrecognized finish")) return "Write Normal, Holo or Reverse Holo as the version";
    if (e.startsWith("Invalid quantity")) return "The quantity isn’t a whole number";
    if (e.startsWith("Invalid price")) return "We couldn’t read the price";
    return e;
  }
  if (r.match?.status === "not_found") {
    return r.kind === "card"
      ? "Check the name, set and card number in your file"
      : "We don’t have a box or pack with this name. If it’s a card, add its set, number and version";
  }
  if (r.skipped) return "You chose to skip it";
  if (r.match?.status === "ambiguous" && !r.manualCardId) return "We weren’t sure which one it is";
  return "You left it out";
}
