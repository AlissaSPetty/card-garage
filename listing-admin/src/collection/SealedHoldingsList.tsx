import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { PortfolioLine } from "../usePortfolioValuation";
import { useCollectionAdjust } from "../useCollection";
import { PERSONAL_COLLECTION_TARGET, type CollectionTarget } from "../activeCollection";
import { fmtCents } from "../priceFormat";
import { HoldingsToolbar } from "./HoldingsToolbar";
import { useQuickAdd } from "./useQuickAddSearch";
import {
  DeltaValue,
  EmptyNote,
  HoldingsGroupShell,
  QuantityStepper,
  RowIdentity,
  SegmentedToggle,
  SkeletonRows,
} from "./CollectionPrimitives";
import { formatMonths } from "./SealedHero";
import {
  groupSealedHoldings,
  holdMonths,
  sealedCompsBasis,
  sealedFooterCount,
  type SealedGhostRow,
  type SealedMetaLike,
} from "./sealedMetrics";
import {
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  growthSinceAddedTitle,
  holdingGrowthPartial,
  holdingGrowthPct,
  type OwnershipMode,
} from "./collectionMetrics";

/**
 * SealedHoldingsList.tsx — module 2.9 of the sealed handoff: the sealed
 * inventory, editable in place, grouped by product line.
 *
 * Built on the pieces extracted from HoldingsList (toolbar, group shell,
 * stepper) with its own row body, because sealed's columns genuinely differ:
 * per-box unit price, the comps basis behind that price, months held, and —
 * under ALL SEALED — catalog products the collector does not own.
 *
 * Three rules that are not styling preferences:
 *
 * - **Text-first, no thumbnails.** The handoff removed the image column on
 *   purpose; do not add it back.
 * - **Zero-comp products say so** rather than showing a confident number, and
 *   an asking price is never presented as a sold price.
 * - **A ghost row's stepper is live.** Stepping up from 0 *is* the add, routed
 *   through `useQuickAdd()` so a lot row always exists — never a bare
 *   `collection_adjust_quantity()` bump, which is the divergence
 *   `collection_backfill_unlotted_lots()` exists to repair.
 */

/** Since-added growth at or above this reads as a standout. */
const TOP_GROWER_PCT = 25;

const OWNERSHIP_OPTIONS: readonly { value: OwnershipMode; label: string }[] = [
  { value: "owned", label: "Owned" },
  { value: "all", label: "All sealed" },
];

export type SealedHoldingsListProps = {
  userId: string;
  lines: readonly PortfolioLine[];
  metaByCardId: ReadonlyMap<string, SealedMetaLike>;
  ghostRows: readonly SealedGhostRow[];
  /** Total tracked sealed products, for the footer count. */
  ghostTotal: number;
  isLoading: boolean;
  ownership: OwnershipMode;
  onOwnershipChange: (next: OwnershipMode) => void;
  /** 1-based ghost page; LOAD MORE increments it. */
  page: number;
  onPageChange: (next: number) => void;
  nowMs?: number;
  /**
   * Collection every stepper/ghost-add on this list writes to (collaborative
   * binders). Defaults to the personal collection — the pre-binder behaviour.
   */
  target?: CollectionTarget;
  /**
   * `caps.canWriteCards` for that collection. Defaults true — the pre-binder
   * behaviour, and the behaviour whenever the membership list hasn't resolved
   * (see `collectionWriteGate.ts`).
   */
  canWrite?: boolean;
  /** One-phrase tooltip for the disabled controls, e.g. "Archived — read only". */
  writeBlockedReason?: string | null;
  /** Sentence stating the refusal once, above the list. */
  writeBlockedNote?: string | null;
};

export default function SealedHoldingsList({
  userId,
  lines,
  metaByCardId,
  ghostRows,
  ghostTotal,
  isLoading,
  ownership,
  onOwnershipChange,
  page,
  onPageChange,
  nowMs,
  target = PERSONAL_COLLECTION_TARGET,
  canWrite = true,
  writeBlockedReason = null,
  writeBlockedNote = null,
}: SealedHoldingsListProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const now = nowMs ?? Date.now();

  const adjust = useCollectionAdjust(userId, target);
  const quickAdd = useQuickAdd(userId, target, canWrite);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return lines;
    return lines.filter((line) => line.name.toLowerCase().includes(needle));
  }, [lines, query]);

  const filteredGhosts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return ghostRows;
    return ghostRows.filter((row) => row.name.toLowerCase().includes(needle));
  }, [ghostRows, query]);

  const groups = useMemo(
    () => groupSealedHoldings(filtered, metaByCardId, filteredGhosts, ownership),
    [filtered, metaByCardId, filteredGhosts, ownership],
  );

  const shownCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.lines.length + g.ghosts.length, 0),
    [groups],
  );

  // Under OWNED the denominator is the collection; under ALL SEALED it is the
  // tracked catalog. Every count in the region follows the toggle.
  const totalCount = ownership === "all" ? ghostTotal : lines.length;

  const adjustOwned = useCallback(
    (line: PortfolioLine, delta: 1 | -1) => {
      adjust.mutate({ cardId: line.cardId, cardType: line.cardType, delta });
    },
    [adjust],
  );

  return (
    <section className="cg-cd-holdings" aria-label="Sealed holdings">
      <HoldingsToolbar
        query={query}
        placeholder="Search sealed products…"
        searchLabel="Search sealed products"
        onQueryChange={setQuery}
      >
        <SegmentedToggle
          options={OWNERSHIP_OPTIONS}
          value={ownership}
          onChange={onOwnershipChange}
          ariaLabel="Show sealed products"
          size="sm"
        />
      </HoldingsToolbar>

      {/* Read-only collection: said once, above the inventory. */}
      {!canWrite && writeBlockedNote && (
        <p className="cg-cd-partial-error" role="status">
          {writeBlockedNote}
        </p>
      )}

      {/* A refused write must say so. `collection_add_lot()` refuses a shared
          binder (ZB030 → LOT_BINDER_UNSUPPORTED) and both hooks roll their
          optimistic update back, so without this a ghost add would simply do
          nothing visible. */}
      {(quickAdd.error || adjust.error) && (
        <p className="cg-cd-partial-error" role="alert">
          {(quickAdd.error ?? adjust.error)!.message}
        </p>
      )}

      {isLoading && lines.length === 0 ? (
        <SkeletonRows count={5} />
      ) : groups.length === 0 ? (
        <EmptyNote>
          {lines.length === 0
            ? "No sealed product in your collection yet. Search above to add one."
            : "No sealed products match that search."}
        </EmptyNote>
      ) : (
        groups.map((group) => {
          const isCollapsed = collapsed[group.key] === true;
          return (
            <HoldingsGroupShell
              key={group.key}
              name={group.name}
              meta={group.meta}
              totalLabel={fmtDollars(group.totalCents)}
              deltaCents={group.deltaCents}
              deltaLabel={group.deltaCents == null ? null : fmtDeltaDollars(group.deltaCents)}
              collapsed={isCollapsed}
              onToggle={() => setCollapsed((s) => ({ ...s, [group.key]: !isCollapsed }))}
            >
              <ul className="cg-cd-holding-rows">
                {group.lines.map((line) => (
                  <SealedRow
                    key={`${line.cardId}::${line.cardType}`}
                    line={line}
                    onAdjust={adjustOwned}
                    nowMs={now}
                    canWrite={canWrite}
                    writeBlockedReason={writeBlockedReason}
                  />
                ))}
                {group.ghosts.map((ghost) => (
                  <GhostRow
                    key={ghost.id}
                    ghost={ghost}
                    isAdding={quickAdd.isPending}
                    canWrite={canWrite}
                    writeBlockedReason={writeBlockedReason}
                    onAdd={() => quickAdd.mutate({ cardId: ghost.id, cardType: "Normal" })}
                  />
                ))}
              </ul>
            </HoldingsGroupShell>
          );
        })
      )}

      {shownCount > 0 && (
        <div className="cg-cd-holdings-foot">
          <span className="cg-cd-holdings-count">
            {sealedFooterCount(shownCount, Math.max(shownCount, totalCount), ownership)}
          </span>
          {ownership === "all" && shownCount < totalCount && (
            <button
              type="button"
              className="cg-cd-loadmore"
              onClick={() => onPageChange(page + 1)}
            >
              Load more ↓
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** One owned sealed product. No thumbnail — every sealed list is text-first. */
function SealedRow({
  line,
  onAdjust,
  nowMs,
  canWrite = true,
  writeBlockedReason = null,
}: {
  line: PortfolioLine;
  onAdjust: (line: PortfolioLine, delta: 1 | -1) => void;
  nowMs: number;
  canWrite?: boolean;
  writeBlockedReason?: string | null;
}) {
  const basis = sealedCompsBasis(line);
  const growth = holdingGrowthPct(line);
  const months = holdMonths(line.acquiredAt, nowMs);
  const topGrower = growth != null && growth >= TOP_GROWER_PCT;

  return (
    <li className="cg-cd-holding cg-cd-holding--sealed">
      <Link to={`/card/${line.cardId}`} className="cg-cd-holding-main">
        <RowIdentity
          name={line.name}
          subtitle={null}
          tag={topGrower ? "TOP GROWER" : null}
          tagTone="finish"
        />

        <span className="cg-cd-holding-unit">
          <span className="cg-cd-figure">{fmtCents(line.unitValueCents)}</span>
          <span className="cg-cd-holding-unit-label">per box</span>
        </span>

        {/* The comps basis is always visible: the price above it is only as
            good as what backs it, and a thin or asking-only market has to be
            legible without hovering anything. */}
        <span
          className={`cg-cd-sealed-basis${basis.hasComps ? "" : " is-unbacked"}`}
          title={basis.title}
        >
          {basis.label}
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
          <span className="cg-cd-holding-unit-label">
            {months == null ? "held —" : `held ${formatMonths(months)}`}
          </span>
        </span>
      </Link>

      <QuantityStepper
        quantity={line.quantity}
        label={line.name}
        onAdjust={(delta) => onAdjust(line, delta)}
        disabled={!canWrite}
        disabledTitle={writeBlockedReason ?? undefined}
      />
    </li>
  );
}

/**
 * A tracked product the collector does not own. Every owned-only figure is an
 * em-dash rather than a zero — a zero would claim a fact (no gain, no hold
 * time) about something that was never held.
 */
function GhostRow({
  ghost,
  isAdding,
  onAdd,
  canWrite = true,
  writeBlockedReason = null,
}: {
  ghost: SealedGhostRow;
  isAdding: boolean;
  onAdd: () => void;
  canWrite?: boolean;
  writeBlockedReason?: string | null;
}) {
  return (
    <li className="cg-cd-holding cg-cd-holding--sealed is-ghost">
      <Link to={`/card/${ghost.id}`} className="cg-cd-holding-main">
        <RowIdentity name={ghost.name} subtitle={null} tag="NOT OWNED" tagTone="finish" />

        <span className="cg-cd-holding-unit">
          <span className="cg-cd-figure">{fmtCents(ghost.priceCents)}</span>
          <span className="cg-cd-holding-unit-label">per box</span>
        </span>

        <span className="cg-cd-sealed-basis is-unbacked">never owned</span>

        <span className="cg-cd-holding-growth">
          <span className="cg-cd-muted">—</span>
          <span className="cg-cd-holding-unit-label">since added</span>
        </span>

        <span className="cg-cd-holding-total">
          <span className="cg-cd-figure cg-cd-muted">—</span>
          <span className="cg-cd-holding-unit-label">held —</span>
        </span>
      </Link>

      {/* Stepping up from 0 IS the add, so this stays live rather than
          rendering a separate "+ Add" affordance. */}
      <QuantityStepper
        quantity={0}
        label={ghost.name}
        disabled={!canWrite}
        disabledTitle={writeBlockedReason ?? undefined}
        onAdjust={(delta) => {
          if (delta === 1 && !isAdding && canWrite) onAdd();
        }}
      />
    </li>
  );
}
