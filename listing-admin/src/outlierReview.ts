/**
 * Pure model for the bulk sold-comp outlier review panel (data-audit PR 9,
 * migration 20261080000000). Everything the panel decides — which filters are
 * active, what "select all matching" selects, which bulk actions are enabled
 * and what the confirm-step preview says — lives here so it is unit-testable
 * without a database.
 *
 * Counts that describe the WHOLE outlier set (the total matching a filter, the
 * filter-option counts) always come from the server (`count: "exact"` and the
 * `admin_sold_comp_outlier_facets` view): PostgREST caps a response at 1000
 * rows, so a count derived from fetched rows silently truncates. Counts here
 * describe only the operator's SELECTION, which is capped at
 * BULK_OUTLIER_REVIEW_CAP and therefore always fully in hand.
 */

import type { SoldCompCorroboration } from "./soldCompSource";

/** Mirrors public.bulk_outlier_review_cap() — keep the two in sync. */
export const BULK_OUTLIER_REVIEW_CAP = 200;

export type OutlierSide = "low" | "high";
export type OutlierReviewState = "all" | "unreviewed" | "reviewed";
export type PcFlag = "card_number_mismatch" | "console_name_mismatch" | "low_confidence";

export const PC_FLAGS: ReadonlyArray<{ key: PcFlag; column: string; label: string }> = [
  { key: "card_number_mismatch", column: "pc_card_number_mismatch", label: "Card # mismatch" },
  { key: "console_name_mismatch", column: "pc_console_name_mismatch", label: "Set mismatch" },
  { key: "low_confidence", column: "pc_low_confidence", label: "Low confidence" },
];

/** Short labels for the panel's "TCG check" column (admin_sold_comp_outliers.corroboration). */
export const CORROBORATION_LABEL: Record<SoldCompCorroboration, string> = {
  corroborated: "agrees",
  near: "near",
  uncorroborated: "disagrees",
  cant_tell: "can't tell",
};

export type OutlierFilters = {
  source: string | null;
  side: OutlierSide | null;
  /** ANDed: a row must carry every selected flag. */
  pcFlags: PcFlag[];
  cardSet: string | null;
  review: OutlierReviewState;
};

export const EMPTY_OUTLIER_FILTERS: OutlierFilters = {
  source: null,
  side: null,
  pcFlags: [],
  cardSet: null,
  review: "all",
};

export type OutlierRow = {
  pokemon_card_image_id: string;
  card_name: string;
  card_type: string;
  source: string;
  sample_size: number | null;
  average_price_cents: number;
  tcgplayer_price_cents: number;
  price_ratio: number;
  updated_at: string;
  baseline_finish: string | null;
  /** 'confirmed_correct' | 'bad_data' while the reviewed value still matches; null = needs review. */
  review_verdict: string | null;
  card_set: string | null;
  side: OutlierSide;
  pc_card_number_mismatch: boolean | null;
  pc_console_name_mismatch: boolean | null;
  pc_low_confidence: boolean | null;
  pc_mapping_live: boolean | null;
  /**
   * TCG corroboration of the comp against its OWN finish's TCGplayer market
   * (appended by 20261086000000; `sold_comp_corroboration()`, mirrored by
   * `soldCompCorroboration()` in soldCompSource.ts). Independent of this
   * view's closest-finish baseline, so a listed row can read `cant_tell`.
   */
  corroboration: SoldCompCorroboration;
};

export const OUTLIER_ROW_SELECT =
  "pokemon_card_image_id, card_name, card_type, source, sample_size, average_price_cents, tcgplayer_price_cents, price_ratio, updated_at, baseline_finish, review_verdict, card_set, side, pc_card_number_mismatch, pc_console_name_mismatch, pc_low_confidence, pc_mapping_live, corroboration";

export const outlierKey = (r: Pick<OutlierRow, "pokemon_card_image_id" | "card_type">): string =>
  `${r.pokemon_card_image_id}::${r.card_type}`;

/**
 * True when the filter NARROWS the set by data quality: source, side, a
 * PriceCharting flag or a card set. The review-state toggle does not count —
 * "unreviewed" alone is the whole queue, and bulk "Looks right" must never be
 * offered over an unfiltered queue (operator decision 2026-10-11).
 */
export function outlierFiltersNarrow(f: OutlierFilters): boolean {
  return f.source != null || f.side != null || f.pcFlags.length > 0 || f.cardSet != null;
}

/** Minimal PostgREST builder surface the filters need (structurally typed for tests). */
export interface FilterableQuery<Q> {
  eq(column: string, value: unknown): Q;
  is(column: string, value: null | boolean): Q;
  not(column: string, operator: string, value: unknown): Q;
}

/** Applies the filters server-side so `count: "exact"` describes the whole match. */
export function applyOutlierFilters<Q extends FilterableQuery<Q>>(q: Q, f: OutlierFilters): Q {
  let out = q;
  if (f.source) out = out.eq("source", f.source);
  if (f.side) out = out.eq("side", f.side);
  for (const flag of f.pcFlags) {
    const col = PC_FLAGS.find((p) => p.key === flag)!.column;
    out = out.is(col, true);
  }
  if (f.cardSet != null) out = out.eq("card_set", f.cardSet);
  if (f.review === "unreviewed") out = out.is("review_verdict", null);
  if (f.review === "reviewed") out = out.not("review_verdict", "is", null);
  return out;
}

/**
 * "Select all matching the filter". The panel fetches at most the cap, so the
 * selection is every fetched row; `truncated` says the server matched more
 * than the RPC will take in one call, so the UI can say so instead of
 * implying the whole match was selected.
 */
export function selectAllMatching(
  rows: ReadonlyArray<OutlierRow>,
  totalMatching: number | null,
  cap: number = BULK_OUTLIER_REVIEW_CAP,
): { keys: Set<string>; truncated: boolean } {
  const keys = new Set(rows.slice(0, cap).map(outlierKey));
  const total = totalMatching ?? rows.length;
  return { keys, truncated: total > keys.size };
}

/** Selection counts by source, sorted largest first. */
export function countBySource(rows: ReadonlyArray<OutlierRow>): Array<{ source: string; n: number }> {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.source, (m.get(r.source) ?? 0) + 1);
  return [...m.entries()]
    .map(([source, n]) => ({ source, n }))
    .sort((a, b) => b.n - a.n || a.source.localeCompare(b.source));
}

export type BulkAction = "wrong_match" | "confirmed_correct" | "bad_data";

export type ActionState = { enabled: boolean; reason: string | null };

export function bulkActionStates(
  selected: ReadonlyArray<OutlierRow>,
  filters: OutlierFilters,
  cap: number = BULK_OUTLIER_REVIEW_CAP,
): Record<BulkAction, ActionState> {
  const none = selected.length === 0;
  const over = selected.length > cap;
  const base: ActionState = none
    ? { enabled: false, reason: "Select rows first" }
    : over
      ? { enabled: false, reason: `At most ${cap} rows per action` }
      : { enabled: true, reason: null };

  const allPc = selected.every((r) => r.source === "pricecharting");
  const wrongMatch: ActionState = !base.enabled
    ? base
    : allPc
      ? base
      : { enabled: false, reason: "Wrong match applies only when every selected row is PriceCharting" };

  const confirm: ActionState = !base.enabled
    ? base
    : outlierFiltersNarrow(filters)
      ? base
      : { enabled: false, reason: "Set a source, side, flag or set filter before bulk \"Looks right\"" };

  return { wrong_match: wrongMatch, confirmed_correct: confirm, bad_data: base };
}

export function sourceShortLabel(source: string): string {
  const MAP: Record<string, string> = {
    pricecharting: "PriceCharting",
    pokemonpricetracker: "PPT",
    pokemonpricetracker_history: "PPT history",
    browse_estimate: "Browse estimate",
    observed: "Observed",
    legacy: "Legacy",
  };
  return MAP[source] ?? source;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The confirm-step copy: what will happen, with counts by source, before
 * anything is sent. Returns a headline + optional caveat lines.
 */
export function bulkPreview(action: BulkAction, selected: ReadonlyArray<OutlierRow>): { headline: string; notes: string[] } {
  const n = selected.length;
  const bySource = countBySource(selected)
    .map((s) => `${sourceShortLabel(s.source)} ${s.n}`)
    .join(", ");
  const notes: string[] = [];
  if (action === "wrong_match") {
    return {
      headline: `Mark ${n} as wrong match (PriceCharting): negative-cache ${plural(n, "mapping", "mappings")}, delete ${plural(n, "comp", "comps")} and their PriceCharting snapshots.`,
      notes: ["The mappings are never searched again; delete a mapping row by hand to force a re-search."],
    };
  }
  if (action === "confirmed_correct") {
    notes.push("Each verdict is pinned to the current value and expires if the comp changes. Comps are kept.");
    return { headline: `Mark ${n} as looks right (${bySource}).`, notes };
  }
  const pc = selected.filter((r) => r.source === "pricecharting").length;
  if (pc > 0) {
    notes.push(
      `${plural(pc, "PriceCharting row", "PriceCharting rows")}: bad data alone does not stick — the next refresh re-writes the comp from the same mapping. Use Wrong match for those.`,
    );
  }
  return {
    headline: `Mark ${n} as bad data (${bySource}): delete ${plural(n, "comp", "comps")} and their same-source snapshots.`,
    notes,
  };
}

export type BulkResult = {
  requested?: number;
  processed?: number;
  mappings_negative_cached?: number;
  snapshots_deleted?: number;
  comps_deleted?: number;
  skipped?: Record<string, number>;
};

/** One-line outcome after the RPC returns. */
export function bulkResultSummary(action: BulkAction, r: BulkResult): string {
  const skipped = Object.entries(r.skipped ?? {})
    .filter(([, n]) => n > 0)
    .map(([why, n]) => `${n} ${why.replace(/_/g, " ")}`);
  const skippedText = skipped.length > 0 ? `; skipped ${skipped.join(", ")}` : "";
  if (action === "wrong_match") {
    return `Wrong match: ${r.processed ?? 0} processed — ${r.mappings_negative_cached ?? 0} mappings negative-cached, ${r.comps_deleted ?? 0} comps and ${r.snapshots_deleted ?? 0} snapshots deleted${skippedText}.`;
  }
  const label = action === "confirmed_correct" ? "Looks right" : "Bad data";
  return `${label}: ${r.processed ?? 0} of ${r.requested ?? 0} processed${skippedText}.`;
}
