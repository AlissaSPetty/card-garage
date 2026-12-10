import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { PortfolioLine } from "../usePortfolioValuation";
import { useCollectionAdjust } from "../useCollection";
import { useGradedCollectionAdjust } from "../useGradedCollection";
import { PERSONAL_COLLECTION_TARGET, type CollectionTarget } from "../activeCollection";
import { useQuickAdd, useQuickAddSearch } from "./useQuickAddSearch";
import { fmtCents } from "../priceFormat";
import { HoldingsToolbar, QuickAddPanel } from "./HoldingsToolbar";
import { IconUpload } from "../ui/icons";
import {
  DeltaValue,
  EmptyNote,
  HoldingArt,
  HoldingsGroupShell,
  QuantityStepper,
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
  growthSinceAddedTitle,
  holdingGrowthPartial,
  holdingGrowthPct,
  holdingKey,
  holdingSubtitle,
  holdingTag,
  isGraded,
  sortHoldings,
  sparklinePoints,
  tcgMarketBackedBasis,
  trustLevelFor,
  type HoldingsGrouping,
  type HoldingsSort,
} from "./collectionMetrics";
import { Select } from "../ui";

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

/**
 * Raw/graded holdings filter (handoff §"Collection and holdings"). Additive,
 * client-side, cards-only: HoldingsList never renders the sealed scope (that is
 * SealedHoldingsList), and graded holdings only exist for singles, so the chips
 * are meaningful wherever this list shows — but they only appear once the
 * collection actually holds a graded slab, so a pure-raw collection sees no
 * extra noise. Default "all" preserves the current combined view.
 */
type GradeFilter = "all" | "raw" | "graded";

const GRADE_FILTERS: readonly { value: GradeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "raw", label: "Raw" },
  { value: "graded", label: "Graded" },
];

export type HoldingsListProps = {
  userId: string;
  lines: readonly PortfolioLine[];
  isLoading: boolean;
  sparklineByCard: ReadonlyMap<string, number[]>;
  /** Reports the card ids currently rendered, so their sparklines can be fetched. */
  onVisibleCardsChange?: (cardIds: string[]) => void;
  onImportClick: () => void;
  /**
   * Collection every stepper/quick-add on this list writes to (collaborative
   * binders). Defaults to the personal collection — the pre-binder behaviour.
   */
  target?: CollectionTarget;
  /**
   * `caps.canWriteCards` for that collection. Defaults true — the pre-binder
   * behaviour, and the behaviour whenever the membership list hasn't resolved
   * (see `collectionWriteGate.ts`: a slow or failed `useMyCollections` must
   * never disable the personal collection's steppers).
   */
  canWrite?: boolean;
  /** One-phrase tooltip for the disabled controls, e.g. "Archived — read only". */
  writeBlockedReason?: string | null;
  /** Sentence stating the refusal once, above the list. */
  writeBlockedNote?: string | null;
};

export default function HoldingsList({
  userId,
  lines,
  isLoading,
  sparklineByCard,
  onVisibleCardsChange,
  onImportClick,
  target = PERSONAL_COLLECTION_TARGET,
  canWrite = true,
  writeBlockedReason = null,
  writeBlockedNote = null,
}: HoldingsListProps) {
  const [query, setQuery] = useState("");
  const [hideBulk, setHideBulk] = useState(false);
  // Off by default: the search reaching the whole catalog is the shipped
  // quick-add behaviour, and turning it off silently would hide the only way
  // into an unowned card from this page.
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [grouping, setGrouping] = useState<HoldingsGrouping>("set");
  const [sort, setSort] = useState<HoldingsSort>("value");
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>("all");
  const [page, setPage] = useState(1);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // One mutation per list, not per row: both hooks already de-duplicate
  // in-flight adjustments per card+finish, and instantiating them 25 times
  // would just multiply that bookkeeping.
  const adjustRaw = useCollectionAdjust(userId, target);
  const adjustGraded = useGradedCollectionAdjust(userId, target);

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

  // Only offer the raw/graded chips once a graded slab is actually held —
  // otherwise they are dead controls on a raw-only collection.
  const hasGraded = useMemo(() => lines.some(isGraded), [lines]);

  const filtered = useMemo(() => {
    const base = filterHoldings(lines, { query, hideBulk });
    // A no-op when hasGraded is false, so the filter can never strip a
    // raw-only list to empty.
    const byGrade =
      gradeFilter === "all"
        ? base
        : base.filter((line) => isGraded(line) === (gradeFilter === "graded"));
    return sortHoldings(byGrade, sort);
  }, [lines, query, hideBulk, sort, gradeFilter]);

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
  const quickAdd = useQuickAdd(userId, target, canWrite);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  return (
    <section className="cg-cd-holdings" aria-label="Holdings">
      <HoldingsToolbar
        query={query}
        placeholder="Search your collection…"
        searchLabel="Search your collection"
        onQueryChange={(next) => {
          setQuery(next);
          setPage(1);
          setJustAdded(null);
        }}
      >
        <label className="cg-cd-select">
          <span className="sr-only">Group by</span>
          <Select
            value={grouping}
            onChange={(event) => setGrouping(event.target.value as HoldingsGrouping)}
          >
            {GROUPING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                Group: {option.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="cg-cd-select">
          <span className="sr-only">Sort by</span>
          <Select value={sort} onChange={(event) => setSort(event.target.value as HoldingsSort)}>
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                Sort: {option.label}
              </option>
            ))}
          </Select>
        </label>

        {hasGraded && (
          <div
            className="cg-cd-gradefilter"
            role="group"
            aria-label="Filter by raw or graded"
          >
            {GRADE_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`cg-cd-chip-btn${gradeFilter === option.value ? " is-active" : ""}`}
                aria-pressed={gradeFilter === option.value}
                onClick={() => {
                  setGradeFilter(option.value);
                  setPage(1);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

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

        <button
          type="button"
          className="cg-cd-chip-btn cg-iconbtn cg-iconbtn--collapse"
          onClick={onImportClick}
          aria-label="Import CSV"
          disabled={!canWrite}
          title={canWrite ? "Import CSV" : (writeBlockedReason ?? "Import CSV")}
        >
          <IconUpload size={14} aria-hidden />
          <span className="cg-iconbtn-label">Import CSV</span>
        </button>
      </HoldingsToolbar>

      {/* Said once, above the inventory, rather than on every disabled row:
          the refusal is a property of the collection. */}
      {!canWrite && writeBlockedNote && (
        <p className="cg-cd-partial-error cg-write-gate-note" role="status">
          {writeBlockedNote}
        </p>
      )}

      {/* A refused write must say so. The graded hook rejects outright on a
          shared binder (GRADED_BINDER_UNSUPPORTED — there is no binder graded
          RPC yet) and the raw hook can fail for ordinary reasons; both roll
          their optimistic update back, so without this the row would simply
          snap back with no explanation. */}
      {(adjustGraded.error || adjustRaw.error) && (
        <p className="cg-cd-partial-error" role="alert">
          {(adjustGraded.error ?? adjustRaw.error)!.message}
        </p>
      )}

      {quickAddActive && (candidates.length > 0 || isSearching || justAdded) && (
        <QuickAddPanel
          candidates={candidates}
          isSearching={isSearching}
          justAdded={justAdded}
          isAdding={quickAdd.isPending}
          error={quickAdd.error?.message ?? null}
          /* The panel still LISTS matches on a read-only collection — the
             search is a legitimate read, and the names link to card pages —
             but every Add button is inert with the reason on it. */
          canAdd={canWrite}
          blockedReason={writeBlockedReason}
          onAdd={(candidate, finish) => {
            if (!canWrite) return;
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
            <HoldingsGroupShell
              key={group.key}
              name={group.name}
              meta={`${group.lines.length} ${group.lines.length === 1 ? "holding" : "holdings"}`}
              totalLabel={fmtDollars(group.totalCents)}
              deltaCents={group.deltaCents}
              deltaLabel={group.deltaCents == null ? null : fmtDeltaDollars(group.deltaCents)}
              collapsed={isCollapsed}
              onToggle={() =>
                setCollapsed((state) => ({ ...state, [group.key]: !isCollapsed }))
              }
            >
              <ul className="cg-cd-holding-rows">
                {group.lines.map((line) => (
                  <HoldingRow
                    key={holdingKey(line)}
                    line={line}
                    onAdjust={adjustHolding}
                    sparkValues={sparklineByCard.get(line.cardId)}
                    canWrite={canWrite}
                    writeBlockedReason={writeBlockedReason}
                  />
                ))}
              </ul>
            </HoldingsGroupShell>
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
  canWrite = true,
  writeBlockedReason = null,
}: {
  line: PortfolioLine;
  onAdjust: (line: PortfolioLine, delta: 1 | -1) => void;
  sparkValues: number[] | undefined;
  canWrite?: boolean;
  writeBlockedReason?: string | null;
}) {
  const graded = isGraded(line);
  const trust = trustLevelFor(line);
  const growth = holdingGrowthPct(line);
  const label = `${line.name} ${line.cardType}`;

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

        <span className="cg-cd-holding-growth" title={growthSinceAddedTitle(line)}>
          {growth == null ? (
            <span className="cg-cd-muted">—</span>
          ) : (
            <DeltaValue value={growth}>{fmtPct(growth, 0)}</DeltaValue>
          )}
          <span className="cg-cd-holding-unit-label">
            since added{holdingGrowthPartial(line) ? ` (${line.valueAtAddQuantity} of ${line.quantity})` : ""}
          </span>
        </span>

        <span className="cg-cd-holding-total">
          <span className="cg-cd-figure">{fmtDollars(line.lineTotalCents)}</span>
        </span>
      </Link>

      <QuantityStepper
        quantity={line.quantity}
        label={label}
        onAdjust={(delta) => onAdjust(line, delta)}
        disabled={!canWrite}
        disabledTitle={writeBlockedReason ?? undefined}
      />
    </li>
  );
}

function trustTitle(line: PortfolioLine, label: string): string {
  if (line.valueBasis === "raw_estimate") {
    return "No sold data at this grade yet — valued at the raw card as a floor.";
  }
  const trust = line.soldTrust;
  if (trust == null) {
    // A TCGplayer market price is TCGplayer's own sales average — a real
    // price, so this is not a gap to apologise for. Only an asking fallback
    // (or no TCG price at all) is.
    return tcgMarketBackedBasis(line.tcgBasis) && line.tcgUnitCents != null
      ? "No eBay sold comp yet — valued from the TCGplayer market price, TCGplayer's own average of recent sales there."
      : "No eBay sold comp, and no TCGplayer market price — this value rests on an asking price, not a sale.";
  }
  // NULL is not zero: some real sold sources publish no count at all
  // (PriceCharting returns a bare aggregate). Saying "no sales recorded" there
  // would be a false claim about the market, not a caveat about the source.
  const sample =
    trust.sampleSize == null
      ? "sale count not published by the source"
      : trust.sampleSize > 0
        ? `${trust.sampleSize} sale${trust.sampleSize === 1 ? "" : "s"}`
        : "no sales recorded";
  return `Confidence: ${label} — ${sample}, last checked ${new Date(
    trust.checkedAt,
  ).toLocaleDateString()}.`;
}
