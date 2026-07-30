/**
 * Zero-result search logging.
 *
 * The omnibox rewrites what the user typed (cardSearchQuery.ts). When that
 * guess is wrong the grid shows nothing and the user has no way to say so, so
 * a failing query has to report itself — otherwise the only signal that search
 * is broken for someone is that they stop using it.
 *
 * Writes go to log_zero_result_search() (migration 20261002000000), which
 * aggregates by normalized query with a hit counter. Fire-and-forget: this is
 * telemetry, and it must never affect what the user sees or block a render.
 */

import { supabase } from "./supabaseClient";
import { parseCardSearchQuery, type ParsedCardSearch } from "./cardSearchQuery";

/** Mirrors the SQL cap so an over-long query is not sent just to be truncated. */
export const MAX_LOGGED_QUERY_LENGTH = 80;

/**
 * Normalizer mirroring the SQL one (lower + collapse whitespace + truncate).
 * Used client-side only to decide whether this query was ALREADY reported this
 * session — the row's identity is still whatever Postgres computes.
 */
export function normalizeSearchQuery(raw: string): string {
  return raw.trim().slice(0, MAX_LOGGED_QUERY_LENGTH).replace(/\s+/g, " ").toLowerCase();
}

export type ZeroResultContext = {
  query: string;
  parsed?: ParsedCardSearch;
  hadSeriesFilter?: boolean;
  hadSetFilter?: boolean;
  catalogMode?: "singles" | "sealed";
};

/**
 * Session-scoped memory of what has already been reported.
 *
 * Without it a single failing search logs on every settled render — remount,
 * refocus, page change, cache rehydration — and the hit counter would measure
 * re-renders instead of people. Deliberately per-session and in-memory: the
 * counter SHOULD go up when the same user fails the same search on another
 * day, because that is a repeat failure, not a duplicate.
 */
const reportedThisSession = new Set<string>();

/** Test seam — resets the session memory. */
export function resetZeroResultSessionMemory(): void {
  reportedThisSession.clear();
}

/**
 * True when this query is worth reporting: non-empty, not already reported,
 * and long enough to be a real attempt. One or two characters is someone
 * mid-typing, not a failed lookup — logging those would bury the real signal
 * under prefixes of it.
 */
export function shouldLogZeroResult(query: string): boolean {
  const normalized = normalizeSearchQuery(query);
  if (normalized.length < 3) return false;
  return !reportedThisSession.has(normalized);
}

/**
 * Records a search that returned nothing. Never throws and never rejects — a
 * telemetry failure must not surface as a broken grid, and the caller has no
 * useful response to a failure anyway.
 */
export async function logZeroResultSearch(ctx: ZeroResultContext): Promise<void> {
  const { query } = ctx;
  if (!shouldLogZeroResult(query)) return;
  const normalized = normalizeSearchQuery(query);
  // Claim it BEFORE awaiting: two settled renders in the same tick would
  // otherwise both pass the check and double-count.
  reportedThisSession.add(normalized);

  const parsed = ctx.parsed ?? parseCardSearchQuery(query);
  try {
    await supabase.rpc("log_zero_result_search", {
      p_query: query.trim().slice(0, MAX_LOGGED_QUERY_LENGTH),
      p_parsed_name: parsed.name || null,
      p_parsed_number: parsed.number,
      p_parsed_set_total: parsed.setTotal,
      p_parsed_number_text: parsed.numberText,
      p_had_series_filter: ctx.hadSeriesFilter ?? false,
      p_had_set_filter: ctx.hadSetFilter ?? false,
      p_catalog_mode: ctx.catalogMode ?? "singles",
    });
  } catch {
    // Swallowed on purpose. If the write fails the observation is simply lost;
    // there is nothing to retry toward and nothing to tell the user.
  }
}
