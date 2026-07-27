import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { PortfolioLine } from "../usePortfolioValuation";
import { useCollectionAdjust } from "../useCollection";
import { useGradedCollectionAdjust } from "../useGradedCollection";
import { useQuickAdd, useQuickAddSearch, type QuickAddCandidate } from "./useQuickAddSearch";
import { fmtCents } from "../priceFormat";
import type { TcgFinish } from "../tcgFinishScope";
import {
  CardRowLink,
  DeltaValue,
  EmptyNote,
  HoldingArt,
  RowIdentity,
  SkeletonRows,
  Sparkline,
  TrustGlyph,
} from "./CollectionPrimitives";
import {
  directionOf,
  filterHoldings,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  groupHoldings,
  holdingGrowthPct,
  holdingKey,
  holdingSubtitle,
  holdingTag,
  isGraded,
  sortHoldings,
  sparklinePoints,
  trustLevelFor,
  type HoldingsGrouping,
  type HoldingsSort,
} from "./collectionMetrics";

/**
 * HoldingsList.tsx — module 10 of the Ledger design: the actual inventory,
 * editable in place.
 *
 * Three things drive its shape:
 *
 * - **Scale.** Collections run to thousands of holdings. The list pages with a
 *   LOAD MORE cursor over the already-in-memory rows rather than rendering all
 *   of them; filtering and sorting happen over the full set, so a search finds
 *   a card on page 40 without loading pages 1–39.
 * - **Grouping is the scannability fix.** A flat 400-row wall was the old
 *   page's defining problem; group headers carry their own total and move, so
 *   a set can be judged without expanding it.
 * - **Steppers write optimistically.** The mutation hooks already reconcile
 *   against the authoritative server quantity and ignore out-of-order
 *   responses, so rapid clicking stays one click per unit.
 */

const PAGE_SIZE = 25;

/** Rows whose sparkline history is fetched — one query each, so bounded. */
const SPARKLINE_ROWS = 40;

const GROUPING_OPTIONS: readonly { value: HoldingsGrouping; label: string }[] = [
  { value: "set", label: "Set" },
  { value: "series", label: "Series" },
  { value: "none", label: "None" },
];

const SORT_OPTIONS: readonly { value: HoldingsSort; label: string }[] = [
  { value: "value", label: "Value" },
  { value: "name", label: "Name" },
  { value: "quantity", label: "Quantity" },
  { value: "recent", label: "Biggest move" },
];

export type HoldingsListProps = {
  userId: string;
  lines: readonly PortfolioLine[];
  isLoading: boolean;
  sparklineByCard: ReadonlyMap<string, number[]>;
  /** Reports the card ids currently rendered, so their sparklines can be fetched. */
  onVisibleCardsChange?: (cardIds: string[]) => void;
  onImportClick: () => void;
};

export default function HoldingsList({
  userId,
  lines,
  isLoading,
  sparklineByCard,
  onVisibleCardsChange,
  onImportClick,
}: HoldingsListProps) {
  const [query, setQuery] = useState("");
  const [hideBulk, setHideBulk] = useState(false);
  // Off by default: the search reaching the whole catalog is the shipped
  // quick-add behaviour, and turning it off silently would hide the only way
  // into an unowned card from this page.
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [grouping, setGrouping] = useState<HoldingsGrouping>("set");
  const [sort, setSort] = useState<HoldingsSort>("value");
  const [page, setPage] = useState(1);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // One mutation per list, not per row: both hooks already de-duplicate
  // in-flight adjustments per card+finish, and instantiating them 25 times
  // would just multiply that bookkeeping.
  const adjustRaw = useCollectionAdjust(userId);
  const adjustGraded = useGradedCollectionAdjust(userId);

  const adjustHolding = useCallback(
    (line: PortfolioLine, delta: 1 | -1) => {
      if (line.gradingCompany != null && line.grade != null) {
        adjustGraded.mutate({
          cardId: line.cardId,
          company: line.gradingCompany,
          grade: line.grade,
          delta,
        });
        return;
      }
      adjustRaw.mutate({ cardId: line.cardId, cardType: line.cardType, delta });
    },
    [adjustRaw, adjustGraded],
  );

  const filtered = useMemo(
    () => sortHoldings(filterHoldings(lines, { query, hideBulk }), sort),
    [lines, query, hideBulk, sort],
  );

  // Page over the flat, filtered, sorted list and group only what is shown —
  // grouping first would make "10 of 418" mean a different thing per group.
  const visible = useMemo(() => filtered.slice(0, page * PAGE_SIZE), [filtered, page]);
  const groups = useMemo(() => groupHoldings(visible, grouping), [visible, grouping]);

  // Sparklines are fetched per visible card, so the parent needs to know which
  // rows are on screen. Keyed on the joined ids: a re-render that shows the
  // same cards must not restart the fetch.
  const visibleCardIds = useMemo(
    () => Array.from(new Set(visible.map((line) => line.cardId))).slice(0, SPARKLINE_ROWS),
    [visible],
  );
  const visibleCardIdKey = visibleCardIds.join(",");
  const notifyVisible = useRef(onVisibleCardsChange);
  notifyVisible.current = onVisibleCardsChange;
  useEffect(() => {
    notifyVisible.current?.(visibleCardIdKey === "" ? [] : visibleCardIdKey.split(","));
  }, [visibleCardIdKey]);

  const bulkCount = useMemo(
    () => lines.filter((line) => (line.unitValueCents ?? 0) < 99).length,
    [lines],
  );

  // Quick-add: the search doubles as a way in for a card not owned yet, unless
  // OWNED ONLY is on — then the search stays inside the collection.
  const ownedCardIds = useMemo(() => new Set(lines.map((line) => line.cardId)), [lines]);
  const { candidates, isSearching, enabled: quickAddActive } = useQuickAddSearch(
    query,
    ownedCardIds,
    ownedOnly,
  );
  const quickAdd = useQuickAdd(userId);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  return (
    <section className="cg-cd-holdings" aria-label="Holdings">
      <div className="cg-cd-holdings-bar">
        <div className="cg-cd-search">
          <span className="cg-cd-search-glyph" aria-hidden="true">
            ⌕
          </span>
          <input
            type="search"
            className="cg-cd-search-input"
            placeholder="Search your collection…"
            value={query}
            aria-label="Search your collection"
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
              setJustAdded(null);
            }}
          />
        </div>

        <label className="cg-cd-select">
          <span className="sr-only">Group by</span>
          <select
            value={grouping}
            onChange={(event) => setGrouping(event.target.value as HoldingsGrouping)}
          >
            {GROUPING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                Group: {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="cg-cd-select">
          <span className="sr-only">Sort by</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as HoldingsSort)}>
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                Sort: {option.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={`cg-cd-chip-btn${ownedOnly ? " is-active" : ""}`}
          aria-pressed={ownedOnly}
          title={
            ownedOnly
              ? "Searching your collection only — turn off to search every card in the app"
              : "Search reaches every card in the app so you can add one you don't own yet"
          }
          onClick={() => setOwnedOnly((on) => !on)}
        >
          OWNED ONLY
        </button>

        {bulkCount > 0 && (
          <button
            type="button"
            className={`cg-cd-chip-btn${hideBulk ? " is-active" : ""}`}
            aria-pressed={hideBulk}
            title={`${bulkCount} holdings are worth under $0.99 each`}
            onClick={() => {
              setHideBulk((on) => !on);
              setPage(1);
            }}
          >
            Hide bulk
          </button>
        )}

        <button type="button" className="cg-cd-chip-btn" onClick={onImportClick}>
          Import CSV
        </button>
      </div>

      {quickAddActive && (candidates.length > 0 || isSearching || justAdded) && (
        <QuickAddPanel
          candidates={candidates}
          isSearching={isSearching}
          justAdded={justAdded}
          isAdding={quickAdd.isPending}
          error={quickAdd.error?.message ?? null}
          onAdd={(candidate, finish) => {
            quickAdd.mutate(
              { cardId: candidate.id, cardType: finish },
              { onSuccess: () => setJustAdded(candidate.name) },
            );
          }}
        />
      )}

      {isLoading && lines.length === 0 ? (
        <SkeletonRows count={5} />
      ) : filtered.length === 0 ? (
        <EmptyNote>
          {lines.length === 0
            ? "Nothing in your collection yet."
            : "No holdings match those filters."}
        </EmptyNote>
      ) : (
        groups.map((group) => {
          const isCollapsed = collapsed[group.key] === true;
          return (
            <div key={group.key} className="cg-cd-group">
              {group.name && (
                <button
                  type="button"
                  className="cg-cd-group-head"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsed((state) => ({ ...state, [group.key]: !isCollapsed }))
                  }
                >
                  <span className="cg-cd-group-caret" aria-hidden="true">
                    {isCollapsed ? "▸" : "▾"}
                  </span>
                  <span className="cg-cd-group-name">{group.name}</span>
                  <span className="cg-cd-group-count">
                    {group.lines.length} {group.lines.length === 1 ? "holding" : "holdings"}
                  </span>
                  <span className="cg-cd-group-total">{fmtDollars(group.totalCents)}</span>
                  {group.deltaCents != null && (
                    <DeltaValue value={group.deltaCents} className="cg-cd-group-delta">
                      {fmtDeltaDollars(group.deltaCents)}
                    </DeltaValue>
                  )}
                </button>
              )}

              {!isCollapsed && (
                <ul className="cg-cd-holding-rows">
                  {group.lines.map((line) => (
                    <HoldingRow
                      key={holdingKey(line)}
                      line={line}
                      onAdjust={adjustHolding}
                      sparkValues={sparklineByCard.get(line.cardId)}
                    />
                  ))}
                </ul>
              )}
            </div>
          );
        })
      )}

      {filtered.length > 0 && (
        <div className="cg-cd-holdings-foot">
          <span className="cg-cd-holdings-count">
            Showing {Math.min(visible.length, filtered.length)} of {filtered.length}{" "}
            {filtered.length === 1 ? "holding" : "holdings"} · a card owned in several finishes
            or grades is listed once per holding
          </span>
          {visible.length < filtered.length && (
            <button
              type="button"
              className="cg-cd-loadmore"
              onClick={() => setPage((current) => current + 1)}
            >
              Load more ↓
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * One holding. The row is a link to the card, with the stepper and its
 * confirmation living outside that link so a quantity change never navigates.
 */
function HoldingRow({
  line,
  onAdjust,
  sparkValues,
}: {
  line: PortfolioLine;
  onAdjust: (line: PortfolioLine, delta: 1 | -1) => void;
  sparkValues: number[] | undefined;
}) {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const graded = isGraded(line);
  const trust = trustLevelFor(line);
  const growth = holdingGrowthPct(line);
  const label = `${line.name} ${line.cardType}`;

  function handleDecrement() {
    // Removing the last copy drops the holding off the page entirely — that is
    // destructive enough to deserve a confirm, and cheap enough to undo by
    // pressing + again if it were not.
    if (line.quantity <= 1 && !confirmingRemoval) {
      setConfirmingRemoval(true);
      return;
    }
    setConfirmingRemoval(false);
    onAdjust(line, -1);
  }

  return (
    <li className="cg-cd-holding">
      <Link to={`/card/${line.cardId}`} className="cg-cd-holding-main">
        <HoldingArt
          imageUrl={line.imageUrl}
          name={line.name}
          cardId={line.cardId}
          size="sm"
        />
        <RowIdentity
          name={line.name}
          subtitle={holdingSubtitle(line)}
          tag={holdingTag(line)}
          tagTone={graded ? "grade" : "finish"}
        />

        {sparkValues && sparkValues.length >= 2 && (
          <Sparkline
            points={sparklinePoints(sparkValues, 96, 26)}
            direction={directionOf(line.deltaCents)}
            width={96}
            height={26}
            title={`${line.name} price trend, past 90 days`}
          />
        )}

        <span className="cg-cd-holding-unit">
          <span className="cg-cd-figure">{fmtCents(line.unitValueCents)}</span>
          <span className="cg-cd-holding-unit-label">unit</span>
        </span>

        <span className="cg-cd-holding-trust">
          <TrustGlyph
            level={trust.level}
            label={trust.label}
            title={trustTitle(line, trust.label)}
          />
        </span>

        <span className="cg-cd-holding-growth">
          {growth == null ? (
            <span className="cg-cd-muted">—</span>
          ) : (
            <DeltaValue value={growth}>{fmtPct(growth, 0)}</DeltaValue>
          )}
          <span className="cg-cd-holding-unit-label">
            since added{line.costBasisEstimated ? " (est.)" : ""}
          </span>
        </span>

        <span className="cg-cd-holding-total">
          <span className="cg-cd-figure">{fmtDollars(line.lineTotalCents)}</span>
        </span>
      </Link>

      <div className="cg-cd-stepper">
        <button
          type="button"
          className="cg-cd-step-btn"
          aria-label={`Remove one ${label}`}
          disabled={line.quantity <= 0}
          onClick={handleDecrement}
        >
          −
        </button>
        <span className="cg-cd-step-count" aria-live="polite">
          {line.quantity}
        </span>
        <button
          type="button"
          className="cg-cd-step-btn"
          aria-label={`Add one ${label}`}
          onClick={() => {
            setConfirmingRemoval(false);
            onAdjust(line, 1);
          }}
        >
          +
        </button>
      </div>

      {confirmingRemoval && (
        <p className="cg-cd-confirm" role="alert">
          Remove your last copy of {label}?
          <button type="button" className="cg-cd-confirm-yes" onClick={handleDecrement}>
            Remove
          </button>
          <button
            type="button"
            className="cg-cd-confirm-no"
            onClick={() => setConfirmingRemoval(false)}
          >
            Keep
          </button>
        </p>
      )}
    </li>
  );
}

function trustTitle(line: PortfolioLine, label: string): string {
  if (line.valueBasis === "raw_estimate") {
    return "No sold data at this grade yet — valued at the raw card as a floor.";
  }
  const trust = line.soldTrust;
  if (trust == null) {
    return "No eBay sold comp yet — valued from the TCGplayer market price alone.";
  }
  const sample =
    trust.sampleSize > 0
      ? `${trust.sampleSize} sale${trust.sampleSize === 1 ? "" : "s"}`
      : "no sales recorded";
  return `Confidence: ${label} — ${sample}, last checked ${new Date(
    trust.checkedAt,
  ).toLocaleDateString()}.`;
}

/**
 * Quick-add results under the search box.
 *
 * Only rendered when the query is long enough AND matches something unowned,
 * so a collector filtering their own holdings never sees it. Each row adds ONE
 * copy — a quick-add is for "I just pulled this", and anything more deliberate
 * (quantity, purchase price, grade) belongs on the card's own detail page,
 * which the name still links to.
 *
 * A card printing in more than one finish gets a button per finish rather than
 * a default: guessing the finish silently mis-values the holding, since the
 * whole valuation blend is per-finish.
 */
function QuickAddPanel({
  candidates,
  isSearching,
  justAdded,
  isAdding,
  error,
  onAdd,
}: {
  candidates: readonly QuickAddCandidate[];
  isSearching: boolean;
  justAdded: string | null;
  isAdding: boolean;
  error: string | null;
  onAdd: (candidate: QuickAddCandidate, finish: TcgFinish) => void;
}) {
  return (
    <div className="cg-cd-quickadd">
      <div className="cg-cd-quickadd-head">
        <span className="cg-cd-eyebrow cg-cd-eyebrow--sm">Not in your collection</span>
        {isSearching && <span className="cg-cd-quickadd-status">Searching…</span>}
      </div>

      {error && (
        <p className="cg-cd-quickadd-error" role="alert">
          Could not add that card: {error}
        </p>
      )}
      {justAdded && !error && (
        <p className="cg-cd-quickadd-status" role="status">
          Added {justAdded}. Set the quantity or what you paid on its card page.
        </p>
      )}

      {candidates.length > 0 && (
        <ul className="cg-cd-quickadd-list">
          {candidates.map((candidate) => (
            <li key={candidate.id} className="cg-cd-quickadd-row">
              <HoldingArt
                cardId={candidate.id}
                name={candidate.name}
                imageUrl={candidate.imageUrl}
              />
              <div className="cg-cd-quickadd-id">
                <CardRowLink cardId={candidate.id}>{candidate.name}</CardRowLink>
                <span className="cg-cd-row-sub">
                  {[candidate.cardNumber, candidate.cardSet, candidate.series]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className="cg-cd-quickadd-price">
                {candidate.priceCents == null ? "—" : fmtDollars(candidate.priceCents)}
              </span>
              <div className="cg-cd-quickadd-actions">
                {candidate.finishes.map((finish) => (
                  <button
                    key={finish}
                    type="button"
                    className="cg-cd-chip-btn"
                    disabled={isAdding}
                    onClick={() => onAdd(candidate, finish)}
                  >
                    {/* Sealed has no finish, so the label is just "Add". */}
                    {candidate.isSealed ? "+ Add" : `+ ${finish}`}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
