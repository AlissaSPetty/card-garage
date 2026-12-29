import { PRICE_METHODOLOGY_URL } from "../SoldTrustMeter";
import { ConfidenceBars, ListRow, Sheet } from "../ui";
import type { CardView, FinishView } from "./cardView";
import { price, trustReasons } from "./model";

const LEAD = {
  3: "Here’s why we trust this price",
  2: "Here’s how sure we are about this price",
  1: "Here’s why we’re less sure about this price",
} as const;

export function TrustSheet({
  view,
  current,
  open,
  onClose,
}: {
  view: CardView;
  current: FinishView;
  open: boolean;
  onClose: () => void;
}) {
  const row = view.soldByFinish[current.finish];
  const { sold } = current;
  if (!row || sold.is !== "sold") return null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={price(sold.averageCents)}
      right={<ConfidenceBars level={sold.level} />}
      sub={LEAD[sold.level]}
    >
      {sold.lastSale && (
        <ListRow title="This is the average" sub="While prices settle, we show the latest sale first" right={price(sold.cents)} />
      )}
      {trustReasons(row, current.finish, view.card).map((r) => (
        <ListRow key={r.title} title={r.title} sub={r.sub} />
      ))}
      <a className="cx-link cp-tap" href={PRICE_METHODOLOGY_URL} target="_blank" rel="noopener noreferrer">
        How we work out prices
      </a>
    </Sheet>
  );
}
