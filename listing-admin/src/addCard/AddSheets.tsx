import { useState, type FormEvent, type ReactNode } from "react";
import { stripSetCodePrefix, stripTrailingCardNumber } from "../catalogTile";
import { parseLotPriceInput } from "../lotPriceInput";
import { fmtCents } from "../priceFormat";
import { collectionStepperFinishes, primaryPriceCentsForFinish } from "../tcgFinishScope";
import { Btn, Chip, ChipRow, Field, Segmented, Sheet, Stepper } from "../ui";
import type { AddCardTarget } from "./AddCardProvider";
import { dayToSave, localToday, type CopyKind } from "./copies";
import "./addCard.css";

export const GRADING_COMPANIES = ["PSA", "CGC", "BGS", "SGC"] as const;
/** People own what they own, so every grade is offered, priced or not. */
const TOP_GRADES = ["10", "9.5", "9", "8.5", "8", "7.5", "7"];
const LOWER_GRADES = ["6.5", "6", "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1"];

/** What gets saved. `paid` is null where prices can't be saved (another binder). */
export type NewCopies = {
  kind: CopyKind;
  quantity: number;
  paid: { cents: number | null; day: string } | null;
};

export function cardTitle(card: Pick<AddCardTarget, "name" | "card_number">): string {
  return stripTrailingCardNumber(card.name, card.card_number);
}

export function cardPlace(card: Pick<AddCardTarget, "card_set" | "card_number">): string {
  return [card.card_set && stripSetCodePrefix(card.card_set), card.card_number?.trim()]
    .filter(Boolean)
    .join(", ");
}

function saveError(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "That didn’t save. Try again.";
}

/** Runs a save, keeping the sheet open with the reason when it fails. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (save: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await save();
    } catch (e) {
      setError(saveError(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** "Price each" and "Date", side by side. */
export function PaidFields({
  priceLabel,
  price,
  onPrice,
  day,
  onDay,
  error,
}: {
  priceLabel: string;
  price: string;
  onPrice: (v: string) => void;
  day: string;
  onDay: (v: string) => void;
  error?: string | null;
}) {
  return (
    <fieldset className="cp-paid">
      <legend>
        What you paid <span className="cx-field-opt">(optional)</span>
      </legend>
      <div className="cp-paid-row">
        <Field
          label={priceLabel}
          prefix="$"
          inputMode="decimal"
          autoComplete="off"
          value={price}
          aria-invalid={error != null || undefined}
          onChange={(e) => onPrice(e.target.value)}
        />
        <Field
          label="Date"
          type="date"
          max={localToday()}
          value={day}
          onChange={(e) => onDay(e.target.value)}
        />
      </div>
      {error && (
        <p className="cx-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** "How many  − 1 +" */
export function CountRow({
  value,
  onChange,
  label,
  min = 1,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  min?: number;
}) {
  return (
    <div className="cp-count">
      <span>How many</span>
      <Stepper label={label} value={value} min={min} max={999} onChange={onChange} />
    </div>
  );
}

/** "Which Mewtwo?": one stepper per version, with its price. */
export function VersionSheet({
  card,
  quantityOf,
  onAdd,
  onRemove,
  onDetails,
  onGraded,
  onClose,
}: {
  card: AddCardTarget;
  quantityOf: (finish: string) => number;
  onAdd: (finish: string) => void;
  onRemove: (finish: string) => void;
  /** Left out where prices can't be saved. */
  onDetails?: () => void;
  onGraded: () => void;
  onClose: () => void;
}) {
  const name = cardTitle(card);
  return (
    <Sheet open onClose={onClose} title={`Which ${name}?`} sub={cardPlace(card) || undefined}>
      <div className="cp-versions">
        {collectionStepperFinishes(card).map((finish) => (
          <div key={finish} className="cx-row">
            <span className="cx-row-main">
              <span className="cx-row-title">{finish}</span>
              <span className="cx-row-sub">{fmtPrice(primaryPriceCentsForFinish(card, finish))}</span>
            </span>
            <Stepper
              label={`${name}, ${finish}`}
              value={quantityOf(finish)}
              onChange={(n) => (n > quantityOf(finish) ? onAdd(finish) : onRemove(finish))}
            />
          </div>
        ))}
      </div>
      <div className="cp-sheet-links">
        <button type="button" className="cx-link" onClick={onGraded}>
          Add a graded one
        </button>
        {onDetails && (
          <button type="button" className="cx-link" onClick={onDetails}>
            Add what you paid
          </button>
        )}
      </div>
      <Btn block onClick={onClose}>
        Done
      </Btn>
    </Sheet>
  );
}

function fmtPrice(cents: number | null): string {
  return cents == null ? "No price yet" : fmtCents(cents);
}

/** Adding with details: version, how many, and what was paid. */
export function DetailsSheet({
  card,
  initialFinish,
  canSavePrice,
  place,
  onSave,
  onClose,
}: {
  card: AddCardTarget;
  initialFinish?: string;
  canSavePrice: boolean;
  /** "My Collection" or the binder's name. */
  place: string;
  onSave: (copies: NewCopies) => Promise<void>;
  onClose: () => void;
}) {
  const finishes: string[] = collectionStepperFinishes(card);
  const [finish, setFinish] = useState(
    initialFinish && finishes.includes(initialFinish) ? initialFinish : finishes[0],
  );
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState("");
  const [day, setDay] = useState(localToday);
  const [priceError, setPriceError] = useState<string | null>(null);
  const { busy, error, run } = useSaving();
  const name = cardTitle(card);

  const save = (skip: boolean) => {
    const parsed = skip ? { empty: true as const } : parseLotPriceInput(price);
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    setPriceError(null);
    void run(() =>
      onSave({
        kind: { finish },
        quantity,
        paid: canSavePrice
          ? { cents: "cents" in parsed ? parsed.cents : null, day: dayToSave(skip ? "" : day) }
          : null,
      }),
    );
  };

  return (
    <FormSheet title={`Add ${name}`} busy={busy} error={error} onSubmit={() => save(false)} onClose={onClose}>
      {finishes.length > 1 && (
        <>
          <p className="cp-label">Version</p>
          <Segmented
            label="Version"
            value={finish}
            onChange={setFinish}
            options={finishes.map((f) => ({ value: f, label: f }))}
          />
        </>
      )}
      <CountRow label={name} value={quantity} onChange={setQuantity} />
      {canSavePrice ? (
        <PaidFields
          priceLabel="Price each"
          price={price}
          onPrice={setPrice}
          day={day}
          onDay={setDay}
          error={priceError}
        />
      ) : (
        <PricesElsewhere />
      )}
      <Btn type="submit" block busy={busy}>
        {busy ? "Adding…" : `Add to ${place}`}
      </Btn>
      {canSavePrice && (
        <Btn variant="quiet" block disabled={busy} onClick={() => save(true)}>
          Skip the details and add it
        </Btn>
      )}
    </FormSheet>
  );
}

/** Adding a graded card: company, grade, and what was paid. */
export function GradedSheet({
  card,
  initial,
  canSavePrice,
  onSave,
  onClose,
}: {
  card: AddCardTarget;
  initial?: { company: string; grade: string };
  canSavePrice: boolean;
  onSave: (copies: NewCopies) => Promise<void>;
  onClose: () => void;
}) {
  const known = GRADING_COMPANIES.find((c) => c === initial?.company);
  const [company, setCompany] = useState<string>(known ?? "PSA");
  const [grade, setGrade] = useState((known && initial?.grade) || "10");
  const [lower, setLower] = useState(LOWER_GRADES.includes(grade));
  const [price, setPrice] = useState("");
  const [day, setDay] = useState(localToday);
  const [priceError, setPriceError] = useState<string | null>(null);
  const { busy, error, run } = useSaving();

  const save = () => {
    const parsed = parseLotPriceInput(price);
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    setPriceError(null);
    void run(() =>
      onSave({
        kind: { company, grade },
        quantity: 1,
        paid: canSavePrice
          ? { cents: "cents" in parsed ? parsed.cents : null, day: dayToSave(day) }
          : null,
      }),
    );
  };

  return (
    <FormSheet
      title="Add a graded card"
      sub={[cardTitle(card), cardPlace(card)].filter(Boolean).join(", ")}
      busy={busy}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <p className="cp-label">Who graded it?</p>
      <Segmented
        label="Who graded it?"
        value={company}
        onChange={setCompany}
        options={GRADING_COMPANIES.map((c) => ({ value: c, label: c }))}
      />
      <p className="cp-label">Grade</p>
      <ChipRow label="Grade">
        {(lower ? [...TOP_GRADES, ...LOWER_GRADES] : TOP_GRADES).map((g) => (
          <Chip key={g} pressed={g === grade} onClick={() => setGrade(g)}>
            {g}
          </Chip>
        ))}
        {!lower && <Chip onClick={() => setLower(true)}>Lower</Chip>}
      </ChipRow>
      {canSavePrice ? (
        <PaidFields
          priceLabel="Price"
          price={price}
          onPrice={setPrice}
          day={day}
          onDay={setDay}
          error={priceError}
        />
      ) : (
        <PricesElsewhere />
      )}
      <Btn type="submit" block busy={busy}>
        {busy ? "Adding…" : `Add ${company} ${grade}`}
      </Btn>
    </FormSheet>
  );
}

function PricesElsewhere() {
  return <p className="cx-sub cp-elsewhere">To save what you paid, switch to My Collection.</p>;
}

export function FormSheet({
  title,
  sub,
  busy,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  sub?: ReactNode;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!busy) onSubmit();
  };
  return (
    <Sheet open onClose={onClose} title={title} sub={sub} canClose={!busy}>
      <form onSubmit={submit} noValidate>
        {children}
        {error && (
          <p className="cx-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Sheet>
  );
}
