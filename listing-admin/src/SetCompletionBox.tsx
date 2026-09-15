import { useMemo } from "react";
import { Link } from "react-router-dom";
import { buildSetCompletionPath, type SetValueRankRow } from "./pokemonDashboardGridFetch";
import { formatCardNumberDisplay } from "./cardNumberFormat";
import { fmtCents } from "./priceFormat";
import CardImage from "./CardImage";
import { useSetImages } from "./useSetImages";

export type SetCompletionStats = {
  total: number;
  owned: number;
  chips: { label: string; count: number }[];
};

export type SetCompletionBoxProps = {
  stats: SetCompletionStats;
  series: string | null;
  card_set: string;
  historyAllowed: boolean;
  top3Rows: SetValueRankRow[];
  top3Label: string;
};

/** Left-column "Set Completion" box: progress bar, rarity-tier chips, the
 *  user's (or the set's) top-3-by-price cards, and a checklist link. */
export default function SetCompletionBox({
  stats,
  series,
  card_set,
  historyAllowed,
  top3Rows,
  top3Label,
}: SetCompletionBoxProps) {
  const pct = (stats.owned / stats.total) * 100;
  // The set logo is an enrichment, not the label: the set name is still
  // printed below, and a set with no TCGdex image simply renders no <img>.
  const setImageKeys = useMemo(() => [card_set], [card_set]);
  const logoUrl = useSetImages(setImageKeys).get(card_set)?.logoUrl;
  return (
    <div className="cd-set-completion">
      <div className="cd-set-completion-head">
        {logoUrl && <img src={logoUrl} alt={card_set} className="cd-set-logo" />}
        <span className="cd-collection-heading">Set Completion</span>
        <span className="cd-set-completion-fraction">
          {stats.owned}/{stats.total}
        </span>
      </div>
      <div className="cd-set-completion-bar">
        <div className="cd-set-completion-fill" style={{ width: `${pct.toFixed(1)}%` }} />
      </div>
      <p className="cd-set-completion-sub">
        {card_set} · {pct.toFixed(1)}% complete
      </p>
      {stats.chips.length > 0 && (
        <div className="cd-set-completion-chips">
          {stats.chips.map(({ label, count }) => (
            <span key={label} className="cd-set-completion-chip">
              <span className="cd-set-completion-chip-count">{count}</span>
              <span className="cd-set-completion-chip-label">{label}</span>
            </span>
          ))}
        </div>
      )}
      {historyAllowed && top3Rows.length > 0 && (
        <div className="cd-set-top3">
          <span className="cd-set-top3-label">{top3Label}</span>
          <ul className="cd-set-top3-list">
            {top3Rows.map((r) => (
              <li key={r.id}>
                <Link to={`/card/${r.id}`} className="cd-set-top3-link">
                  <CardImage
                    imageUrl={r.image_url}
                    name={r.name}
                    seed={r.id}
                    imgClassName="cd-set-top3-img"
                    wrapperClassName="db-grad-art--set-top3"
                    iniClassName="db-grad-art-ini--set-top3"
                  />
                  <span className="cd-set-top3-info">
                    <span className="cd-set-top3-name">{r.name}</span>
                    <span className="cd-set-top3-number">{formatCardNumberDisplay(r.card_number)}</span>
                  </span>
                  <span className="cd-set-top3-price">{fmtCents(r.tcgplayer_price_cents)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link to={buildSetCompletionPath(series, card_set)} className="cd-set-completion-link">
        View full set checklist →
      </Link>
    </div>
  );
}
