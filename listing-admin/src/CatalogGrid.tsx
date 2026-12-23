import { useEffect, useId, useMemo, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { useCardDetailPrefetch } from "./useCardDetailPrefetch";
import { collectionKey } from "./useCollection";
import { collectionStepperFinishes, primaryPriceCentsForFinish, type TcgFinish } from "./tcgFinishScope";
import { fetchSetValueRankIds, type PokemonCardImageRow } from "./pokemonDashboardGridFetch";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useSetImages } from "./useSetImages";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import CardImage from "./CardImage";
import { MSRP_CHANGE_TITLE, msrpComparison, msrpDisplay } from "./msrpComparison";
import { timeAgo } from "./timeAgo";
import {
  soldCompFlaggedForFinish,
  SOLD_COMP_FLAGGED_TITLE,
  soldSampleCountLabel,
  soldSourceMeta,
  soldSourceTooltip,
  soldStaleness,
  soldTrustFor,
} from "./soldCompSource";
import SoldTrustMeter from "./SoldTrustMeter";
import { tcgPrimaryBasis, tcgPriceBadges } from "./tcgPriceBasis";
import { formatRelativeAgo } from "./priceFormat";
import { ebaySoldSearchUrl } from "./ebaySoldSearchUrl";
import { GRADED_SUMMARY_SELECT, gradedDisplayPriceCents, type GradedSummaryRow } from "./gradedSummaries";
import { combineUnitValueCents } from "./usePortfolioValuation";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import {
  type MarketSoldCompRow,
  SOLD_COMP_SELECT,
  SET_VALUE_RANK_MIN_CENTS,
  compKey,
  fmtCents,
  fmtTcgplayerDelta,
  tcgplayerDeltaToneClass,
  stripSetCodePrefix,
  stripTrailingCardNumber,
  formatCardNumberDisplay,
  retailStoreLabel,
  ordinal,
  cardOwnedTotal,
  tcgcsvPricesForFinish,
  tcgPrimaryCents,
  tcgDeltaCentsForFinish,
  soldRangeLabel,
  isThinSoldSample,
} from "./catalogTile";
import { Select } from "./ui";

/** Outbound eBay sold-search control for grid tiles. A <button> (window.open),
 *  not an <a> — every call site sits inside the tile's <Link>, and a nested
 *  anchor is invalid HTML that React flags as a hydration hazard. */
function EbaySoldSearchButton({ card }: { card: PokemonCardImageRow }) {
  const url = ebaySoldSearchUrl(card);
  if (!url) return null;
  return (
    <button
      type="button"
      className="db-sold-ebay-link"
      title="Search sold listings on eBay"
      aria-label={`Search sold eBay listings for ${card.name}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(url, "_blank", "noopener,noreferrer");
      }}
    >
      ↗
    </button>
  );
}

export type CatalogGridProps = {
  /** Already client-filtered rows for the current page (trend/owned filters
   *  and any freeze snapshot are resolved by the caller — the grid is dumb). */
  rows: PokemonCardImageRow[];
  /** Sealed vs singles: drives finishes=['Normal'], the MSRP/retail badge,
   *  name stripping, and disables the singles-only companion queries. */
  isSealedMode: boolean;

  // loading / empty gates (caller maps its query flags to these)
  isLoading: boolean;
  isFetching: boolean;
  dataDefined: boolean;
  /** Optional chrome note shown above the spinner (dashboard filter options). */
  filterOptionsLoading?: boolean;
  /** Empty-state title + body, shown when dataDefined and rows is empty. */
  emptyTitle: string;
  emptyBody: ReactNode;

  // pagination (caller owns page state)
  page: number;
  totalPages: number;
  totalRaw: number;
  pageSize: number;
  onPageChange: (updater: number | ((p: number) => number)) => void;

  // view toggle (lifted so sibling grids on /search share one instance)
  view: "card" | "list";
  onViewChange: (v: "card" | "list") => void;

  // count-row caption
  sortLabel: string;
  showSortLabel: boolean;

  /** Selected set filter — "" disables the set-value-rank companion query. */
  cardSetFilter: string;
  /** Gate the PSA-10 hint companion query (paid/operator only). */
  gradedHintsAllowed: boolean;

  // collection integration (public-safe: may be undefined when logged out)
  collectionQuantities: Record<string, number> | undefined;
  quickAdjustLot: ReturnType<typeof useQuickAdjustLot>;
  stepperRequireAuth: ((e: ReactMouseEvent) => void) | undefined;
  /**
   * Collaborative binders: non-null when the ACTIVE collection refuses card
   * writes (an archived binder), carrying the one-phrase reason. The steppers
   * render disabled with it as their tooltip.
   *
   * Distinct from `stepperRequireAuth`, which is the LOGGED-OUT path: that one
   * keeps the buttons live and opens a sign-in popover. Here there IS a
   * session, the write is simply refused, and there is nothing to sign into —
   * so the honest affordance is a disabled button that says why. Undefined
   * (the default) keeps the pre-binder behaviour, including while the
   * membership list is unresolved — see `collectionWriteGate.ts`.
   */
  stepperBlockedReason?: string | null;

  onError: (msg: string) => void;
};

export default function CatalogGrid({
  rows,
  isSealedMode,
  isLoading,
  isFetching,
  dataDefined,
  filterOptionsLoading = false,
  emptyTitle,
  emptyBody,
  page,
  totalPages,
  totalRaw,
  pageSize,
  onPageChange,
  view,
  onViewChange,
  sortLabel,
  showSortLabel,
  cardSetFilter,
  gradedHintsAllowed,
  collectionQuantities,
  quickAdjustLot,
  stepperRequireAuth,
  stepperBlockedReason = null,
  onError,
}: CatalogGridProps) {
  const steppersBlocked = stepperBlockedReason != null;
  const instanceId = useId();
  const { prefetchCardDetail, cancelPrefetchCardDetail } = useCardDetailPrefetch();

  // A row-id set defines each companion fetch, so key on the sorted ids: the
  // dashboard page / /search singles section / /search sealed section get
  // distinct keys automatically, and identical id-sets share cache correctly.
  const rowIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const rowIdsKey = useMemo(() => [...rowIds].sort().join(","), [rowIds]);

  // Set-value rank badge: only meaningful when a single set is selected.
  const setValueRankQuery = useQuery({
    queryKey: ["catalog-grid-set-value-ranks", cardSetFilter.trim()],
    enabled: !isSealedMode && Boolean(cardSetFilter.trim()),
    staleTime: 1000 * 60 * 5,
    queryFn: () => fetchSetValueRankIds({ card_set: cardSetFilter.trim() }),
  });
  const setValueRankById = useMemo(() => {
    const ids = setValueRankQuery.data;
    if (!ids) return null;
    const m = new Map<string, number>();
    ids.forEach((id, i) => m.set(id, i + 1));
    return m;
  }, [setValueRankQuery.data]);
  const setValueRankTotal = setValueRankQuery.data?.length ?? 0;

  // Sold comps for whatever rows are on screen (per-finish, keyed compKey).
  const soldCompsQuery = useQuery({
    queryKey: ["catalog-grid-sold-comps", rowIdsKey],
    enabled: rowIds.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, MarketSoldCompRow>> => {
      if (rowIds.length === 0) return {};
      const { data, error } = await supabase
        .from("market_sold_comps")
        .select(SOLD_COMP_SELECT)
        .in("pokemon_card_image_id", rowIds);
      if (error) throw error;
      const next: Record<string, MarketSoldCompRow> = {};
      for (const row of (data ?? []) as MarketSoldCompRow[]) {
        const pid = row.pokemon_card_image_id;
        if (!pid) continue;
        next[compKey(pid, row.card_type)] = row;
      }
      return next;
    },
  });
  useEffect(() => {
    if (soldCompsQuery.error) onError((soldCompsQuery.error as Error).message);
  }, [soldCompsQuery.error, onError]);

  // Live sold-comp refresh: the worker writes market_sold_comps out of band,
  // so refetch the on-screen comps when a relevant row changes. Subscribed
  // once with an instance-unique channel name (two /search sections mount two
  // grids), reading the latest refetch fn through a ref so the channel isn't
  // torn down on every query-state change.
  const soldCompsRefetchRef = useRef(soldCompsQuery.refetch);
  soldCompsRefetchRef.current = soldCompsQuery.refetch;
  useEffect(() => {
    let rafId: number | undefined;
    const pending = new Map<string, MarketSoldCompRow>();
    const flush = () => {
      rafId = undefined;
      if (pending.size === 0) return;
      pending.clear();
      void soldCompsRefetchRef.current();
    };
    const ch = supabase
      .channel(`catalog-grid-sold-comps:${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = payload.new as MarketSoldCompRow | null | undefined;
          const pid = row?.pokemon_card_image_id;
          if (!pid || !row?.card_type) {
            void soldCompsRefetchRef.current();
            return;
          }
          pending.set(compKey(pid, row.card_type), row);
          if (rafId == null) rafId = requestAnimationFrame(flush);
        },
      )
      .subscribe();
    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      void supabase.removeChannel(ch);
    };
  }, [instanceId]);

  // PSA 10 price hint per on-screen singles row (grid tile "should I grade
  // this?" signal). Paid-or-operator only — graded_card_sold_summaries RLS
  // returns zero rows for free/anon, so don't even issue the query for them.
  const psa10HintsQuery = useQuery({
    queryKey: ["catalog-grid-psa10-hints", rowIdsKey],
    enabled: gradedHintsAllowed && !isSealedMode && rowIds.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, number>> => {
      const { data, error } = await supabase
        .from("graded_card_sold_summaries")
        .select(`pokemon_card_image_id, ${GRADED_SUMMARY_SELECT}`)
        .eq("grading_company", "PSA")
        .eq("grade", "10")
        .in("pokemon_card_image_id", rowIds);
      if (error) throw error;
      const map: Record<string, number> = {};
      for (const row of (data ?? []) as Array<GradedSummaryRow & { pokemon_card_image_id: string }>) {
        const cents = gradedDisplayPriceCents(row);
        if (cents != null) map[row.pokemon_card_image_id] = cents;
      }
      return map;
    },
  });

  // Set symbols for the on-screen rows (decorative — the set NAME stays the
  // accessible label). Missing sets simply have no Map entry: 68 of 217 sets
  // carry no TCGdex image, so absence is the normal case, not an error.
  const cardSets = useMemo(
    () => [...new Set(rows.map((r) => r.card_set).filter(Boolean))] as string[],
    [rows],
  );
  const setImages = useSetImages(cardSets);

  return (
    <>
      {/* ── Loading state ────────────────────────────────────────────────── */}
      {((!isSealedMode && filterOptionsLoading) || isLoading) && (
        <div className="catalog-loading-state">
          {!isSealedMode && filterOptionsLoading && !isLoading && (
            <p className="text-muted text-sm">Loading filter options…</p>
          )}
          {isLoading && (
            <>
              <div className="app-loading-spinner" aria-hidden />
              <p className="text-muted text-sm">{isSealedMode ? "Loading sealed products…" : "Loading cards…"}</p>
            </>
          )}
        </div>
      )}

      {/* ── Controls row: count + view toggle ────────────────────────────── */}
      {!isLoading && dataDefined && (
        <div className="db-controls-row">
          <span className="db-controls-count">
            <strong>{totalRaw}</strong> {isSealedMode ? "sealed products" : "cards"}
            {showSortLabel && (
              <> · <span className="db-controls-sort">{sortLabel}</span></>
            )}
          </span>
          <div className="db-view-toggle" title="Switch layout">
            <button
              type="button"
              className={view === "card" ? "active" : ""}
              onClick={() => onViewChange("card")}
              title="Card view"
              aria-pressed={view === "card"}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
              </svg>
            </button>
            <button
              type="button"
              className={view === "list" ? "active" : ""}
              onClick={() => onViewChange("list")}
              title="List view"
              aria-pressed={view === "list"}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* ── Card grid ────────────────────────────────────────────────────── */}
      {!isLoading && dataDefined && (
        <>
          {/* ── CARD VIEW ── */}
          {view === "card" && (
            <div className={`db-card-grid${isSealedMode ? "" : " db-card-grid--singles"}`}>
              {rows.map((c) => {
                const finishes: TcgFinish[] = isSealedMode
                  ? ["Normal"]
                  : collectionStepperFinishes({
                      tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                      tcgplayer_price_cents: c.tcgplayer_price_cents,
                    });
                const setValueRankRaw =
                  !isSealedMode && cardSetFilter.trim() && setValueRankById
                    ? (setValueRankById.get(c.id) ?? null)
                    : null;
                const setValueRank =
                  setValueRankRaw != null && (c.tcgplayer_price_cents ?? 0) >= SET_VALUE_RANK_MIN_CENTS
                    ? setValueRankRaw
                    : null;
                const primaryFinish = finishes[0] ?? null;
                const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                const tcgSummaryPrimary = isSealedMode
                  ? c.tcgplayer_price_cents
                  : tcgDetailPrimary
                    ? tcgPrimaryCents(tcgDetailPrimary)
                    : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                // TCG honesty badges (0–2: price-discovery/"Presale" and/or
                // "Asking"). The ASKING half only applies when the shown
                // number came from the per-finish detail (never sealed, never
                // the legacy card-level fallback, whose basis is unknown); the
                // PRICE-DISCOVERY half applies to any single OR sealed product
                // in its window, detail or not, because a presale row HAS a
                // market_cents and the asking badge structurally cannot see
                // it. Sealed is included (45-day window) as of the
                // price-discovery plan PR 1 — it is no longer suppressed here.
                // Gated on a price actually being shown: a badge beside an
                // em-dash describes nothing.
                const tcgBasisBadges = tcgSummaryPrimary != null
                  ? tcgPriceBadges(tcgDetailPrimary ? tcgPrimaryBasis(tcgDetailPrimary) : null, {
                      setReleaseDate: c.set_release_date,
                      isSealed: isSealedMode,
                    })
                  : [];
                const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                // MSRP is sealed-only: it is null for effectively every
                // single, and "vs MSRP" is not how singles are valued.
                const msrp = isSealedMode
                  ? msrpComparison(c.retail_price_cents, tcgSummaryPrimary)
                  : null;
                const msrpInfo = msrpDisplay(c.retail_price_source);
                const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c, soldComp ? { source: soldComp.source, sampleSize: soldComp.sample_size } : undefined);
                const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                // At-a-glance source badge (Asking / Sold / Est. / PriceCharting)
                // + sample/recency, matching CardPricingPanel — so an asking
                // estimate isn't mistaken for a sold price without opening the
                // trust receipt. Only when a real value backs it: sample_size 0
                // is a verified-empty placeholder, but NULL means the source
                // publishes no count (PriceCharting) and the price is real.
                const soldPriced = !!soldComp && soldComp.sample_size !== 0;
                const soldSourceBadge = soldPriced ? soldSourceMeta(soldComp!.source, soldComp!.source_confidence) : null;
                const ownedTotal = cardOwnedTotal(c.id, finishes, collectionQuantities);
                const psa10Cents = !isSealedMode ? (psa10HintsQuery.data?.[c.id] ?? null) : null;
                // Owned line value: per-finish qty × blended unit value (same
                // max(tcg, sold) blend as usePortfolioValuation; raw finishes
                // only — graded holdings are valued on /collection).
                const ownedValueCents = finishes.reduce((sum, finish) => {
                  const qty = collectionQuantities?.[collectionKey(c.id, finish)] ?? 0;
                  if (qty <= 0) return sum;
                  const unit = combineUnitValueCents(
                    primaryPriceCentsForFinish(c, finish),
                    soldCompsQuery.data?.[compKey(c.id, finish)]?.average_price_cents ?? null,
                  );
                  return unit != null ? sum + qty * unit : sum;
                }, 0);
                return (
                  <article
                    key={c.id}
                    className={`db-card-tile${deltaPrimary != null && deltaPrimary > 0 ? " db-card-tile--up" : deltaPrimary != null && deltaPrimary < 0 ? " db-card-tile--down" : ""}`}
                    onMouseEnter={() => prefetchCardDetail(c.id)}
                    onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                    onFocus={() => prefetchCardDetail(c.id)}
                  >
                    <Link to={`/card/${c.id}`} className="db-card-tile-link" aria-label={`Open details for ${c.name}`}>
                      {/* Art */}
                      <div className={`db-card-art${isSealedMode ? " db-card-art--sealed" : ""}`}>
                        {c.image_url && (
                          <div
                            className="db-card-art-backdrop"
                            style={{ backgroundImage: `url(${c.image_url})` }}
                            aria-hidden
                          />
                        )}
                        {ownedTotal > 0 && (
                          <div
                            className="db-owned-badge-art"
                            title="In your collection"
                            aria-label={`${ownedTotal} in your collection`}
                          >
                            <svg width="7" height="9" viewBox="0 0 7 9" fill="currentColor">
                              <path d="M0 0H7V9L3.5 7L0 9Z" />
                            </svg>
                            {ownedTotal}
                          </div>
                        )}
                        {isSealedMode && retailStoreLabel(c.name) && (
                          <span className="hot-mover-store-tag" title={`${retailStoreLabel(c.name)} exclusive`}>
                            {retailStoreLabel(c.name)}
                          </span>
                        )}
                        {setValueRank != null && (
                          <span
                            className="set-value-rank-badge"
                            aria-label={`By price: number ${setValueRank} of ${setValueRankTotal}`}
                            title={`${ordinal(setValueRank)}-highest TCGplayer price in this set`}
                          >
                            <span className="set-value-rank-label" aria-hidden>By price</span>
                            <span className="set-value-rank-line" aria-hidden>
                              #{setValueRank}<span className="set-value-rank-of"> of {setValueRankTotal}</span>
                            </span>
                          </span>
                        )}
                        <CardImage
                          imageUrl={c.image_url}
                          name={c.name}
                          seed={c.id}
                          imgClassName="db-card-art-img"
                        />
                      </div>

                      {/* Body */}
                      <div className="db-card-body">
                        <div className="db-card-name-row">
                          <span className="db-card-name">
                            {isSealedMode ? c.name : stripTrailingCardNumber(c.name, c.card_number)}
                          </span>
                          {!isSealedMode && c.card_number?.trim() && (
                            <span className="db-card-number">{formatCardNumberDisplay(c.card_number)}</span>
                          )}
                        </div>
                        <div className="db-card-sub">
                          {isSealedMode
                            ? c.card_set
                            : <span className="db-card-sub-set">
                                {c.card_set && setImages.get(c.card_set)?.symbolUrl && (
                                  <img
                                    src={setImages.get(c.card_set)!.symbolUrl}
                                    alt=""
                                    aria-hidden
                                    className="db-set-symbol"
                                  />
                                )}
                                {c.card_set ? stripSetCodePrefix(c.card_set) : "—"} · {c.rarity ?? "—"}
                              </span>}
                        </div>

                        {/* TCGplayer — primary/hero price */}
                        {finishes.length > 0 && (
                          <div className="db-card-prices">
                            <div className="db-card-prices-head">
                              <span className="db-card-prices-label">TCGplayer</span>
                              {tcgBasisBadges.map((b) => (
                                <span
                                  key={b.label}
                                  className={`tcg-basis-badge tcg-basis-badge--sm${b.variant ? ` tcg-basis-badge--${b.variant}` : ""}`}
                                  title={b.title}
                                  aria-label={b.label}
                                >
                                  {b.shortLabel ?? b.label}
                                </span>
                              ))}
                            </div>
                            <div className="db-card-price-main-row">
                              <span className="db-card-price">{fmtCents(tcgSummaryPrimary)}</span>
                              {deltaPrimary != null && (
                                <span className={`db-delta-chip ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                                  {fmtTcgplayerDelta(deltaPrimary)}
                                </span>
                              )}
                            </div>
                            {c.updated_at && (
                              <span className="tcg-last-synced">Synced {timeAgo(c.updated_at)}</span>
                            )}
                          </div>
                        )}

                        {/* MSRP (sealed, when recorded) — the reference point
                            sealed is actually judged against, so it sits
                            directly under the market price with the multiple
                            beside it rather than in the meta line. */}
                        {msrp && (
                          <div
                            className={`db-msrp-row db-msrp-row--${msrp.stance ?? "none"}`}
                            title={msrpInfo.title}
                          >
                            <span className="db-msrp-label">{msrpInfo.label}</span>
                            <span className="db-msrp-value">{msrpInfo.valuePrefix}{fmtCents(msrp.msrpCents)}</span>
                            {msrp.changeLabel && (
                              <span className="db-msrp-change" title={MSRP_CHANGE_TITLE}>{msrp.changeLabel}</span>
                            )}
                          </div>
                        )}

                        <div className="db-card-divider" />

                        {/* eBay sold — secondary price */}
                        <div className="db-card-prices">
                          <div className="db-card-prices-head">
                            <span className="db-card-prices-label">eBay Sold</span>
                            {soldSourceBadge && (
                              <span
                                className={`sold-source-badge sold-source-badge--sm sold-source-badge--${soldSourceBadge.variant}`}
                                title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : soldSourceTooltip(soldComp!.source, soldComp!.source_confidence, soldComp!.sample_size)}
                              >
                                {soldSourceBadge.label}
                              </span>
                            )}
                            <EbaySoldSearchButton card={c} />
                            {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                          </div>
                          <div className="db-card-price-main-row">
                            <span
                              className={`db-card-price db-card-price--sm sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                              title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                            >
                              {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                            </span>
                          </div>
                          {soldPriced && (() => {
                            const rangeLabel = soldRangeLabel(soldComp!.min_price_cents, soldComp!.max_price_cents, soldComp!.sample_size);
                            const sampleLabel = soldSampleCountLabel(soldComp!.source, soldComp!.sample_size);
                            const thin = isThinSoldSample(soldComp!.sample_size);
                            return (
                              <div className="db-sold-sub">
                                {rangeLabel ? (
                                  <>
                                    {`Sold ${rangeLabel} · `}{sampleLabel}
                                    {thin && <span className="sold-thin-note"> · thin</span>}
                                  </>
                                ) : (
                                  <>
                                    {sampleLabel}
                                    {thin && <span className="sold-thin-note"> · thin</span>}
                                    {sampleLabel && " · "}
                                    {formatRelativeAgo(soldComp!.updated_at)}
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* PSA 10 hint — paid/operator only (query skipped otherwise) */}
                        {psa10Cents != null && (
                          <div className="db-card-psa10-row">
                            <span className="db-card-psa10-label">PSA 10</span>
                            <span className="db-card-psa10-value">{fmtCents(psa10Cents)}</span>
                          </div>
                        )}

                        {/* Owned value — collector portfolio glance, owned tiles only */}
                        {ownedTotal > 0 && ownedValueCents > 0 && (
                          <div className="db-card-owned-value">
                            {ownedTotal} owned · ≈ {fmtCents(ownedValueCents)}
                          </div>
                        )}
                      </div>
                    </Link>

                    {/* Collection steppers outside the Link */}
                    {finishes.length > 0 && (
                      <div className="db-card-stepper-row" onClick={(e) => e.stopPropagation()}>
                        {finishes.map((finish) => (
                          <div key={finish} className="db-card-stepper-item">
                            <span className="db-card-stepper-lbl">
                              {isSealedMode ? "Qty" : finish}
                            </span>
                            <CollectionQuantityStepper
                              inlineButtons
                              quantity={collectionQuantities?.[collectionKey(c.id, finish)] ?? 0}
                              finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                              disabled={steppersBlocked}
                              disabledTitle={stepperBlockedReason ?? undefined}
                              onAdjust={(delta) =>
                                quickAdjustLot.mutate(
                                  { cardId: c.id, cardType: finish, delta },
                                  { onError: (e) => onError(e.message) },
                                )
                              }
                              onRequireAuth={stepperRequireAuth}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                  </article>
                );
              })}
            </div>
          )}

          {/* ── LIST VIEW ── */}
          {view === "list" && (
            <div className="db-list-view">
              {/* Mirrors a row's structure exactly: the scrolling columns
                  live in an inner element that carries the same padding and
                  gap as `.db-list-row`, with the actions column as its
                  sibling — because in a body row the stepper sits OUTSIDE
                  the <Link>. Laying the header out as one flat flex row
                  instead put every label at a different x than its column. */}
              <div className="db-list-header">
                <div className="db-list-header-main">
                  <div className="db-list-col--art" />
                  <div className="db-list-col--info">Card</div>
                  <div className="db-list-col--ebay">eBay Sold</div>
                  <div className="db-list-col--tcg">TCGplayer</div>
                  <div className="db-list-col--delta">Delta</div>
                </div>
                <div className="db-list-col--actions">Quick add/remove</div>
              </div>
              {rows.map((c) => {
                const finishes: TcgFinish[] = isSealedMode
                  ? ["Normal"]
                  : collectionStepperFinishes({
                      tcgplayer_prices_by_finish: c.tcgplayer_prices_by_finish,
                      tcgplayer_price_cents: c.tcgplayer_price_cents,
                    });
                const primaryFinish = finishes[0] ?? null;
                const tcgRaw = c.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                const tcgDetailPrimary = primaryFinish ? tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish) : null;
                const tcgSummaryPrimary = isSealedMode
                  ? c.tcgplayer_price_cents
                  : tcgDetailPrimary
                    ? tcgPrimaryCents(tcgDetailPrimary)
                    : (primaryFinish === "Normal" ? c.tcgplayer_price_cents : null);
                // TCG honesty badges (0–2: price-discovery/"Presale" and/or
                // "Asking"). The ASKING half only applies when the shown
                // number came from the per-finish detail (never sealed, never
                // the legacy card-level fallback, whose basis is unknown); the
                // PRICE-DISCOVERY half applies to any single OR sealed product
                // in its window, detail or not, because a presale row HAS a
                // market_cents and the asking badge structurally cannot see
                // it. Sealed is included (45-day window) as of the
                // price-discovery plan PR 1 — it is no longer suppressed here.
                // Gated on a price actually being shown: a badge beside an
                // em-dash describes nothing.
                const tcgBasisBadges = tcgSummaryPrimary != null
                  ? tcgPriceBadges(tcgDetailPrimary ? tcgPrimaryBasis(tcgDetailPrimary) : null, {
                      setReleaseDate: c.set_release_date,
                      isSealed: isSealedMode,
                    })
                  : [];
                const deltaPrimary = primaryFinish ? tcgDeltaCentsForFinish(c, primaryFinish) : null;
                // MSRP is sealed-only: it is null for effectively every
                // single, and "vs MSRP" is not how singles are valued.
                const msrp = isSealedMode
                  ? msrpComparison(c.retail_price_cents, tcgSummaryPrimary)
                  : null;
                const msrpInfo = msrpDisplay(c.retail_price_source);
                const soldComp = primaryFinish ? (soldCompsQuery.data?.[compKey(c.id, primaryFinish)] ?? null) : null;
                const soldStale = soldComp ? soldStaleness(soldComp.updated_at) : null;
                const soldFlagged = soldCompFlaggedForFinish(soldComp?.average_price_cents, soldComp?.card_type ?? primaryFinish, c, soldComp ? { source: soldComp.source, sampleSize: soldComp.sample_size } : undefined);
                const soldTrust = soldComp ? soldTrustFor(soldComp, soldComp.card_type ?? primaryFinish, c) : null;
                // At-a-glance source badge (Asking / Sold / Est. / PriceCharting)
                // + sample/recency, matching CardPricingPanel — so an asking
                // estimate isn't mistaken for a sold price without opening the
                // trust receipt. Only when a real value backs it: sample_size 0
                // is a verified-empty placeholder, but NULL means the source
                // publishes no count (PriceCharting) and the price is real.
                const soldPriced = !!soldComp && soldComp.sample_size !== 0;
                const soldSourceBadge = soldPriced ? soldSourceMeta(soldComp!.source, soldComp!.source_confidence) : null;
                return (
                  <div
                    key={c.id}
                    className={`db-list-row-wrap${deltaPrimary != null && deltaPrimary > 0 ? " db-list-row--up" : deltaPrimary != null && deltaPrimary < 0 ? " db-list-row--down" : ""}`}
                  >
                  <Link
                    to={`/card/${c.id}`}
                    className="db-list-row"
                    onMouseEnter={() => prefetchCardDetail(c.id)}
                    onMouseLeave={() => cancelPrefetchCardDetail(c.id)}
                    aria-label={`Open details for ${c.name}`}
                  >
                    <div className="db-list-col--art">
                      <div className="db-list-art">
                        <CardImage
                          imageUrl={c.image_url}
                          name={c.name}
                          seed={c.id}
                          iniClassName="db-grad-art-ini--xs"
                          showName={false}
                        />
                      </div>
                    </div>
                    <div className="db-list-col--info">
                      <div className="db-list-name-row">
                        <span className="db-list-name">{c.name}</span>
                        {soldTrust && <SoldTrustMeter assessment={soldTrust.assessment} receipt={soldTrust.receipt} />}
                      </div>
                      <div className="db-list-sub">
                        {isSealedMode
                          ? c.card_set
                          : <>
                              {c.rarity ? `${c.rarity} · ` : ""}
                              {c.card_set && setImages.get(c.card_set)?.symbolUrl && (
                                <img
                                  src={setImages.get(c.card_set)!.symbolUrl}
                                  alt=""
                                  aria-hidden
                                  className="db-set-symbol db-set-symbol--list"
                                />
                              )}
                              {c.card_set ? stripSetCodePrefix(c.card_set) : "—"}
                            </>}
                      </div>
                    </div>
                    <div className="db-list-col--ebay">
                      <div
                        className={`db-list-price sold-value${soldStale ? ` sold-value--${soldStale}` : ""}${soldFlagged ? " sold-value--flagged" : ""}`}
                        title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                      >
                        {soldComp?.average_price_cents != null ? fmtCents(soldComp.average_price_cents) : "—"}
                        <EbaySoldSearchButton card={c} />
                      </div>
                      {soldPriced && (() => {
                        const rangeLabel = soldRangeLabel(soldComp!.min_price_cents, soldComp!.max_price_cents, soldComp!.sample_size);
                        const sampleLabel = soldSampleCountLabel(soldComp!.source, soldComp!.sample_size);
                        const thin = isThinSoldSample(soldComp!.sample_size);
                        return (
                          <div className="db-sold-sub db-sold-sub--list">
                            {soldSourceBadge && (
                              <span
                                className={`sold-source-badge sold-source-badge--sm sold-source-badge--${soldSourceBadge.variant}`}
                                title={soldFlagged ? SOLD_COMP_FLAGGED_TITLE : soldSourceTooltip(soldComp!.source, soldComp!.source_confidence, soldComp!.sample_size)}
                              >
                                {soldSourceBadge.label}
                              </span>
                            )}{" "}
                            {rangeLabel ? (
                              <>
                                {`Sold ${rangeLabel} · `}{sampleLabel}
                                {thin && <span className="sold-thin-note"> · thin</span>}
                              </>
                            ) : (
                              <>
                                {sampleLabel}
                                {thin && <span className="sold-thin-note"> · thin</span>}
                                {sampleLabel && " · "}
                                {formatRelativeAgo(soldComp!.updated_at)}
                              </>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="db-list-col--tcg">
                      <div className="db-list-price db-list-price--tcg">
                        {fmtCents(tcgSummaryPrimary)}
                        {tcgBasisBadges.map((b) => (
                          <span
                            key={b.label}
                            className={`tcg-basis-badge tcg-basis-badge--sm${b.variant ? ` tcg-basis-badge--${b.variant}` : ""}`}
                            title={b.title}
                            aria-label={b.label}
                          >
                            {b.shortLabel ?? b.label}
                          </span>
                        ))}
                      </div>
                      {/* Under the TCG price rather than as a new column —
                          the list grid template is shared with singles,
                          where MSRP is always null. */}
                      {msrp && (
                        <div
                          className={`db-msrp-chip db-msrp-chip--${msrp.stance ?? "none"}`}
                          title={msrpInfo.title}
                        >
                          {msrpInfo.label} {msrpInfo.valuePrefix}{fmtCents(msrp.msrpCents)}
                          {msrp.changeLabel && <b title={MSRP_CHANGE_TITLE}>{msrp.changeLabel}</b>}
                        </div>
                      )}
                    </div>
                    <div className="db-list-col--delta">
                      {deltaPrimary != null ? (
                        <span className={`db-delta-chip ${tcgplayerDeltaToneClass(deltaPrimary)}`}>
                          {fmtTcgplayerDelta(deltaPrimary)}
                        </span>
                      ) : (
                        <span className="db-list-sub">—</span>
                      )}
                    </div>
                  </Link>
                  <div className="db-list-col--actions" onClick={(e) => e.stopPropagation()}>
                    {/* Each stepper names its finish, as the card tiles do:
                        a card can carry Normal, Holo AND Reverse Holo, and
                        an unlabelled stack of identical steppers gave no way
                        to tell which copy you were adding. The separate Qty
                        column went with it — the stepper prints the owned
                        count itself, so the column restated it. */}
                    {finishes.map((finish) => (
                      <div key={finish} className="db-list-stepper-item">
                        <span className="db-list-stepper-lbl">
                          {isSealedMode ? "Qty" : finish}
                        </span>
                      <CollectionQuantityStepper
                        inlineButtons
                        quantity={collectionQuantities?.[collectionKey(c.id, finish)] ?? 0}
                        finishLabel={isSealedMode ? c.name : `${c.name} ${finish}`}
                        disabled={steppersBlocked}
                        disabledTitle={stepperBlockedReason ?? undefined}
                        onAdjust={(delta) =>
                          quickAdjustLot.mutate(
                            { cardId: c.id, cardType: finish, delta },
                            { onError: (e) => onError(e.message) },
                          )
                        }
                        onRequireAuth={stepperRequireAuth}
                      />
                      </div>
                    ))}
                  </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ── Empty state ──────────────────────────────────────────────────── */}
      {!isLoading && rows.length === 0 && dataDefined && (
        <div className="db-empty-state">
          <div className="db-empty-state-icon" aria-hidden />
          <p className="db-empty-state-title">{emptyTitle}</p>
          <p className="text-muted text-sm">{emptyBody}</p>
        </div>
      )}

      {/* ── Pagination ───────────────────────────────────────────────────── */}
      {!isLoading && totalRaw > 0 && dataDefined && (
        <div className="pagination-bar">
          <span className="tabular-nums">
            {(page - 1) * pageSize + 1}–
            {Math.min(page * pageSize, totalRaw)}{" "}
            of {totalRaw}
          </span>
          <button
            type="button"
            className="secondary pagination-nav-btn"
            disabled={page <= 1 || isLoading || isFetching}
            onClick={() => onPageChange((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
            title="Previous page"
          >
            <IconChevronLeft size={16} aria-hidden />
            <span className="pagination-nav-label">Previous</span>
          </button>
          {totalPages > 1 ? (
            <label className="pagination-page-inline">
              <span className="tabular-nums">Page</span>
              <Select
                className="pagination-page-select"
                value={page}
                disabled={isLoading || isFetching}
                onChange={(e) => onPageChange(Number(e.target.value))}
                aria-label={`Page, ${totalPages} total`}
              >
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
              <span className="tabular-nums">of {totalPages}</span>
            </label>
          ) : (
            <span className="tabular-nums">Page {page} of {totalPages}</span>
          )}
          <button
            type="button"
            className="secondary pagination-nav-btn"
            disabled={page >= totalPages || isLoading || isFetching}
            onClick={() => onPageChange((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
            title="Next page"
          >
            <span className="pagination-nav-label">Next</span>
            <IconChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}
    </>
  );
}
