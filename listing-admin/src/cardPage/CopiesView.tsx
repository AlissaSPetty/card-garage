import { useState } from "react";
import { copyLabel, fmtDay, fmtPaid, isGraded, lotKind, type CopyKind } from "../addCard/copies";
import { EditCopySheet, RemoveCopySheet, type CopyChanges } from "../addCard/CopySheets";
import { useAddCard } from "../addCard";
import { isBackfilledValueAtAdd } from "../lotValueAtAdd";
import { setPath } from "../setPath";
import { useToast } from "../toast";
import { Btn, EmptyState, formatMoney, Note, Page, SectionHead } from "../ui";
import { useCollectionAdjust } from "../useCollection";
import {
  useAddCollectionLot,
  useDeleteCollectionLot,
  useReduceLotQuantity,
  useSetLotDate,
  useSetLotPrice,
  type CollectionLot,
} from "../useCollectionLots";
import { useGradedCollectionAdjust } from "../useGradedCollection";
import { CardArtBlock, HeroFrame } from "./CardHero";
import type { CardView } from "./cardView";
import { lotChangePct, price, unsavedCount } from "./model";
import { Percent } from "./Sections";

type Line = { key: string; kind: CopyKind; quantity: number; lot: CollectionLot | null };

function lotStory(lot: CollectionLot | null): string {
  if (!lot) return "No details saved";
  if (lot.price_cents != null) return `Bought ${fmtDay(lot.acquired_at)} for ${fmtPaid(lot.price_cents)}${lot.quantity > 1 ? " each" : ""}`;
  const worth = lot.market_value_at_add_cents;
  const added = `Added ${fmtDay(lot.acquired_at)}`;
  // Measured later than the day it was added, it isn't what it was worth then.
  return worth == null || isBackfilledValueAtAdd(lot) ? added : `${added}. Worth ${price(worth)} then`;
}

export function CopiesView({ view }: { view: CardView }) {
  const { card, name, setName, finishes, lots, owned, ownedRaw, ownedGraded, unitCents, active, cardGate, lotGate, sealed } =
    view;
  const userId = view.session?.user?.id;
  const { openDetails } = useAddCard();
  const { addToast } = useToast();
  const addLot = useAddCollectionLot(userId, card.id, active);
  const deleteLot = useDeleteCollectionLot(userId, card.id, active);
  const reduceLot = useReduceLotQuantity(userId, card.id, active);
  const setPrice = useSetLotPrice(userId, card.id, active);
  const setDate = useSetLotDate(userId, card.id, active);
  const adjust = useCollectionAdjust(userId, active);
  const adjustGraded = useGradedCollectionAdjust(userId, active);
  const [editing, setEditing] = useState<{ line: Line; removing: boolean } | null>(null);
  const close = () => setEditing(null);

  const kinds: CopyKind[] = [...finishes.map((finish) => ({ finish })), ...ownedGraded.map(({ company, grade }) => ({ company, grade }))];
  const ownedOf = (kind: CopyKind) =>
    isGraded(kind)
      ? (ownedGraded.find((g) => g.company === kind.company && g.grade === kind.grade)?.quantity ?? 0)
      : ownedRaw(kind.finish);
  const lines: Line[] = kinds.flatMap((kind) => {
    // Another binder only keeps counts. Cards copied into it can bring saved rows
    // along, and the database takes those out of My Collection's count instead.
    const saved = active.isPersonal ? lots : [];
    const mine = saved.filter((l) => copyLabel(lotKind(l)) === copyLabel(kind));
    const extra = unsavedCount(saved, kind, ownedOf(kind));
    return [
      ...mine.map((lot) => ({ key: lot.id, kind, quantity: lot.quantity, lot })),
      ...(extra > 0 ? [{ key: copyLabel(kind), kind, quantity: extra, lot: null }] : []),
    ];
  });

  const worth = kinds.reduce<number | null>((sum, kind) => {
    const n = ownedOf(kind);
    const each = unitCents(kind);
    return n === 0 || sum == null ? sum : each == null ? null : sum + each * n;
  }, 0);
  const paidFor = finishes.flatMap((finish) => {
    const priced = lots.filter((l) => l.grading_company == null && l.card_type === finish && l.price_cents != null);
    const n = priced.reduce((s, l) => s + l.quantity, 0);
    if (n === 0) return [];
    const each = Math.round(priced.reduce((s, l) => s + l.price_cents! * l.quantity, 0) / n);
    return [sealed ? price(each) : `${price(each)} on average for ${finish}`];
  });

  const changeCount = (kind: CopyKind, delta: number) =>
    isGraded(kind)
      ? adjustGraded.mutateAsync({ cardId: card.id, ...kind, delta })
      : adjust.mutateAsync({ cardId: card.id, cardType: kind.finish, delta });

  const save = async ({ line }: { line: Line }, { delta, priceCents, day }: CopyChanges) => {
    const { lot, kind } = line;
    if (!lot) {
      if (delta !== 0) await changeCount(kind, delta);
    } else {
      if (priceCents != null) await setPrice.mutateAsync({ id: lot.id, priceCents });
      if (day) await setDate.mutateAsync({ id: lot.id, acquiredAt: day });
      if (delta < 0) await reduceLot.mutateAsync({ id: lot.id, amount: -delta });
      if (delta > 0) {
        await addLot.mutateAsync({
          card_type: lot.card_type,
          quantity: delta,
          price_cents: priceCents ?? lot.price_cents,
          acquired_at: day ?? lot.acquired_at.slice(0, 10),
          ...(isGraded(kind) ? { grading_company: kind.company, grade: kind.grade } : {}),
        });
      }
    }
    close();
    addToast("Saved");
  };

  const remove = async (line: Line) => {
    if (line.lot) await deleteLot.mutateAsync({ id: line.lot.id });
    else await changeCount(line.kind, -line.quantity);
    close();
    addToast(`${name}, ${copyLabel(line.kind)}, removed`);
  };

  return (
    <Page
      className="cp-page"
      hero={
        <HeroFrame
          view={view}
          art={<CardArtBlock view={view} icons />}
          crumbs={[
            ...(card.card_set && setName ? [{ label: setName, to: setPath(card.card_set, card.series) }] : []),
            { label: name, to: `/card/${card.id}` },
          ]}
        />
      }
    >
      <SectionHead
        title="Your copies"
        right={owned > 0 && `${owned}${worth != null && worth > 0 ? `, worth ${formatMoney(worth)}` : ""}`}
        sub={active.isPersonal && paidFor.length > 0 ? `You paid ${paidFor.join(", ")}` : undefined}
      />
      {cardGate.blocked && cardGate.note && <Note>{cardGate.note}</Note>}
      {lines.length === 0 ? (
        <EmptyState
          title="None yet"
          action={!cardGate.blocked && <Btn onClick={() => openDetails(card)}>Add one</Btn>}
        >
          {active.isPersonal ? "Copies you add show up here, with what you paid." : "Copies you add to this binder show up here."}
        </EmptyState>
      ) : (
        <ul className="cp-copies">
          {lines.map((line) => {
            const each = unitCents(line.kind);
            const pct = line.lot ? lotChangePct(line.lot, each) : null;
            const editable = line.lot ? !lotGate.blocked : !cardGate.blocked;
            const label = copyLabel(line.kind);
            return (
              <li key={line.key} className="cx-row cp-copy">
                <span className="cx-row-main">
                  <span className="cx-row-title">
                    {isGraded(line.kind) ? <span className="cp-grade">{label}</span> : sealed ? name : label}
                    {line.quantity > 1 && ` ×${line.quantity}`}
                  </span>
                  <span className="cx-row-sub">{active.isPersonal ? lotStory(line.lot) : "In this binder"}</span>
                  {editable && (
                    <button
                      type="button"
                      className="cx-link cp-tap"
                      aria-label={`Edit ${label}, ${lotStory(line.lot)}`}
                      onClick={() => setEditing({ line, removing: false })}
                    >
                      {line.lot && line.lot.price_cents == null ? "Add what you paid" : "Edit"}
                    </button>
                  )}
                </span>
                <span className="cx-row-right">
                  <span className="cx-row-title">
                    {each == null ? "No price yet" : line.quantity > 1 ? `${price(each)} each` : price(each)}
                  </span>
                  {pct != null && (
                    <span className="cx-row-sub">
                      <Percent value={pct} />
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {!active.isPersonal && <Note>To save what you paid, switch to My Collection.</Note>}
      {editing && !editing.removing && (
        <EditCopySheet
          name={name}
          copies={{ label: copyLabel(editing.line.kind), quantity: editing.line.quantity, lot: editing.line.lot }}
          onSave={(changes) => save(editing, changes)}
          onRemove={() => setEditing({ ...editing, removing: true })}
          onClose={close}
        />
      )}
      {editing?.removing && (
        <RemoveCopySheet
          name={name}
          lot={editing.line.lot}
          label={copyLabel(editing.line.kind)}
          amount={editing.line.quantity}
          owned={ownedOf(editing.line.kind)}
          onRemove={() => remove(editing.line)}
          onClose={close}
        />
      )}
    </Page>
  );
}
