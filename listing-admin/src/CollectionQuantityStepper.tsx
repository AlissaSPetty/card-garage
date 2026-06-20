/**
 * Compact − qty + stepper for collection quantities. Presentational only —
 * quantity state and persistence live in useCollection.ts.
 *
 * Used inside the grid tile pricing table (which sits outside the tile <Link>
 * but alongside other interactive cells), so clicks stop propagation like the
 * existing `comp-metric-toggle` buttons.
 */
export type CollectionQuantityStepperProps = {
  quantity: number;
  onAdjust: (delta: 1 | -1) => void;
  finishLabel: string;
  disabled?: boolean;
};

export default function CollectionQuantityStepper({
  quantity,
  onAdjust,
  finishLabel,
  disabled = false,
}: CollectionQuantityStepperProps) {
  return (
    <span className="collection-stepper">
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Remove one ${finishLabel} from collection`}
        disabled={disabled || quantity <= 0}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onAdjust(-1);
        }}
      >
        −
      </button>
      <span
        className={`collection-stepper-count tabular-nums${quantity > 0 ? " collection-stepper-count--owned" : ""}`}
        role="status"
        aria-live="polite"
        aria-label={`${quantity} ${finishLabel} in collection`}
      >
        {quantity}
      </span>
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Add one ${finishLabel} to collection`}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onAdjust(1);
        }}
      >
        +
      </button>
    </span>
  );
}
