import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Button, IconUpload } from "./ui";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { useCollectionScope } from "./collectionScope";
import { useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import BinderManagePanel from "./BinderManagePanel";
import DowngradeCountdownBanner from "./DowngradeCountdownBanner";
import { usePortfolioValuation, type PortfolioLine } from "./usePortfolioValuation";
import { usePortfolioHistory } from "./usePortfolioHistory";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { useUserAlerts } from "./useAlerts";
import { useWatchlist } from "./useWatchlist";
import { isPaidTier, tierAllowsAlerts, tierAllowsGradedPrices } from "./tierConfig";
import { CollectionHeader } from "./collection/CollectionChrome";
import PortfolioHero from "./collection/PortfolioHero";
import ValueConfidenceBanner from "./collection/ValueConfidenceBanner";
import CollectionSkeleton from "./collection/CollectionSkeleton";
import WhereValueSits from "./collection/WhereValueSits";
import HighestValueCards from "./collection/HighestValueCards";
import ValueBreakdowns, { RankedBars } from "./collection/ValueBreakdowns";
import MoversToday from "./collection/MoversToday";
import SealedHero from "./collection/SealedHero";
import HeldLongest from "./collection/HeldLongest";
import SealedHoldingsList from "./collection/SealedHoldingsList";
import { useSealedInsights } from "./collection/useSealedInsights";
import { sealedMsrpPremium, sealedValueByLine } from "./collection/sealedMetrics";
import SellOrGrade, { type RankMode } from "./collection/SellOrGrade";
import AlertsWatchlist from "./collection/AlertsWatchlist";
import SetCompletionPanel from "./collection/SetCompletionPanel";
import HoldingsList from "./collection/HoldingsList";
import { useCollectionInsights } from "./collection/useCollectionInsights";
import {
  fmtDollars,
  historyForScope,
  parseOwnershipMode,
  valueConfidence,
  OWNERSHIP_STORAGE_KEY,
  type CompletionMode,
  type GroupingMode,
  type OwnershipMode,
  type RangeKey,
  type ValuePoint,
} from "./collection/collectionMetrics";

const CollectionCsvImportModal = lazy(() => import("./CollectionCsvImportModal"));

/**
 * CollectionPage.tsx — the `/collection` detail page, built to the "Ledger"
 * direction of the 2026-07-26 design handoff.
 *
 * One long scrolling document: hero and confidence at the top, analysis
 * modules stacked below, the inventory at the bottom. No navigation model to
 * learn, and the same structure reflows to one column on a phone rather than
 * becoming a different product.
 *
 * The page owns the state that is genuinely page-level — notably the set
 * completion keying, which re-keys the denominator everywhere it appears and
 * would be incoherent if two modules disagreed about how big a set is.
 * Anything local to one module (a VIEW ALL expander, the holdings filters)
 * stays inside that module.
 *
 * Free-tier posture: locked features render as visible, explained panels with
 * an upgrade path, never as absences. The server is the actual gate — graded
 * prices and price history are RLS/tier enforced — so these flags only keep
 * the UI from rendering a surface the server would return empty.
 */

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

export default function CollectionPage({ session }: Props) {
  const userId = session.user.id;
  /**
   * The resolved target every read and write on this page is scoped to. It
   * shares `useMyCollections`' single cached query with the header's
   * BinderSwitcher, so this costs no extra round trip.
   */
  const activeCollection = useActiveCollection(userId);
  const { collectionId } = activeCollection;

  const { lines, totals, isLoading, error, partialError } = usePortfolioValuation(
    userId,
    collectionId,
  );
  // Collection-scoped (20261040000000): the value-history chart must describe
  // the same collection as the hero total above it.
  const historyQuery = usePortfolioHistory(collectionId);
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const alertsQuery = useUserAlerts(userId);
  const watchlistQuery = useWatchlist(userId);

  /**
   * Write posture for the active collection. `BinderManagePanel` above derives
   * the same thing for its own controls; this instance governs the page's
   * inventory (steppers, quick-add, ghost adds) and the CSV import. Only a
   * RESOLVED archived binder blocks — see `collectionWriteGate.ts`.
   */
  const caps = useCollectionCapabilities(activeCollection.collection, tier, isOperator);
  const collectionName = activeCollection.collection?.name ?? null;
  const cardWriteGate = collectionWriteGate(caps, caps.canWriteCards, collectionName);
  const importGate = collectionWriteGate(caps, caps.canImport, collectionName);

  const hasHistoryAccess = isPaidTier(tier) || isOperator;
  const hasGradedAccess = tierAllowsGradedPrices(tier) || isOperator;
  const hasAlertsAccess = tierAllowsAlerts(tier) || isOperator;

  // Page-level state (the design's documented set).
  const [range, setRange] = useState<RangeKey>("90D");
  const [grouping, setGrouping] = useState<GroupingMode>("series");
  const [completionMode, setCompletionMode] = useState<CompletionMode>("base");
  const [rankMode, setRankMode] = useState<RankMode>("value");
  const [scope, setScope] = useCollectionScope();
  const [visibleCardIds, setVisibleCardIds] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [ghostPage, setGhostPage] = useState(1);

  /**
   * OWNED / ALL SEALED. Persisted because the handoff requires it survive the
   * Singles ↔ Sealed switch — it is a viewing preference, not a filter chip.
   * Same lazy-init + validating-narrow + write-on-change shape as the
   * dashboard's view mode in `PokemonDashboard.tsx`.
   */
  const [ownership, setOwnership] = useState<OwnershipMode>(() =>
    parseOwnershipMode(localStorage.getItem(OWNERSHIP_STORAGE_KEY)),
  );
  useEffect(() => {
    localStorage.setItem(OWNERSHIP_STORAGE_KEY, ownership);
  }, [ownership]);

  const isSealedScope = scope === "sealed";
  const hasSealed = useMemo(() => lines.some((line) => line.isSealed), [lines]);

  /**
   * Every module below reads this, not `lines`. Scoping at the top means the
   * hero, the donut and the inventory can never disagree about what is being
   * counted — a "Sealed" view whose total still included singles would be
   * worse than no scope switch at all.
   */
  const scopedLines = useMemo<PortfolioLine[]>(() => {
    if (scope === "all") return lines.slice();
    return lines.filter((line) => (scope === "sealed" ? line.isSealed : !line.isSealed));
  }, [lines, scope]);

  const scopedTotalCents = useMemo(
    () => scopedLines.reduce((sum, line) => sum + line.lineTotalCents, 0),
    [scopedLines],
  );

  const watchedCardIds = useMemo(
    () => Array.from(watchlistQuery.data ?? []),
    [watchlistQuery.data],
  );

  const insights = useCollectionInsights(scopedLines, {
    watchedCardIds,
    hasPaidData: hasGradedAccess,
    visibleCardIds,
  });

  const sealedInsights = useSealedInsights(scopedLines, {
    enabled: isSealedScope,
    ownership,
    page: ghostPage,
  });

  const sealedSlices = useMemo(
    () => sealedValueByLine(scopedLines, sealedInsights.metaByCardId),
    [scopedLines, sealedInsights.metaByCardId],
  );

  /**
   * Premium-over-MSRP, rendered only when some holding actually has an MSRP.
   * `retail_price_cents` covers only hand-entered values, overrides and the
   * clean product types with a curated default (20261120000000), so it is
   * often absent — a zero-filled row would read as a
   * finding rather than as no data.
   */
  const msrpPremiumNote = useMemo(() => {
    if (!isSealedScope) return undefined;
    const premium = sealedMsrpPremium(scopedLines, sealedInsights.metaByCardId);
    if (premium == null) return undefined;
    return `${premium.aboveMsrpCount} of ${premium.withMsrpCount} priced products are above MSRP.`;
  }, [isSealedScope, scopedLines, sealedInsights.metaByCardId]);

  const confidence = useMemo(() => valueConfidence(scopedLines), [scopedLines]);
  const unbackedCount = useMemo(
    () => scopedLines.filter((line) => line.soldMissing).length,
    [scopedLines],
  );

  // Chart bands, scoped like everything else on the page — see
  // `historyForScope` for why the chart must not outrun the total above it.
  const history = useMemo<ValuePoint[]>(
    () => historyForScope(historyQuery.data ?? [], scope),
    [historyQuery.data, scope],
  );

  const lastUpdatedIso = useMemo(() => {
    let newest: string | null = null;
    for (const line of scopedLines) {
      const checked = line.soldTrust?.checkedAt;
      if (checked != null && (newest == null || checked > newest)) newest = checked;
    }
    return newest;
  }, [scopedLines]);

  const handleVisibleCards = useCallback((ids: string[]) => setVisibleCardIds(ids), []);
  const openImport = useCallback(() => setShowImport(true), []);

  // "Failed" is checked BEFORE "empty": a failed read also yields zero lines,
  // and showing the first-run empty state to someone with a full collection
  // reads as data loss.
  const isFailed = !isLoading && error != null;
  const isEmpty = !isLoading && !isFailed && lines.length === 0;
  // Every module below is derived from `lines`, so until the first read lands
  // none of them can say anything true — they would render $0 totals and
  // "nothing here yet" empty states over a collection nobody has read. A cached
  // page (lines already in hand) keeps painting and refreshes in place.
  const isInitialLoading = isLoading && lines.length === 0;
  // The Singles/Sealed view filter (persisted per-device in collectionScope.ts)
  // can hide EVERY holding — e.g. a binder that holds only singles opened while
  // the scope is stuck on "Sealed". That is not an empty collection: the cards
  // are real and someone else viewing the same binder at scope "all" sees them
  // (issue #65). Never render the first-run empty state or a page of $0 modules
  // over a filtered-out collection — offer a one-tap way back to "All".
  const isScopedEmpty =
    !isInitialLoading && !isFailed && !isEmpty && scopedLines.length === 0;

  return (
    <div className="app-shell cg-cd">
      <main className="cg-cd-main">
        {/* Shared-binder chrome only. `binderId` is non-null exactly when the
            resolved active collection is a real, non-personal binder — an
            unknown id (stale localStorage, a binder we were removed from) or
            the personal collection resolves to null and shows nothing. */}
        {activeCollection.binderId != null && (
          <BinderManagePanel session={session} collectionId={activeCollection.binderId} />
        )}
        <CollectionHeader
          holdingCount={isFailed || isInitialLoading ? null : scopedLines.length}
          lastUpdatedIso={lastUpdatedIso}
          scope={scope}
          onScopeChange={setScope}
          onImportClick={openImport}
          hasSealed={hasSealed}
        />

        {/* §7 downgrade countdown. Deliberately OUTSIDE the loading/failed/
            empty branch below: what it warns about is the user's binders and
            alerts, not this collection's holdings, so it must still be there
            on a collection that is empty or failed to read. It renders nothing
            unless the viewer is paid, inside the renewal window, and something
            would actually change — see the component. */}
        <DowngradeCountdownBanner userId={userId} />

        {isInitialLoading ? (
          <CollectionSkeleton scope={scope} />
        ) : isFailed ? (
          <CollectionLoadError message={error!.message} />
        ) : isEmpty ? (
          <EmptyCollection onImportClick={openImport} />
        ) : isScopedEmpty ? (
          <ScopedViewEmpty
            holdingCount={lines.length}
            scope={scope}
            onShowAll={() => setScope("all")}
          />
        ) : (
          <div className="cg-cd-body">
            {/* Partial failure: the holdings loaded but a valuation input did
                not, so the figures below are incomplete. The page still paints
                — silently showing an understated total as if it were final is
                the failure mode worth avoiding here. */}
            {partialError != null && (
              <p className="cg-cd-partial-error" role="alert">
                Some prices couldn&apos;t be loaded, so the totals below are incomplete.
                Reload to try again.
              </p>
            )}
            <div className="cg-cd-topband">
              {isSealedScope ? (
                <SealedHero
                  currentValueCents={scopedTotalCents}
                  lines={scopedLines}
                  collectionTotalCents={totals.totalValueCents}
                  history={history}
                  historyLoading={historyQuery.isLoading}
                  hasHistoryAccess={hasHistoryAccess}
                  range={range}
                  onRangeChange={setRange}
                />
              ) : (
                <PortfolioHero
                  currentValueCents={scopedTotalCents}
                  lines={scopedLines}
                  history={history}
                  historyLoading={historyQuery.isLoading}
                  hasHistoryAccess={hasHistoryAccess}
                  range={range}
                  onRangeChange={setRange}
                />
              )}
            </div>

            <ValueConfidenceBanner
              confidence={confidence}
              unbackedCount={unbackedCount}
              matchClause={
                isSealedScope
                  ? "always for the same factory-sealed product"
                  : undefined
              }
            />

            <div className="cg-cd-pair">
              <WhereValueSits
                lines={scopedLines}
                totalValueCents={scopedTotalCents}
                grouping={grouping}
                onGroupingChange={setGrouping}
                slices={isSealedScope ? sealedSlices : undefined}
                nounFor={
                  isSealedScope
                    ? (n) => (n === 1 ? "product line" : "product lines")
                    : undefined
                }
                showGroupingControl={!isSealedScope}
                summaryNoun={isSealedScope ? "product line" : undefined}
                // Sealed's concentration note would say "top card", which is
                // the wrong noun for a product; the bars below carry the
                // breakdown, so no footer is the honest option.
                footerNote={isSealedScope ? null : undefined}
              />
              <HighestValueCards
                lines={scopedLines}
                // The All scope mixes singles and sealed, so a "cards" heading
                // lies about the sealed rows it ranks; only Singles is purely
                // cards. Sealed → products, All → the scope-neutral "holdings".
                title={
                  isSealedScope
                    ? "Highest-value products"
                    : scope === "all"
                      ? "Highest-value holdings"
                      : undefined
                }
                noun={
                  isSealedScope ? "products" : scope === "all" ? "holdings" : undefined
                }
                showArt={!isSealedScope}
                limit={isSealedScope ? 4 : undefined}
                subtitleFor={isSealedScope ? sealedRankSubtitle : undefined}
              />
            </div>

            {isSealedScope ? (
              <div className="cg-cd-breakdowns">
                <RankedBars
                  title="Value by product line"
                  slices={sealedSlices}
                  meta={(slice) => `${slice.cardCount} · ${Math.round(slice.pct)}%`}
                  tone="accent"
                  emptyNote="No sealed product to break down yet."
                  footerNote={msrpPremiumNote}
                />
              </div>
            ) : (
              <ValueBreakdowns lines={scopedLines} />
            )}

            <div className="cg-cd-pair">
              <MoversToday
                lines={scopedLines}
                sparklineByCard={insights.sparklineByCard}
                showArt={!isSealedScope}
                scopeChip={isSealedScope ? "OWNED ONLY" : null}
                emptyNote={
                  isSealedScope
                    ? "No sealed product in your collection moved today. Prices refresh nightly from TCGplayer."
                    : undefined
                }
              />
              {/* Held longest is the sealed-specific partner to Movers;
                  Alerts takes its place under the other scopes. */}
              {isSealedScope ? (
                <HeldLongest lines={scopedLines} scopeChip="OWNED ONLY" />
              ) : (
                <AlertsWatchlist
                  alerts={alertsQuery.data ?? []}
                  lines={scopedLines}
                  watchedById={insights.watchedById}
                  watchedCardIds={watchedCardIds}
                  hasAlertsAccess={hasAlertsAccess}
                  isLoading={
                    alertsQuery.isLoading || watchlistQuery.isLoading || insights.isLoading
                  }
                />
              )}
            </div>

            {/* Alerts work on sealed product, so the module stays — it just
                moves out of the pair that Held longest now occupies. */}
            {isSealedScope && (
              <AlertsWatchlist
                alerts={alertsQuery.data ?? []}
                lines={scopedLines}
                watchedById={insights.watchedById}
                watchedCardIds={watchedCardIds}
                hasAlertsAccess={hasAlertsAccess}
                isLoading={
                  alertsQuery.isLoading || watchlistQuery.isLoading || insights.isLoading
                }
              />
            )}

            {/* Sealed product cannot be graded, so a grading-ROI ranking over
                it would price a transaction that does not exist. */}
            {!isSealedScope && (
              <SellOrGrade
                lines={scopedLines}
                binByHolding={insights.binByHolding}
                salesByCard={insights.salesByCard}
                gradedByCard={insights.gradedByCard}
                hasGradedAccess={hasGradedAccess}
                isLoading={insights.isLoading}
                mode={rankMode}
                onModeChange={setRankMode}
              />
            )}

            {/* Sealed product has no set checklist, so the module is omitted
                rather than shown empty when the page is scoped to it. */}
            {!isSealedScope && (
              <SetCompletionPanel
                lines={scopedLines}
                catalogBySet={insights.catalogBySet}
                isLoading={insights.isLoading}
                mode={completionMode}
                onModeChange={setCompletionMode}
              />
            )}

            {isSealedScope ? (
              <SealedHoldingsList
                userId={userId}
                lines={scopedLines}
                metaByCardId={sealedInsights.metaByCardId}
                ghostRows={sealedInsights.ghostRows}
                ghostTotal={sealedInsights.ghostTotal}
                isLoading={isLoading || sealedInsights.isLoading}
                ownership={ownership}
                onOwnershipChange={setOwnership}
                page={ghostPage}
                onPageChange={setGhostPage}
                target={activeCollection}
                canWrite={!cardWriteGate.blocked}
                writeBlockedReason={cardWriteGate.reason}
                writeBlockedNote={cardWriteGate.note}
              />
            ) : (
              <HoldingsList
                userId={userId}
                lines={scopedLines}
                isLoading={isLoading}
                sparklineByCard={insights.sparklineByCard}
                onVisibleCardsChange={handleVisibleCards}
                onImportClick={openImport}
                target={activeCollection}
                canWrite={!cardWriteGate.blocked}
                writeBlockedReason={cardWriteGate.reason}
                writeBlockedNote={cardWriteGate.note}
              />
            )}

            <p className="cg-cd-page-note">
              Portfolio value {fmtDollars(totals.totalValueCents)} across everything you own.
              Figures are estimates for information only — prices update on their own as new
              sales come in.
            </p>
          </div>
        )}
      </main>


      {showImport && (
        <Suspense fallback={null}>
          <CollectionCsvImportModal
            userId={userId}
            defaultMode="singles"
            onClose={() => setShowImport(false)}
            target={activeCollection}
            canImport={!importGate.blocked}
            blockedNote={importGate.note}
          />
        </Suspense>
      )}
    </div>
  );
}

/**
 * "2 owned · $482 each" — the sealed ranking's metadata line. Sealed has no
 * set or card number, so the singles subtitle would be empty here.
 */
function sealedRankSubtitle(line: PortfolioLine | undefined): string | null {
  if (line == null) return null;
  const owned = `${line.quantity} owned`;
  if (line.unitValueCents == null) return owned;
  return `${owned} · ${fmtDollars(line.unitValueCents)} each`;
}

/**
 * First-run state. Names the two ways in rather than describing the absence —
 * a new collector's first question is "how do I get my cards in here", not
 * "why is this empty".
 */
/**
 * The collection itself could not be read.
 *
 * This case used to fall through to `EmptyCollection`, because a failed query
 * and an empty collection both produce zero lines — so a transient failure told
 * a collector with 400 cards that they owned nothing. Whatever else this state
 * does, it must never imply the data is gone: it says the read failed, offers a
 * retry, and shows the underlying message so a support conversation has
 * something to go on.
 */
function CollectionLoadError({ message }: { message: string }) {
  return (
    <div className="cg-cd-empty-state" role="alert">
      <h2 className="cg-cd-empty-title">Couldn&apos;t load your collection</h2>
      <p className="cg-cd-empty-copy">
        Your cards are safe — this is a problem reading them, not a change to what you own.
        Try again in a moment.
      </p>
      <p className="cg-cd-error-detail">{message}</p>
      <div className="cg-cd-empty-actions">
        <Button
          family="cd"
          variant="primary"
          onClick={() => window.location.reload()}
        >
          Try again
        </Button>
      </div>
    </div>
  );
}

/**
 * Every holding is filtered out by the active Singles/Sealed view — the cards
 * exist, the view is just hiding them. Distinct from `EmptyCollection` (which
 * claims there is nothing here): this states what is happening and puts "All"
 * one tap away, so a persisted scope can never strand a collection as blank
 * (issue #65). The header's scope control is also unhidden in this state.
 */
function ScopedViewEmpty({
  holdingCount,
  scope,
  onShowAll,
}: {
  holdingCount: number;
  scope: "all" | "singles" | "sealed";
  onShowAll: () => void;
}) {
  const viewLabel = scope === "sealed" ? "Sealed" : "Singles";
  const hiddenNoun =
    scope === "sealed" ? "sealed products" : "single cards";
  return (
    <div className="cg-cd-empty-state">
      <h2 className="cg-cd-empty-title">Hidden by the {viewLabel} view</h2>
      <p className="cg-cd-empty-copy">
        You have {holdingCount.toLocaleString("en-US")}{" "}
        {holdingCount === 1 ? "holding" : "holdings"} here, but the {viewLabel} view
        only shows {hiddenNoun} — none of your holdings match it right now. Switch
        back to All to see everything.
      </p>
      <div className="cg-cd-empty-actions">
        <Button family="cd" variant="primary" onClick={onShowAll}>
          Show all holdings
        </Button>
      </div>
    </div>
  );
}

function EmptyCollection({ onImportClick }: { onImportClick: () => void }) {
  return (
    <div className="cg-cd-empty-state">
      <h2 className="cg-cd-empty-title">Nothing in your collection yet</h2>
      <p className="cg-cd-empty-copy">
        Add cards from the catalog or a card&apos;s detail page and this becomes a running
        valuation of everything you own — what it&apos;s worth, what moved, and how much of
        that number is backed by real market prices.
      </p>
      <div className="cg-cd-empty-actions">
        <Button family="cd" variant="primary" to="/">
          Browse the catalog →
        </Button>
        <Button family="cd" variant="ghost" onClick={onImportClick} aria-label="Import a CSV" title="Import a CSV" className="cg-iconbtn cg-iconbtn--collapse">
          <IconUpload size={16} aria-hidden />
          <span className="cg-iconbtn-label">Import a CSV</span>
        </Button>
      </div>
    </div>
  );
}
