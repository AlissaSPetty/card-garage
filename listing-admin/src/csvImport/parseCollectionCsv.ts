import Papa from "papaparse";
import type { TcgFinish } from "../tcgFinishScope";

const FINISH_ALIASES: Record<string, TcgFinish> = {
  normal: "Normal",
  holo: "Holo",
  holofoil: "Holo",
  "reverse holo": "Reverse Holo",
  "reverse holofoil": "Reverse Holo",
  rh: "Reverse Holo",
};

function normalizeFinish(raw: string | undefined): TcgFinish | null {
  if (!raw) return null;
  return FINISH_ALIASES[raw.trim().toLowerCase()] ?? null;
}

function parseQuantity(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === "") return 1;
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Returns null (no price logged) for blank, a positive cents value, or "invalid". */
function parsePriceCents(raw: string | undefined): number | null | "invalid" {
  if (raw == null || raw.trim() === "") return null;
  const cleaned = raw.trim().replace(/^\$/, "");
  const n = parseFloat(cleaned);
  if (!Number.isFinite(n) || n < 0) return "invalid";
  return Math.round(n * 100);
}

function parseAcquiredAt(raw: string | undefined): string {
  const t = raw?.trim() ?? "";
  // Soft field — an unparsable date falls back to today rather than failing the row.
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : new Date().toISOString().slice(0, 10);
}

function parseCsvRows(text: string): Record<string, string>[] {
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_"),
  });
  return result.data;
}

export const SINGLES_CSV_HEADERS = [
  "name",
  "set",
  "card_number",
  "finish",
  "quantity",
  "price_paid",
  "date_acquired",
] as const;

export const SEALED_CSV_HEADERS = ["name", "quantity", "price_paid", "date_acquired"] as const;

/** Empty (header-only) CSV text for the "download a template" link. */
export function singlesCsvTemplate(): string {
  return Papa.unparse({ fields: [...SINGLES_CSV_HEADERS], data: [] });
}

export function sealedCsvTemplate(): string {
  return Papa.unparse({ fields: [...SEALED_CSV_HEADERS], data: [] });
}

export type ParsedSinglesCsvRow = {
  rowIndex: number;
  name: string;
  set: string;
  cardNumber: string;
  finish: TcgFinish | null;
  quantity: number | null;
  priceCents: number | null | "invalid";
  acquiredAt: string;
  error: string | null;
};

/** Columns: name, set, card_number, finish, quantity, price_paid, date_acquired */
export function parseSinglesCsvRows(text: string): ParsedSinglesCsvRow[] {
  return parseCsvRows(text).map((raw, i) => {
    const name = (raw.name ?? "").trim();
    const set = (raw.set ?? "").trim();
    const cardNumber = (raw.card_number ?? "").trim();
    const finish = normalizeFinish(raw.finish);
    const quantity = parseQuantity(raw.quantity);
    const priceCents = parsePriceCents(raw.price_paid);
    const acquiredAt = parseAcquiredAt(raw.date_acquired);

    let error: string | null = null;
    if (!name) error = "Missing name.";
    else if (!set) error = "Missing set.";
    else if (!cardNumber) error = "Missing card_number.";
    else if (!finish) error = `Unrecognized finish "${raw.finish ?? ""}".`;
    else if (!quantity) error = "Invalid quantity.";
    else if (priceCents === "invalid") error = "Invalid price_paid.";

    return { rowIndex: i + 1, name, set, cardNumber, finish, quantity, priceCents, acquiredAt, error };
  });
}

export type ParsedSealedCsvRow = {
  rowIndex: number;
  name: string;
  quantity: number | null;
  priceCents: number | null | "invalid";
  acquiredAt: string;
  error: string | null;
};

/** Columns: name, quantity, price_paid, date_acquired */
export function parseSealedCsvRows(text: string): ParsedSealedCsvRow[] {
  return parseCsvRows(text).map((raw, i) => {
    const name = (raw.name ?? "").trim();
    const quantity = parseQuantity(raw.quantity);
    const priceCents = parsePriceCents(raw.price_paid);
    const acquiredAt = parseAcquiredAt(raw.date_acquired);

    let error: string | null = null;
    if (!name) error = "Missing name.";
    else if (!quantity) error = "Invalid quantity.";
    else if (priceCents === "invalid") error = "Invalid price_paid.";

    return { rowIndex: i + 1, name, quantity, priceCents, acquiredAt, error };
  });
}
