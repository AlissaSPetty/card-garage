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

import { inLaunchWeek, type PriceDiscoveryPhase } from "./priceDiscovery";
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
  /**
   * Hide rows whose card is in presale / launch week (release day 0-7) —
   * price-discovery PR 6. ON by default: a launch-week price disagreement is
   * most likely hype, not a wrong match, and the wrong-match RPC refuses those
   * pairs anyway. Not a "narrowing" filter (`outlierFiltersNarrow`).
   */
  hideLaunchWeek: boolean;
  /**
   * Hide rows whose likely_cause is `condition_gap` (20261109000000,
   * outlier-condition-gap): a vintage PriceCharting any-condition price under
   * TCGplayer's near-mint market on what looks like the same printing —
   * expected, not a data problem. ON by default (operator decision
   * 2026-12-05); the digest's outlier_count excludes them too. Not a
   * "narrowing" filter (`outlierFiltersNarrow`).
   */
  hideConditionGap: boolean;
};

/** The default (and "Reset filters") state: nothing narrowed, launch week and condition gaps hidden. */
export const EMPTY_OUTLIER_FILTERS: OutlierFilters = {
  source: null,
  side: null,
  pcFlags: [],
  cardSet: null,
  review: "all",
  hideLaunchWeek: true,
  hideConditionGap: true,
};

/** admin_sold_comp_outliers.likely_cause values (NULL = unknown). */
export type OutlierLikelyCause = "condition_gap";

/** Short label + explanation for the panel's "Likely cause" column. */
export const LIKELY_CAUSE_LABEL: Record<OutlierLikelyCause, { label: string; title: string }> = {
  condition_gap: {
    label: "condition gap",
    title:
      "Likely the condition gap: PriceCharting's ungraded price covers any raw condition, TCGplayer's market is near-mint, and most raw sales of a pre-2014 holo are played. The mapping looks like the same printing of the same card, and the TCG baseline is self-consistent. Still a human call — a few are genuine divergences.",
  },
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
  /**
   * Appended by 20261104000000 (price-discovery PR 6): the card's phase as of
   * the server's current_date — `price_discovery_phase()`; NULL without a
   * release date. `corroboration` is cant_tell in presale / launch week.
   */
  price_discovery_phase: Exclude<PriceDiscoveryPhase, "null"> | null;
  /** market_sold_comps.launch_week_included: the observed comp still holds launch-week sales (PR 5 fallback). */
  launch_week_included: boolean | null;
  /** Day N since release (`price_discovery_day()`); NULL without a release date. */
  price_discovery_day: number | null;
  /**
   * Appended by 20261109000000: 'condition_gap' when
   * sold_comp_likely_condition_gap() (rule F) holds; NULL = unknown.
   */
  likely_cause: OutlierLikelyCause | null;
};

export const OUTLIER_ROW_SELECT =
  "pokemon_card_image_id, card_name, card_type, source, sample_size, average_price_cents, tcgplayer_price_cents, price_ratio, updated_at, baseline_finish, review_verdict, card_set, side, pc_card_number_mismatch, pc_console_name_mismatch, pc_low_confidence, pc_mapping_live, corroboration, price_discovery_phase, launch_week_included, price_discovery_day, likely_cause";

/** True when the row's card is in presale or launch week (SQL NULL phase = no). */
export function outlierRowInLaunchWeek(r: Pick<OutlierRow, "price_discovery_phase">): boolean {
  return inLaunchWeek(r.price_discovery_phase ?? "null");
}

/**
 * The phase chip for a row: Presale / Launch week · day N / Discovery · day N.
 * Null for settled or undated rows (no chip, the standing silence convention).
 * Admin-specific wording — the public `priceDiscoveryBadge()` deliberately
 * says "Price discovery" for both launch week and discovery, but the operator
 * needs to see which side of the launch-week line a row is on.
 */
export function outlierPhaseChip(
  r: Pick<OutlierRow, "price_discovery_phase" | "price_discovery_day">,
): { label: string; title: string; launchWeek: boolean } | null {
  const day = r.price_discovery_day;
  const dayText = day != null ? ` · day ${day}` : "";
  switch (r.price_discovery_phase) {
    case "presale":
      return {
        label: "Presale",
        title: "Not released yet. TCG corroboration reads can't tell, and Wrong match is refused, until day 8.",
        launchWeek: true,
      };
    case "launch_week":
      return {
        label: `Launch week${dayText}`,
        title: "Release day 0-7. TCG corroboration reads can't tell, and Wrong match is refused, until day 8.",
        launchWeek: true,
      };
    case "discovery":
      return {
        label: `Discovery${dayText}`,
        title: "Price-discovery window (day 8+): prices still settling, but corroboration and Wrong match apply normally.",
        launchWeek: false,
      };
    default:
      return null;
  }
}

/** True when the view labels the row a likely condition gap. */
export function outlierRowIsConditionGap(r: Pick<OutlierRow, "likely_cause">): boolean {
  return r.likely_cause === "condition_gap";
}

/**
 * Client-side guard matching the server filters, so "select all matching" can
 * never pick up a launch-week or condition-gap row while its filter is on —
 * even from a stale placeholder page fetched before the toggle changed.
 */
export function visibleOutlierRows(rows: ReadonlyArray<OutlierRow>, f: OutlierFilters): OutlierRow[] {
  return rows.filter(
    (r) =>
      !(f.hideLaunchWeek && outlierRowInLaunchWeek(r)) &&
      !(f.hideConditionGap && outlierRowIsConditionGap(r)),
  );
}

/** PostgREST `or` filter for "Hide launch week": keeps undated (NULL-phase) rows. */
export const HIDE_LAUNCH_WEEK_OR =
  "price_discovery_phase.is.null,price_discovery_phase.not.in.(presale,launch_week)";

/**
 * PostgREST `or` filter for "Hide condition gaps": keeps NULL (unknown) rows,
 * which a bare `neq` would drop. A second `or` param is ANDed with the
 * launch-week one (supabase-js appends; PostgREST ANDs repeated logic params).
 */
export const HIDE_CONDITION_GAP_OR = "likely_cause.is.null,likely_cause.neq.condition_gap";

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
  or(filters: string): Q;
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
  // `not.in` alone would drop undated rows (NOT (NULL IN ...) is NULL).
  if (f.hideLaunchWeek) out = out.or(HIDE_LAUNCH_WEEK_OR);
  if (f.hideConditionGap) out = out.or(HIDE_CONDITION_GAP_OR);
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

/**
 * How to reject this row's price. "Bad data" leaves a PriceCharting mapping
 * live, so the same price comes back; "Wrong match" is what sticks, and it is
 * refused in presale / launch week.
 */
export function rowRejectAction(
  r: Pick<OutlierRow, "source" | "price_discovery_phase">,
): Extract<BulkAction, "wrong_match" | "bad_data"> {
  return r.source === "pricecharting" && !outlierRowInLaunchWeek(r) ? "wrong_match" : "bad_data";
}

export const BAD_DATA_PC_REASON =
  "Use Wrong match for PriceCharting rows. Bad data lets the same price come back.";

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
  // Price-discovery PR 6 (operator decision 6.2): the RPC skips launch-week
  // pairs (a wrong match negative-caches the mapping permanently), so the
  // button says so up front instead of returning a skip count.
  const wrongMatchFinal: ActionState =
    wrongMatch.enabled && selected.some(outlierRowInLaunchWeek)
      ? {
          enabled: false,
          reason: "Wrong match is refused for presale / launch-week cards (release day 0-7) — deselect them, or wait until day 8",
        }
      : wrongMatch;

  const confirm: ActionState = !base.enabled
    ? base
    : outlierFiltersNarrow(filters)
      ? base
      : { enabled: false, reason: "Set a source, side, flag or set filter before bulk \"Looks right\"" };

  const badData: ActionState =
    base.enabled && selected.some((r) => rowRejectAction(r) === "wrong_match")
      ? { enabled: false, reason: BAD_DATA_PC_REASON }
      : base;

  return { wrong_match: wrongMatchFinal, confirmed_correct: confirm, bad_data: badData };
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
  // Only launch-week rows get this far: bulkActionStates() refuses the others.
  if (pc > 0) {
    notes.push(
      `${plural(pc, "PriceCharting row", "PriceCharting rows")} in presale or launch week: the same price can come back. Wrong match works from day 8.`,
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

const SKIP_REASON: Record<string, string> = {
  launch_week: "the card is in presale or launch week",
  no_comp: "this price is already gone",
  not_pricecharting: "this price no longer comes from PriceCharting",
};

/** Outcome of "Wrong match" on one row. */
export function rowWrongMatchResult(cardName: string, r: BulkResult): { saved: boolean; text: string } {
  if ((r.processed ?? 0) > 0) return { saved: true, text: `Wrong match saved for ${cardName}.` };
  const skip = Object.entries(r.skipped ?? {}).find(([, n]) => n > 0)?.[0];
  const reason = skip ? (SKIP_REASON[skip] ?? skip.replace(/_/g, " ")) : "the server skipped it";
  return { saved: false, text: `Not changed: ${reason}.` };
}
