import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import CardImage from "./CardImage";
import {
  useCollectionQuickView,
  type QuickViewCardRef,
  type QuickViewCatalogMode,
  type QuickViewMover,
} from "./useCollectionQuickView";
import { formatRelativeAgo } from "./priceFormat";

type Props = {
  userId: string | undefined;
  catalogMode: QuickViewCatalogMode;
};

function fmtWholeDollars(cents: number | null): string {
  if (cents == null) return "—";
  const dollars = Math.round(cents) / 100;
  return `$${Math.round(dollars).toLocaleString()}`;
}

function fmtSignedDollars(cents: number): string {
  const sign = cents < 0 ? "−" : "+";
  return `${sign}$${Math.round(Math.abs(cents) / 100).toLocaleString()}`;
}

function fmtSignedPct(pct: number | null): string {
  if (pct == null) return "";
  const sign = pct < 0 ? "−" : "+";
  return `${sign}${Math.abs(pct).toFixed(0)}%`;
}

/** 280×44 sparkline path — mirrors the design handoff's inline SVG shape. */
function Sparkline({ values }: { values: number[] }) {
  const geometry = useMemo(() => {
    if (values.length < 2) return null;
    const w = 280;
    const h = 44;
    const pad = 3;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const points = values.map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - pad - ((v - min) / range) * (h - pad * 2);
      return [x, y] as const;
    });
    const polyline = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const first = points[0]!;
    const last = points[points.length - 1]!;
    const fillPath =
      `M ${first[0].toFixed(1)},${first[1].toFixed(1)} ` +
      points.slice(1).map(([x, y]) => `L ${x.toFixed(1)},${y.toFixed(1)}`).join(" ") +
      ` L ${last[0].toFixed(1)},${h} L ${first[0].toFixed(1)},${h} Z`;
    return { polyline, fillPath };
  }, [values]);

  if (!geometry) return null;

  return (
    <svg viewBox="0 0 280 44" width="100%" height="44" preserveAspectRatio="none" className="cg-cw-sparkline">
      <defs>
        <linearGradient id="cg-cw-sparkline-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--cg-success, oklch(74% 0.14 160))" stopOpacity="0.2" />
          <stop offset="100%" stopColor="var(--cg-success, oklch(74% 0.14 160))" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={geometry.fillPath} fill="url(#cg-cw-sparkline-fill)" />
      <polyline
        points={geometry.polyline}
        fill="none"
        stroke="var(--cg-success, oklch(74% 0.14 160))"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CardThumb({ card }: { card: QuickViewCardRef }) {
  return (
    <CardImage
      imageUrl={card.imageUrl}
      name={card.name}
      seed={card.id}
      imgClassName="cg-cw-thumb"
      wrapperClassName="cg-cw-thumb"
      showName={false}
    />
  );
}

function ValuableRow({ card }: { card: QuickViewCardRef }) {
  return (
    <Link to={`/card/${card.id}`} className="cg-cw-row cg-cw-row--valuable">
      <CardThumb card={card} />
      <div className="cg-cw-row-body">
        <div className="cg-cw-row-top">
          <span className="cg-cw-row-name">{card.name}</span>
          <span className="cg-cw-row-price">{fmtWholeDollars(card.priceCents)}</span>
        </div>
        <div className={`cg-cw-row-sub${card.isGraded ? " cg-cw-row-sub--graded" : ""}`}>
          {card.setLabel || "—"}
        </div>
      </div>
    </Link>
  );
}

function MoverRow({ card, positive }: { card: QuickViewMover; positive: boolean }) {
  return (
    <Link to={`/card/${card.id}`} className="cg-cw-row">
      <CardThumb card={card} />
      <div className="cg-cw-row-body">
        <div className="cg-cw-mover-top">
          <span className="cg-cw-row-name">{card.name}</span>
          <span className="cg-cw-mover-price">{fmtWholeDollars(card.priceCents)}</span>
        </div>
        <div className="cg-cw-mover-bottom">
          <span className="cg-cw-row-sub">{card.setLabel || "—"}</span>
          <span className={`cg-cw-mover-delta${positive ? " cg-cw-mover-delta--up" : " cg-cw-mover-delta--down"}`}>
            {positive ? "▲" : "▼"} {fmtSignedDollars(card.deltaCents)}{" "}
            <span className="cg-cw-mover-pct">{fmtSignedPct(card.deltaPct)}</span>
          </span>
        </div>
      </div>
    </Link>
  );
}

function StatBar({ pct, tone }: { pct: number; tone: "accent" | "muted" }) {
  return (
    <div className="cg-cw-bar-track">
      <div
        className={`cg-cw-bar-fill${tone === "accent" ? " cg-cw-bar-fill--accent" : ""}`}
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </div>
  );
}

function StatsPanel({
  data,
  isSealed,
}: {
  data: ReturnType<typeof useCollectionQuickView>;
  isSealed: boolean;
}) {
  const maxRarityCount = Math.max(1, ...data.stats.rarity.map((r) => r.count));
  return (
    <div className="cg-cw-stats-panel">
      <div className="cg-cw-stats-tiles">
        <div className="cg-cw-tile">
          <div className="cg-cw-tile-label">{isSealed ? "Products owned" : "Cards owned"}</div>
          <div className="cg-cw-tile-num">{data.stats.cardsTotal}</div>
          <div className="cg-cw-tile-subrow">
            {data.stats.cardsRaw != null && (
              <div className="cg-cw-tile-sub">
                <div className="cg-cw-tile-sub-lbl">Raw</div>
                <div className="cg-cw-tile-sub-val">{data.stats.cardsRaw}</div>
              </div>
            )}
            {data.stats.cardsGraded != null && (
              <div className="cg-cw-tile-sub">
                <div className="cg-cw-tile-sub-lbl">Graded</div>
                <div className="cg-cw-tile-sub-val cg-cw-tile-sub-val--violet">{data.stats.cardsGraded}</div>
              </div>
            )}
            <div className="cg-cw-tile-sub">
              <div className="cg-cw-tile-sub-lbl">Added / mo</div>
              <div className="cg-cw-tile-sub-val cg-cw-tile-sub-val--green">+{data.stats.addedPerMonth}</div>
            </div>
          </div>
        </div>
        <div className="cg-cw-tile">
          <div className="cg-cw-tile-label">{isSealed ? "Categories tracked" : "Sets tracked"}</div>
          <div className="cg-cw-tile-num">{data.stats.groupsTotal}</div>
          {data.stats.groupsComplete != null && data.stats.groupsInProgress != null && (
            <div className="cg-cw-tile-subrow">
              <div className="cg-cw-tile-sub">
                <div className="cg-cw-tile-sub-lbl">Complete</div>
                <div className="cg-cw-tile-sub-val cg-cw-tile-sub-val--green">{data.stats.groupsComplete}</div>
              </div>
              <div className="cg-cw-tile-sub">
                <div className="cg-cw-tile-sub-lbl">In progress</div>
                <div className="cg-cw-tile-sub-val">{data.stats.groupsInProgress}</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {(data.stats.mostCollectedSets.length > 0 || data.stats.rarity.length > 0) && (
        <div className="cg-cw-stats-tiles">
          {data.stats.mostCollectedSets.length > 0 && (
            <div className="cg-cw-tile">
              <div className="cg-cw-tile-label" style={{ marginBottom: 8 }}>Most collected sets</div>
              <div className="cg-cw-set-list">
                {data.stats.mostCollectedSets.map((set) => (
                  <div key={set.name} className="cg-cw-set-item">
                    <div className="cg-cw-set-item-head">
                      <span className="cg-cw-set-item-name">{set.name}</span>
                      <span className="cg-cw-tile-pct">{set.pct}%</span>
                    </div>
                    <StatBar pct={set.pct} tone="accent" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.stats.rarity.length > 0 && (
            <div className="cg-cw-tile">
              <div className="cg-cw-tile-label" style={{ marginBottom: 8 }}>By rarity</div>
              <div className="cg-cw-rarity-list">
                {data.stats.rarity.map((r) => (
                  <div key={r.label} className="cg-cw-rarity-row">
                    <div className="cg-cw-rarity-label">{r.label}</div>
                    <StatBar pct={(r.count / maxRarityCount) * 100} tone={r.label === "Holo Rare" ? "accent" : "muted"} />
                    <div className="cg-cw-rarity-count">{r.count}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Movers/drops split (design 3a §5a) — the "Movers" tab's panel. */
function MoversPanel({ data }: { data: ReturnType<typeof useCollectionQuickView> }) {
  return (
    <div className="cg-cw-movers-panel">
      <div className="cg-cw-movers-sub cg-cw-movers-sub--gain">
        <div className="cg-cw-col-label">Biggest movers</div>
        {data.biggestMovers.length > 0 ? (
          <div className="cg-cw-row-list cg-cw-row-list--tight">
            {data.biggestMovers.map((card) => (
              <MoverRow key={card.listKey} card={card} positive />
            ))}
          </div>
        ) : (
          <div className="cg-cw-empty-note">No gainers in the last 24h.</div>
        )}
      </div>
      <div className="cg-cw-movers-sub">
        <div className="cg-cw-col-label">Biggest drops</div>
        {data.biggestDrops.length > 0 ? (
          <div className="cg-cw-row-list cg-cw-row-list--tight">
            {data.biggestDrops.map((card) => (
              <MoverRow key={card.listKey} card={card} positive={false} />
            ))}
          </div>
        ) : (
          <div className="cg-cw-empty-note">No decliners in the last 24h.</div>
        )}
      </div>
    </div>
  );
}

type ActiveTab = "movers" | "stats";

export default function CollectionQuickViewWidget({ userId, catalogMode }: Props) {
  const data = useCollectionQuickView(userId, catalogMode);
  const [activeTab, setActiveTab] = useState<ActiveTab>("stats");
  const isSealed = catalogMode === "sealed";

  if (!userId) return null;
  // Matches the old banner's behavior: stay absent until there's something to
  // show, rather than popping in empty and then filling in.
  if (!data.hasCollection) return null;

  return (
    <section className="cg-cw" aria-label="Collection quick view">
      {/* Alerts strip */}
      {data.alertCount > 0 && (
        <Link to="/alerts" className="cg-cw-alert-strip">
          <span className="cg-cw-alert-left">
            <span className="cg-cw-alert-dot" aria-hidden="true" />
            <span>
              <strong>{data.alertCount}</strong> price alert{data.alertCount === 1 ? "" : "s"} active
            </span>
          </span>
          <span className="cg-cw-alert-view">View →</span>
        </Link>
      )}

      {/* Main split (2026-07-24): summary (value + most-valuable) on the left,
          the tabbed insights panel on the right — side by side instead of
          stacked, so the widget stays compact above the fold. */}
      <div className="cg-cw-main">
        <div className="cg-cw-summary">
          <div className="cg-cw-block">
            <div className="cg-cw-value-label">Portfolio value</div>
            <div className="cg-cw-value-fig">{fmtWholeDollars(data.totalValueCents)}</div>
            {data.changePct30d != null && (
              <div className="cg-cw-value-change-row">
                <span
                  className={`cg-cw-change-badge${data.changePct30d < 0 ? " cg-cw-change-badge--down" : ""}`}
                >
                  {data.changePct30d < 0 ? "▼" : "▲"} {fmtSignedPct(data.changePct30d)}
                </span>
                <span className="cg-cw-value-change-window">30d</span>
              </div>
            )}
            {data.sparkline.length >= 2 && (
              <>
                <Sparkline values={data.sparkline} />
                {data.sparklineLabels.length === 3 && (
                  <div className="cg-cw-sparkline-labels">
                    <span>{data.sparklineLabels[0]}</span>
                    <span>{data.sparklineLabels[1]}</span>
                    <span>{data.sparklineLabels[2]}</span>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="cg-cw-block">
            <div className="cg-cw-col-label">Most valuable</div>
            <div className="cg-cw-row-list">
              {data.mostValuable.map((card) => (
                <ValuableRow key={card.listKey} card={card} />
              ))}
            </div>
          </div>
        </div>

        {/* Right: toggle bar (design 3a §4) + the active tabbed panel (§5a/§5b) */}
        <div className="cg-cw-insights">
          <div className="cg-cw-toggle-bar">
            <span className="cg-cw-toggle-label">{activeTab === "movers" ? "Biggest movers" : "Collection stats"}</span>
            <div className="cg-cw-toggle" role="tablist" aria-label="Collection insights">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "stats"}
                className={`cg-cw-toggle-btn${activeTab === "stats" ? " is-active" : ""}`}
                onClick={() => setActiveTab("stats")}
              >
                Stats
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "movers"}
                className={`cg-cw-toggle-btn${activeTab === "movers" ? " is-active" : ""}`}
                onClick={() => setActiveTab("movers")}
              >
                Movers
              </button>
            </div>
          </div>
          {activeTab === "movers" ? <MoversPanel data={data} /> : <StatsPanel data={data} isSealed={isSealed} />}
        </div>
      </div>

      {/* Footer */}
      <div className="cg-cw-footer">
        <span className="cg-cw-footer-updated">
          {data.lastUpdated ? `Updated ${formatRelativeAgo(new Date(data.lastUpdated).toISOString())}` : "Loading…"}
        </span>
        <Link to="/collection" className="cg-cw-footer-link">
          View full collection <span aria-hidden="true">→</span>
        </Link>
      </div>
    </section>
  );
}
