import { useState } from "react";
import type { TcgFinish } from "./tcgFinishScope";
import { fmtCents, tcgcsvPricesForFinish, tcgPrimaryCents } from "./CardPricingPanel";
import { combineUnitValueCents } from "./usePortfolioValuation";
import { collectionKey, type CollectionQuantities, useCollectionAdjust } from "./useCollection";
import {
  type CollectionLot,
  useAddCollectionLot,
  useDeleteCollectionLot,
  useQuickAdjustLot,
  useReduceLotQuantity,
  useSetLotPrice,
  useSetLotDate,
} from "./useCollectionLots";
import { useGradedCollectionAdjust } from "./useGradedCollection";
import { MAX_LOT_PRICE_DOLLARS, parseLotPriceInput } from "./lotPriceInput";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import LotLineList, { fmtShortDate } from "./LotLineList";
import PaidFeatureLock from "./PaidFeatureLock";
import { Select } from "./ui";

/** Users own what they own — not limited to grades with price data. */
const GRADING_COMPANIES = ["PSA", "CGC", "BGS", "SGC"] as const;
const GRADE_OPTIONS = [
  "10", "9.5", "9", "8.5", "8", "7.5", "7", "6.5", "6",
  "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1",
] as const;

function CollectionHeading() {
  return (
    <div className="cd-collection-heading">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--pk-blue-700)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
      </svg>
      My Collection
    </div>
  );
}

export type MyCollectionPanelProps = {
  sessionUserId: string | undefined;
  signInHref: string;
  cardId: string;
  card: {
    tcgplayer_prices_by_finish: Record<string, unknown> | null;
    tcgplayer_price_cents: number | null;
  } | null;
  /**
   * Sealed products can't be graded (D10): the holdings show as a single
   * "Copies" section — no "Raw Cards / Graded" split, no graded add form.
   */
  isSealed?: boolean;
  collectionFinishes: string[];
  /** Per-finish sold comps, so holding values match the SQL value-at-add capture. */
  soldByFinish?: Record<string, { average_price_cents: number | null }> | undefined;
  collectionQuantities: CollectionQuantities | undefined;
  collectionAdjust: ReturnType<typeof useCollectionAdjust>;
  collectionLots: CollectionLot[] | undefined;
  addLot: ReturnType<typeof useAddCollectionLot>;
  deleteLot: ReturnType<typeof useDeleteCollectionLot>;
  quickAdjustLot: ReturnType<typeof useQuickAdjustLot>;
  reduceLot: ReturnType<typeof useReduceLotQuantity>;
  setLotPrice: ReturnType<typeof useSetLotPrice>;
  setLotDate: ReturnType<typeof useSetLotDate>;
  ownedGraded: { company: string; grade: string; quantity: number }[];
  gradedAdjust: ReturnType<typeof useGradedCollectionAdjust>;
  /**
   * Collaborative-binder write posture for the ACTIVE collection, from
   * `useCollectionCapabilities` via `collectionWriteGate()` on CardDetailPage.
   * Both default true — the pre-binder behaviour, and the behaviour whenever
   * the membership list hasn't resolved (see collectionWriteGate.ts: an
   * unresolved collection must never disable the personal collection's
   * controls).
   */
  canWriteCards?: boolean;
  canWriteLots?: boolean;
  /** One phrase for the disabled controls' tooltip, e.g. "Archived — read only". */
  writeBlockedReason?: string | null;
  /** A sentence stating the refusal once, above the controls. */
  writeBlockedNote?: string | null;
};

/**
 * "My Collection" left-sidebar panel: logged-out sign-in CTA, P&L block, the
 * collapsible add section, the non-graded ("Holo") add row + owned lines, and
 * the graded add row + owned lines. Owns all of the add-form local state that
 * previously lived on CardDetailPage.
 */
export default function MyCollectionPanel({
  sessionUserId,
  signInHref,
  cardId,
  card,
  isSealed = false,
  collectionFinishes,
  soldByFinish,
  collectionQuantities,
  collectionAdjust,
  collectionLots,
  addLot,
  deleteLot,
  quickAdjustLot,
  reduceLot,
  setLotPrice,
  setLotDate,
  ownedGraded,
  gradedAdjust,
  canWriteCards = true,
  canWriteLots = true,
  writeBlockedReason = null,
  writeBlockedNote = null,
}: MyCollectionPanelProps) {
  const [showAddSection, setShowAddSection] = useState(false);
  const [rawAddDetailsOpen, setRawAddDetailsOpen] = useState<Record<string, boolean>>({});
  const [rawAddPrice, setRawAddPrice] = useState<Record<string, string>>({});
  const [rawAddDate, setRawAddDate] = useState<Record<string, string>>({});
  const [rawAddError, setRawAddError] = useState<Record<string, string | null>>({});
  const [showAddGradedForm, setShowAddGradedForm] = useState(false);
  const [gradedAddCompany, setGradedAddCompany] = useState("PSA");
  const [gradedAddGrade, setGradedAddGrade] = useState("10");
  const [gradedAddPrice, setGradedAddPrice] = useState("");
  const [gradedAddDate, setGradedAddDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [gradedAddError, setGradedAddError] = useState<string | null>(null);

  if (collectionFinishes.length === 0) return null;

  if (!sessionUserId) {
    return (
      <div className="cd-collection-panel">
        <CollectionHeading />
        <PaidFeatureLock
          message="Track your collection — how many you own, what you paid, and your gain/loss."
          sessionUserId={sessionUserId}
          signInHref={signInHref}
          requiresPaidTier={false}
        />
      </div>
    );
  }

  const lots = collectionLots ?? [];
  const rawLots = lots.filter((l) => l.grading_company == null);
  /** The add section can only be open on a collection that accepts writes. */
  const addSectionOpen = showAddSection && canWriteCards;

  /** Today's TCGplayer unit price for a finish — the same figure the P&L block
   *  below sums, reused per lot row to express change since it was added. */
  /**
   * Today's unit value for a finish, on the SAME basis the DB captured
   * `market_value_at_add_cents` with: `card_market_value_cents()` is
   * `greatest(tcg_primary, sold_average)`, i.e. combineUnitValueCents. Reading
   * TCG alone here made a lot added seconds ago report a change — a card whose
   * sold comp sits above TCG was captured at the sold value and then measured
   * against the lower TCG one (Lugia 149/147: captured $2166 sold, displayed
   * $1400 TCG, "-35% since added" on a brand-new lot).
   *
   * Uncapped `combineUnitValueCents`, not the portfolio's asking-capped
   * `blendUnitValueCents`: the cap targets the portfolio TOTAL only, and the
   * per-card surfaces (catalog tiles, this panel) plus the SQL capture are all
   * on the uncapped blend.
   */
  const finishUnitCents = (finish: string): number | null => {
    const tcgRaw = card?.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
    const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, finish as TcgFinish);
    const tcgCents = tcgPrimaryCents(tcgDetail) ?? card?.tcgplayer_price_cents ?? null;
    const soldCents = soldByFinish?.[finish]?.average_price_cents ?? null;
    return combineUnitValueCents(tcgCents, soldCents);
  };

  return (
    <div className="cd-collection-panel">
      <CollectionHeading />

      {/* Stated ONCE, at the top, rather than repeated on every disabled
          control: the whole panel is read-only, and the reason is a property
          of the collection, not of any one button. */}
      {!canWriteCards && writeBlockedNote && (
        <p className="text-muted text-sm cd-empty-collection-note" role="status">
          {writeBlockedNote}
        </p>
      )}

      {/* P&L block — 3-column grid, shown when ≥1 priced raw lot exists.
          Graded cost basis pairs with graded values on /collection, not
          with the finish-level TCG prices here. */}
      {(() => {
        if (!rawLots.some((l) => l.price_cents != null)) return null;
        const costBasisCents = rawLots.reduce((s, l) => s + (l.price_cents ?? 0) * l.quantity, 0);
        const mktValueCents = collectionFinishes.reduce((s, finish) => {
          const finishLots = rawLots.filter((l) => l.card_type === finish);
          const qty = finishLots.reduce((s2, l) => s2 + l.quantity, 0);
          if (qty === 0) return s;
          const cents = finishUnitCents(finish);
          return cents != null ? s + cents * qty : s;
        }, 0);
        const plCents = mktValueCents - costBasisCents;
        const plPct = costBasisCents > 0 ? (plCents / costBasisCents) * 100 : null;
        const plPositive = plCents >= 0;
        return (
          <div className="cd-pl-block">
            <div className="cd-pl-col">
              <span className="cd-pl-col-label">Cost Basis</span>
              <span className="cd-pl-col-value">{fmtCents(costBasisCents)}</span>
            </div>
            <div className="cd-pl-col">
              <span className="cd-pl-col-label">Mkt Value</span>
              <span className="cd-pl-col-value cd-pl-col-value--mkt">
                {mktValueCents > 0 ? fmtCents(mktValueCents) : "—"}
              </span>
            </div>
            <div className="cd-pl-col">
              <span className="cd-pl-col-label">Profit/Loss</span>
              {mktValueCents > 0 && plPct != null ? (
                <span className={`cd-pl-col-value cd-pl-col-value--${plPositive ? "up" : "down"}`}>
                  {plPositive ? "+" : ""}{plPct.toFixed(1)}%
                </span>
              ) : (
                <span className="cd-pl-col-value">—</span>
              )}
            </div>
          </div>
        );
      })()}

      {/* Add controls collapsed behind one toggle by default — owned lines
          below stay visible either way. Hidden outright on a read-only
          collection: the toggle's only job is to reveal add controls that
          cannot be used, and `addSectionOpen` below keeps an already-expanded
          section from surviving a switch to an archived binder. */}
      {canWriteCards && (
        <button
          type="button"
          className="cd-lot-add-btn cd-add-section-toggle"
          aria-expanded={showAddSection}
          onClick={() => setShowAddSection((v) => !v)}
        >
          {showAddSection ? "− Hide add section" : "+ Add to collection"}
        </button>
      )}

      <div className="cd-collection-subsection">
        {/* Neutral label (was hardcoded "Holo", which read wrong for a card
            whose active finishes are Normal/Reverse-Holo-only) — the finish
            name already appears on each add/owned row's own header. Sealed
            products use "Copies": they can't be graded, so there is no
            Raw-vs-Graded split to distinguish here (D10). */}
        <div className="cd-collection-subheading cd-collection-subheading--first">
          {isSealed ? "Copies" : "Raw Cards"}
        </div>
        {addSectionOpen && (
          <ul className="cd-collection-add-list">
            {collectionFinishes.map((finish) => (
              <li key={finish} className="cd-collection-row cd-collection-row--raw-add">
                <button
                  type="button"
                  className="cd-graded-details-toggle"
                  aria-expanded={!!rawAddDetailsOpen[finish]}
                  onClick={() =>
                    setRawAddDetailsOpen((prev) => ({ ...prev, [finish]: !prev[finish] }))
                  }
                >
                  {rawAddDetailsOpen[finish] ? "− Hide price & date" : "+ Add price & date (optional)"}
                </button>
                {rawAddDetailsOpen[finish] && (
                  <div className="cd-graded-add-details">
                    <input
                      type="number"
                      className="cd-lot-input cd-lot-input--price"
                      value={rawAddPrice[finish] ?? ""}
                      min={0}
                      max={MAX_LOT_PRICE_DOLLARS}
                      step="0.01"
                      onChange={(e) => setRawAddPrice((prev) => ({ ...prev, [finish]: e.target.value }))}
                      aria-label={`Price paid for ${finish} (optional)`}
                      placeholder="Price (opt.)"
                    />
                    <input
                      type="date"
                      className="cd-lot-input cd-lot-input--date"
                      value={rawAddDate[finish] ?? new Date().toISOString().slice(0, 10)}
                      onChange={(e) => setRawAddDate((prev) => ({ ...prev, [finish]: e.target.value }))}
                      aria-label={`Date acquired for ${finish}`}
                    />
                  </div>
                )}
                <CollectionQuantityStepper
                  quantity={collectionQuantities?.[collectionKey(cardId, finish)] ?? 0}
                  finishLabel={finish}
                  disabled={quickAdjustLot.isPending || addLot.isPending || !canWriteCards}
                  disabledTitle={writeBlockedReason ?? undefined}
                  hideStepperDropdown
                  /* When the price & date fields are open this button IS the
                     submit for that entry, so label it as one — "Quick Add"
                     alone didn't read as a save (mobile report 2026-08-30),
                     mirroring the graded flow's explicit "Save Graded Card". */
                  quickAddLabel={rawAddDetailsOpen[finish] ? "Add card" : "Quick Add"}
                  onAdjust={(delta) => {
                    const parsed = parseLotPriceInput(rawAddPrice[finish] ?? "");
                    const resetAfterSave = () => {
                      setRawAddDetailsOpen((prev) => ({ ...prev, [finish]: false }));
                      setRawAddPrice((prev) => ({ ...prev, [finish]: "" }));
                      setRawAddDate((prev) => ({ ...prev, [finish]: new Date().toISOString().slice(0, 10) }));
                      setRawAddError((prev) => ({ ...prev, [finish]: null }));
                    };
                    if ("empty" in parsed) {
                      // No price logged — same unpriced-lot-today mechanism
                      // as before, so this add is still a visible,
                      // deletable line item.
                      setRawAddError((prev) => ({ ...prev, [finish]: null }));
                      quickAdjustLot.mutate({ cardId, cardType: finish, delta });
                      return;
                    }
                    if ("error" in parsed) {
                      setRawAddError((prev) => ({ ...prev, [finish]: parsed.error }));
                      return;
                    }
                    setRawAddError((prev) => ({ ...prev, [finish]: null }));
                    addLot.mutate(
                      {
                        card_type: finish,
                        quantity: delta,
                        price_cents: parsed.cents,
                        acquired_at: rawAddDate[finish] || new Date().toISOString().slice(0, 10),
                      },
                      {
                        onSuccess: resetAfterSave,
                        onError: (err) =>
                          setRawAddError((prev) => ({
                            ...prev,
                            [finish]: err instanceof Error ? err.message : "Failed to save. Try again.",
                          })),
                      },
                    );
                  }}
                />
                {rawAddError[finish] && <span className="cd-lot-error">{rawAddError[finish]}</span>}
              </li>
            ))}
          </ul>
        )}
        {(() => {
          const ownedFinishes = collectionFinishes.filter((finish) => {
            const qty = collectionQuantities?.[collectionKey(cardId, finish)] ?? 0;
            const hasLots = rawLots.some((l) => l.card_type === finish);
            return qty > 0 || hasLots;
          });
          if (ownedFinishes.length === 0 && ownedGraded.length === 0) {
            return <p className="text-muted text-sm cd-empty-collection-note">Nothing owned yet — add above.</p>;
          }
          if (ownedFinishes.length === 0) return null;
          return (
            <ul className="cd-collection-list">
              {ownedFinishes.map((finish) => {
                const finishLots = rawLots.filter((l) => l.card_type === finish);
                const qty = collectionQuantities?.[collectionKey(cardId, finish)] ?? 0;
                const loggedQty = finishLots.reduce((s, l) => s + l.quantity, 0);
                const unloggedQty = Math.max(0, qty - loggedQty);
                return (
                  <li key={finish} className="cd-collection-row cd-collection-row--lots">
                    <div className="cd-lot-finish-header">
                      <span className="cd-owned-qty tabular-nums">{qty} owned</span>
                    </div>
                    <LotLineList
                      lots={finishLots}
                      unloggedQty={unloggedQty}
                      readOnly={!canWriteLots}
                      readOnlyReason={writeBlockedReason ?? undefined}
                      showAvgPaid
                      currentUnitCents={finishUnitCents(finish)}
                      itemLabel={(lot) => `${finish} added ${fmtShortDate(lot.acquired_at)}`}
                      unloggedItemLabel={`${finish} (no purchase details)`}
                      onSetPrice={(lotId, priceCents) => setLotPrice.mutate({ id: lotId, priceCents })}
                      onSetDate={(lotId, acquiredAt) => setLotDate.mutate({ id: lotId, acquiredAt })}
                      onReduceLot={(lotId, amount) => reduceLot.mutate({ id: lotId, amount })}
                      onDeleteAllLot={(lotId, quantity) => reduceLot.mutate({ id: lotId, amount: quantity })}
                      onDeletePricedLot={(lotId) => deleteLot.mutate({ id: lotId })}
                      onReduceUnlogged={(amount) => collectionAdjust.mutate({ cardId, cardType: finish, delta: -amount })}
                      onDeleteAllUnlogged={() => collectionAdjust.mutate({ cardId, cardType: finish, delta: -unloggedQty })}
                    />
                  </li>
                );
              })}
            </ul>
          );
        })()}
      </div>

      {!isSealed && (
      <div className="cd-collection-subsection">
        <div className="cd-collection-subheading">Graded</div>
        {/* Graded writes work in a shared binder (quantity-only, via
            binder_graded_adjust_quantity — 20261117000000). A priced graded
            add there still fails with LOT_BINDER_UNSUPPORTED, same as raw;
            any refusal is surfaced below via gradedAdjust.error. */}
        {/* A refused/failed graded quantity change rolls its optimistic update
            back, so without this the count would snap back unexplained. */}
        {gradedAdjust.error && (
          <p className="cd-lot-error" role="alert">
            {gradedAdjust.error.message}
          </p>
        )}
        {addSectionOpen && (
          <>
            <div className="cd-graded-add-selects">
              <Select
                className="cd-lot-input"
                value={gradedAddCompany}
                onChange={(e) => setGradedAddCompany(e.target.value)}
                aria-label="Grading company"
              >
                {GRADING_COMPANIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Select
                className="cd-lot-input"
                value={gradedAddGrade}
                onChange={(e) => setGradedAddGrade(e.target.value)}
                aria-label="Grade"
              >
                {GRADE_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
              </Select>
            </div>
            <button
              type="button"
              className="cd-graded-details-toggle"
              aria-expanded={showAddGradedForm}
              onClick={() => setShowAddGradedForm((v) => !v)}
            >
              {showAddGradedForm ? "− Hide price & date" : "+ Add price & date (optional)"}
            </button>
            {showAddGradedForm && (
              <div className="cd-graded-add-details">
                <input
                  type="number"
                  className="cd-lot-input cd-lot-input--price"
                  value={gradedAddPrice}
                  min={0}
                  max={MAX_LOT_PRICE_DOLLARS}
                  step="0.01"
                  onChange={(e) => setGradedAddPrice(e.target.value)}
                  aria-label="Price paid (optional)"
                  placeholder="Price (opt.)"
                />
                <input
                  type="date"
                  className="cd-lot-input cd-lot-input--date"
                  value={gradedAddDate}
                  onChange={(e) => setGradedAddDate(e.target.value)}
                  aria-label="Date acquired"
                />
              </div>
            )}
            <button
              type="button"
              className="collection-stepper-quickadd-btn cd-graded-save-btn"
              disabled={quickAdjustLot.isPending || addLot.isPending || !canWriteCards}
              title={!canWriteCards ? (writeBlockedReason ?? undefined) : undefined}
              onClick={() => {
                const resetAfterSave = () => {
                  setShowAddGradedForm(false);
                  setGradedAddPrice("");
                  setGradedAddDate(new Date().toISOString().slice(0, 10));
                  setGradedAddError(null);
                };
                const onError = (err: unknown) =>
                  setGradedAddError(err instanceof Error ? err.message : "Failed to save. Try again.");
                const parsed = parseLotPriceInput(gradedAddPrice);
                if ("empty" in parsed) {
                  // No price logged — quantity-only, via the same
                  // unpriced-lot-today mechanism as the raw finish steppers.
                  setGradedAddError(null);
                  quickAdjustLot.mutate(
                    {
                      cardId,
                      cardType: "Normal",
                      delta: 1,
                      gradingCompany: gradedAddCompany,
                      grade: gradedAddGrade,
                    },
                    { onSuccess: resetAfterSave, onError },
                  );
                  return;
                }
                if ("error" in parsed) {
                  setGradedAddError(parsed.error);
                  return;
                }
                setGradedAddError(null);
                // A priced add is a lot (cost-basis row) — addLot's
                // grading_company/grade path bumps the graded holding via
                // graded_collection_adjust_quantity in the same transaction
                // as the lot insert.
                addLot.mutate(
                  {
                    card_type: "Normal",
                    quantity: 1,
                    price_cents: parsed.cents,
                    acquired_at: gradedAddDate,
                    grading_company: gradedAddCompany,
                    grade: gradedAddGrade,
                  },
                  { onSuccess: resetAfterSave, onError },
                );
              }}
            >
              Save Graded Card
            </button>
            {/* Block-level <p>, not the inline <span> the raw rows use: this
                section is not a flex row, so .cd-lot-error's flex-basis does
                nothing here and an inline span wrapped beside the button. */}
            {gradedAddError && (
              <p className="cd-lot-error" role="alert">
                {gradedAddError}
              </p>
            )}
          </>
        )}
        {ownedGraded.length > 0 && (
          <ul className="cd-collection-list">
            {ownedGraded.map(({ company, grade, quantity }) => {
              const holdingLots = lots.filter((l) => l.grading_company === company && l.grade === grade);
              const loggedQty = holdingLots.reduce((s, l) => s + l.quantity, 0);
              const unloggedQty = Math.max(0, quantity - loggedQty);
              return (
                <li
                  key={`${company}-${grade}`}
                  className="cd-collection-row cd-collection-row--lots cd-graded-holding-row"
                >
                  <div className="cd-lot-finish-header">
                    <span className={`cd-grader-badge cd-grader-badge--${company.toLowerCase()}`}>{company}</span>
                    <span className="tabular-nums">{grade}</span>
                    <span className="cd-owned-qty tabular-nums">{quantity} owned</span>
                  </div>
                  <LotLineList
                    lots={holdingLots}
                    unloggedQty={unloggedQty}
                    readOnly={!canWriteLots}
                    readOnlyReason={writeBlockedReason ?? undefined}
                    itemLabel={(lot) => `${company} ${grade} added ${fmtShortDate(lot.acquired_at)}`}
                    unloggedItemLabel={`${company} ${grade} (no purchase details)`}
                    onSetPrice={(lotId, priceCents) => setLotPrice.mutate({ id: lotId, priceCents })}
                    onSetDate={(lotId, acquiredAt) => setLotDate.mutate({ id: lotId, acquiredAt })}
                    onReduceLot={(lotId, amount) => reduceLot.mutate({ id: lotId, amount })}
                    onDeleteAllLot={(lotId, lotQuantity) => reduceLot.mutate({ id: lotId, amount: lotQuantity })}
                    onDeletePricedLot={(lotId) => deleteLot.mutate({ id: lotId })}
                    onReduceUnlogged={(amount) => gradedAdjust.mutate({ cardId, company, grade, delta: -amount })}
                    onDeleteAllUnlogged={() => gradedAdjust.mutate({ cardId, company, grade, delta: -unloggedQty })}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>
      )}
    </div>
  );
}
