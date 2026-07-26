import { Suspense, lazy, useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { usePortfolioValuation, type PortfolioLine } from "./usePortfolioValuation";
import { usePortfolioHistory } from "./usePortfolioHistory";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { useUserAlerts } from "./useAlerts";
import { useWatchlist } from "./useWatchlist";
import {
  isPaidTier,
  tierAllowsAlerts,
  tierAllowsCollectionExport,
  tierAllowsGradedPrices,
} from "./tierConfig";
import {
  collectionCsvFilename,
  exportRowCapForTier,
  serializeCollectionCsv,
} from "./csvExport/collectionCsv";
import { CollectionHeader, MobileBottomNav, type ScopeMode } from "./collection/CollectionChrome";
import PortfolioHero from "./collection/PortfolioHero";
import ValueConfidenceBanner from "./collection/ValueConfidenceBanner";
import WhereValueSits from "./collection/WhereValueSits";
import ValueBreakdowns from "./collection/ValueBreakdowns";
import MoversToday from "./collection/MoversToday";
import SellOrGrade, { type RankMode } from "./collection/SellOrGrade";
import AlertsWatchlist from "./collection/AlertsWatchlist";
import SetCompletionPanel from "./collection/SetCompletionPanel";
import HoldingsList from "./collection/HoldingsList";
import { useCollectionInsights } from "./collection/useCollectionInsights";
import {
  fmtDollars,
  valueConfidence,
  type CompletionMode,
  type GroupingMode,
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

export default function CollectionPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;

  const { lines, totals, isLoading, error, partialError } = usePortfolioValuation(userId);
  const historyQuery = usePortfolioHistory(userId);
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const alertsQuery = useUserAlerts(userId);
  const watchlistQuery = useWatchlist(userId);

  const hasHistoryAccess = isPaidTier(tier) || isOperator;
  const hasGradedAccess = tierAllowsGradedPrices(tier) || isOperator;
  const hasAlertsAccess = tierAllowsAlerts(tier) || isOperator;

  // Page-level state (the design's documented set).
  const [range, setRange] = useState<RangeKey>("90D");
  const [grouping, setGrouping] = useState<GroupingMode>("series");
  const [completionMode, setCompletionMode] = useState<CompletionMode>("base");
  const [rankMode, setRankMode] = useState<RankMode>("value");
  const [scope, setScope] = useState<ScopeMode>("all");
  const [visibleCardIds, setVisibleCardIds] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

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

  const confidence = useMemo(() => valueConfidence(scopedLines), [scopedLines]);
  const unbackedCount = useMemo(
    () => scopedLines.filter((line) => line.soldMissing).length,
    [scopedLines],
  );

  /**
   * Chart bands. `graded_value_cents` is read straight off the snapshot rather
   * than derived as `total - (singles + sealed)`: the writer rounds each band
   * independently, so the subtraction absorbed every rounding difference into
   * the graded band and could go negative on an all-raw collection.
   *
   * The subtraction survives only as the fallback for pre-Phase-4 rows, where
   * the column is null. Raw is always taken as `total - graded` so the two
   * plotted bands sum to the plotted total no matter which branch ran.
   */
  const history = useMemo<ValuePoint[]>(() => {
    const points = historyQuery.data ?? [];
    return points.map((point) => {
      const derived = point.totalValueCents - (point.singlesValueCents + point.sealedValueCents);
      const gradedCents = Math.max(0, point.gradedValueCents ?? derived);
      return {
        date: point.snapshotDate,
        totalCents: point.totalValueCents,
        rawCents: Math.max(0, point.totalValueCents - gradedCents),
        gradedCents,
      };
    });
  }, [historyQuery.data]);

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

  /**
   * POST-13 export. Exports `lines`, not `scopedLines` — the scope switch is a
   * reading lens over the page, and silently shipping a partial file because a
   * filter chip happened to be set is the kind of surprise that costs trust in
   * the export. Everything is rendered client-side from rows the valuation hook
   * already fetched, all owner-scoped by RLS, so the tier cap is a plan limit
   * and not a security boundary.
   */
  const handleExport = useCallback(() => {
    const { csv, rowCount, omittedCount } = serializeCollectionCsv(lines, {
      cap: exportRowCapForTier(tier),
    });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = collectionCsvFilename();
    a.click();
    // Revoked on the next tick — Safari cancels the download if the object URL
    // is revoked synchronously after click().
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setExportNote(
      omittedCount > 0
        ? `Exported ${rowCount} rows — ${omittedCount} omitted (plan limit).`
        : `Exported ${rowCount} rows.`,
    );
  }, [lines, tier]);

  // "Failed" is checked BEFORE "empty": a failed read also yields zero lines,
  // and showing the first-run empty state to someone with a full collection
  // reads as data loss.
  const isFailed = !isLoading && error != null;
  const isEmpty = !isLoading && !isFailed && lines.length === 0;

  return (
    <div className="app-shell cg-cd">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Card Garage
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link header-nav-link--active">
            Collection
          </Link>
          <Link to="/alerts" className="header-nav-link">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link">
            Billing
          </Link>
          <button className="sign-out-button" onClick={onSignOut}>
            Sign out
          </button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="cg-cd-main">
        <CollectionHeader
          holdingCount={isFailed ? null : scopedLines.length}
          lastUpdatedIso={lastUpdatedIso}
          scope={scope}
          onScopeChange={setScope}
          onImportClick={openImport}
          // Hidden with nothing to export — the button otherwise downloads a
          // header-and-footer-only file, which reads as a broken export.
          onExportClick={
            tierAllowsCollectionExport(tier) && lines.length > 0 ? handleExport : undefined
          }
          exportNote={exportNote}
          hasSealed={hasSealed}
        />

        {isFailed ? (
          <CollectionLoadError message={error!.message} />
        ) : isEmpty ? (
          <EmptyCollection onImportClick={openImport} />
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
              <PortfolioHero
                currentValueCents={scopedTotalCents}
                lines={scopedLines}
                history={history}
                historyLoading={historyQuery.isLoading}
                hasHistoryAccess={hasHistoryAccess}
                range={range}
                onRangeChange={setRange}
              />
              <WhereValueSits
                lines={scopedLines}
                totalValueCents={scopedTotalCents}
                grouping={grouping}
                onGroupingChange={setGrouping}
              />
            </div>

            <ValueConfidenceBanner confidence={confidence} unbackedCount={unbackedCount} />

            <ValueBreakdowns lines={scopedLines} />

            <div className="cg-cd-pair">
              <MoversToday
                lines={scopedLines}
                sparklineByCard={insights.sparklineByCard}
              />
              <AlertsWatchlist
                alerts={alertsQuery.data ?? []}
                lines={scopedLines}
                watchedById={insights.watchedById}
                watchedCardIds={watchedCardIds}
                hasAlertsAccess={hasAlertsAccess}
              />
            </div>

            <SellOrGrade
              lines={scopedLines}
              binByHolding={insights.binByHolding}
              salesByCard={insights.salesByCard}
              gradedByCard={insights.gradedByCard}
              hasGradedAccess={hasGradedAccess}
              mode={rankMode}
              onModeChange={setRankMode}
            />

            {/* Sealed product has no set checklist, so the module is omitted
                rather than shown empty when the page is scoped to it. */}
            {scope !== "sealed" && (
              <SetCompletionPanel
                lines={scopedLines}
                catalogBySet={insights.catalogBySet}
                isLoading={insights.isLoading}
                mode={completionMode}
                onModeChange={setCompletionMode}
              />
            )}

            <HoldingsList
              userId={userId}
              lines={scopedLines}
              isLoading={isLoading}
              sparklineByCard={insights.sparklineByCard}
              onVisibleCardsChange={handleVisibleCards}
              onImportClick={openImport}
            />

            <p className="cg-cd-page-note">
              Portfolio value {fmtDollars(totals.totalValueCents)} across everything you own.
              Figures are estimates for information only — prices update on their own as new
              sales come in.
            </p>
          </div>
        )}
      </main>

      <MobileBottomNav />

      {showImport && (
        <Suspense fallback={null}>
          <CollectionCsvImportModal
            userId={userId}
            defaultMode="singles"
            onClose={() => setShowImport(false)}
          />
        </Suspense>
      )}
    </div>
  );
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
        <button
          type="button"
          className="cg-cd-btn cg-cd-btn--primary"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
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
        that number is backed by real sold data.
      </p>
      <div className="cg-cd-empty-actions">
        <Link to="/" className="cg-cd-btn cg-cd-btn--primary">
          Browse the catalog →
        </Link>
        <button type="button" className="cg-cd-btn cg-cd-btn--ghost" onClick={onImportClick}>
          Import a CSV
        </button>
      </div>
    </div>
  );
}
