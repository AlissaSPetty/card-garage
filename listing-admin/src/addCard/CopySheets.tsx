import { useState } from "react";
import type { CollectionLot } from "../useCollectionLots";
import { parseLotPriceInput } from "../lotPriceInput";
import { Btn, ConfirmSheet } from "../ui";
import { CountRow, FormSheet, PaidFields, useSaving } from "./AddSheets";
import { copyLabel, dayToSave, fmtDay, fmtPaid, localToday, lotKind } from "./copies";

/** One saved row, or copies that are only a count (`lot` null). */
export type SavedCopies = { label: string; quantity: number; lot: CollectionLot | null };

export type CopyChanges = {
  /** Difference in count: +2, -1, 0. */
  delta: number;
  priceCents?: number;
  day?: string;
};

/** Fixing a saved copy: how many, price and date. Counts only when `lot` is null. */
export function EditCopySheet({
  name,
  copies,
  onSave,
  onRemove,
  onClose,
}: {
  name: string;
  copies: SavedCopies;
  onSave: (changes: CopyChanges) => Promise<void>;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { lot } = copies;
  const startPrice = lot?.price_cents == null ? "" : (lot.price_cents / 100).toFixed(2);
  const startDay = lot?.acquired_at.slice(0, 10) ?? localToday();
  const [quantity, setQuantity] = useState(copies.quantity);
  const [price, setPrice] = useState(startPrice);
  const [day, setDay] = useState(startDay);
  const [priceError, setPriceError] = useState<string | null>(null);
  const { busy, error, run } = useSaving();

  const save = () => {
    const parsed = parseLotPriceInput(price);
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    if ("empty" in parsed && startPrice !== "") {
      setPriceError("A saved price can be changed, not cleared.");
      return;
    }
    setPriceError(null);
    void run(() =>
      onSave({
        delta: quantity - copies.quantity,
        priceCents: "cents" in parsed && parsed.cents !== lot?.price_cents ? parsed.cents : undefined,
        day: day && day !== startDay ? dayToSave(day) : undefined,
      }),
    );
  };

  return (
    <FormSheet
      title={copies.quantity > 1 ? "Edit these copies" : "Edit this copy"}
      sub={`${name}, ${copies.label}`}
      busy={busy}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <CountRow label={name} value={quantity} onChange={setQuantity} />
      {lot && (
        <PaidFields
          priceLabel="Price each"
          price={price}
          onPrice={setPrice}
          day={day}
          onDay={setDay}
          error={priceError}
        />
      )}
      <Btn type="submit" block busy={busy}>
        {busy ? "Saving…" : "Save"}
      </Btn>
      <Btn variant="danger-quiet" block disabled={busy} onClick={onRemove}>
        {copies.quantity > 1 ? `Remove all ${copies.quantity}` : "Remove this copy"}
      </Btn>
    </FormSheet>
  );
}

/** "Mewtwo, Normal, bought Mar 3, 2025 for $60. You'll have 1 Normal left." */
export function removeSentence(name: string, lot: CollectionLot | null, label: string, left: number): string {
  const how =
    lot?.price_cents != null
      ? `, bought ${fmtDay(lot.acquired_at)} for ${fmtPaid(lot.price_cents)}`
      : "";
  return `${name}, ${label}${how}. You’ll have ${left === 0 ? `no ${label} copies` : `${left} ${label}`} left.`;
}

export function RemoveCopySheet({
  name,
  lot,
  label = lot ? copyLabel(lotKind(lot)) : "",
  amount,
  owned,
  onRemove,
  onClose,
}: {
  name: string;
  lot: CollectionLot | null;
  label?: string;
  /** How many go. */
  amount: number;
  /** How many of this version they have now. */
  owned: number;
  onRemove: () => Promise<void>;
  onClose: () => void;
}) {
  const { busy, error, run } = useSaving();
  return (
    <ConfirmSheet
      open
      title={amount > 1 ? `Remove these ${amount} copies?` : "Remove this copy?"}
      body={removeSentence(name, lot, label, Math.max(0, owned - amount))}
      confirmLabel={amount > 1 ? "Remove them" : "Remove it"}
      busyLabel="Removing…"
      cancelLabel={amount > 1 ? "Keep them" : "Keep it"}
      danger
      busy={busy}
      error={error}
      onConfirm={() => void run(onRemove)}
      onClose={onClose}
    />
  );
}
