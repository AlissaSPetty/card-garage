/**
 * Upgrade-to-Pro modal (design 1b · UPGRADE TO PRO). Uses the REAL shipped
 * plan — Seller Pro, $12/mo, 14-day trial (CLAUDE.md) — not the mock's
 * "$6/yr Collector Pro". The CTA hands off to Stripe Checkout; this app never
 * renders a card form (Stripe owns money).
 */
import { IconClose } from "../ui/icons";

export default function UpgradeModal({
  ownedCardCount,
  busy,
  error,
  onUpgrade,
  onClose,
}: {
  ownedCardCount: number | null;
  busy: boolean;
  error: string | null;
  onUpgrade: () => void;
  onClose: () => void;
}) {
  const features = [
    "Live intraday comps on every card you own",
    "Graded card prices (PSA / CGC / BGS / SGC)",
    "Unlimited price alerts, up & down",
    "Price history charts + portfolio history & P&L",
  ];

  return (
    <div className="cg-set-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="cg-set-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cg-set-modal-head cg-set-modal-head--accent">
          <div className="cg-set-modal-head-row">
            <span className="cg-set-eyebrow cg-set-eyebrow--accent">Seller Pro</span>
            <button type="button" className="cg-set-modal-esc" onClick={onClose} aria-label="Close" title="Close">
              <IconClose size={16} aria-hidden />
            </button>
          </div>
          <div className="cg-set-modal-title">Unlock the full portfolio</div>
          <div className="cg-set-modal-sub">
            {ownedCardCount != null && ownedCardCount > 0
              ? `You're tracking ${ownedCardCount.toLocaleString("en-US")} cards. `
              : ""}
            Pro gives all of them live comps and unlimited alerts.
          </div>
        </div>

        <div className="cg-set-modal-body">
          <ul className="cg-set-feature-list">
            {features.map((f) => (
              <li key={f}>
                <span className="cg-set-check" aria-hidden>✓</span>
                {f}
              </li>
            ))}
          </ul>

          <div className="cg-set-price-card">
            <div className="cg-set-price-card-name">Seller Pro</div>
            <div className="cg-set-price-card-amount">
              <span className="cg-set-price-figure">$12</span>
              <span className="cg-set-price-per">/mo</span>
            </div>
            <div className="cg-set-price-card-note">14-day free trial</div>
          </div>

          {error && (
            <p className="cg-set-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            className="cg-set-cta"
            onClick={onUpgrade}
            disabled={busy}
          >
            {busy ? "Redirecting…" : "Start free trial — $12 / month"}
          </button>
          <p className="cg-set-fineprint">Cancel anytime · billed through Stripe</p>
        </div>
      </div>
    </div>
  );
}
