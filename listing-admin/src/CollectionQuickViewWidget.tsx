import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import CardImage from "./CardImage";
import {
  useCollectionQuickView,
  type CollectionQuickViewData,
  type QuickViewCardRef,
  type QuickViewCatalogMode,
  type QuickViewMover,
} from "./useCollectionQuickView";
import { useIsNarrowViewport } from "./useIsNarrowViewport";
import { formatRelativeAgo } from "./priceFormat";

type Props = {
  userId: string | undefined;
  catalogMode: QuickViewCatalogMode;
  /**
   * Active collection the widget reports on (collaborative binders). Null =
   * the caller's personal collection, which is the pre-binder behaviour.
   */
  collectionId?: string | null;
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

/** 280-wide sparkline path — mirrors the design handoff's inline SVG shape.
 *  `height` shrinks to 32 in the mobile build (44 on desktop). */
function Sparkline({ values, height = 44 }: { values: number[]; height?: number }) {
  const geometry = useMemo(() => {
    if (values.length < 2) return null;
    const w = 280;
    const h = height;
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
  }, [values, height]);

  if (!geometry) return null;

  return (
    <svg
      viewBox={`0 0 280 ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      className="cg-cw-sparkline"
    >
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

function CardThumb({ card, size = "row" }: { card: QuickViewCardRef; size?: "row" | "chip" }) {
  const cls = size === "row" ? "cg-cw-thumb" : "cg-cw-thumb cg-cw-thumb--chip";
  return (
    <CardImage
      imageUrl={card.imageUrl}
      name={card.name}
      seed={card.id}
      imgClassName={cls}
      wrapperClassName={cls}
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

/** Mobile-only caps (2026-07-25 height pass) — the full lists ran the card
 *  past a phone screen; the tail entries are the least interesting ones. */
const MOBILE_SET_LIMIT = 2;
const MOBILE_RARITY_LIMIT = 3;
/** The desktop most-valuable column stays at 3; mobile's Top tab shows all 6. */
const DESKTOP_VALUABLE_LIMIT = 3;

/** Stats tab (design 3a §5b) — mobile build only; the desktop column renders
 *  its own uncapped stats markup in `DesktopBody`. */
function StatsPanel({
  data,
  isSealed,
}: {
  data: CollectionQuickViewData;
  isSealed: boolean;
}) {
  // Ratio bars stay scaled to the full rarity spread, not just the shown slice,
  // so a capped list doesn't rescale the bars it kept.
  const maxRarityCount = Math.max(1, ...data.stats.rarity.map((r) => r.count));
  const sets = data.stats.mostCollectedSets.slice(0, MOBILE_SET_LIMIT);
  const rarity = data.stats.rarity.slice(0, MOBILE_RARITY_LIMIT);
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

      {(sets.length > 0 || rarity.length > 0) && (
        <div className="cg-cw-stats-boxes">
          {sets.length > 0 && (
            <div className="cg-cw-tile">
              <div className="cg-cw-tile-label" style={{ marginBottom: 8 }}>Most collected sets</div>
              <div className="cg-cw-set-list">
                {sets.map((set) => (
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

          {rarity.length > 0 && (
            <div className="cg-cw-tile">
              <div className="cg-cw-tile-label" style={{ marginBottom: 8 }}>By rarity</div>
              <div className="cg-cw-rarity-list">
                {rarity.map((r) => (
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
function MoversPanel({ data }: { data: CollectionQuickViewData }) {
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

function ChangeBadge({ changePct30d }: { changePct30d: number }) {
  return (
    <>
      <span className={`cg-cw-change-badge${changePct30d < 0 ? " cg-cw-change-badge--down" : ""}`}>
        {changePct30d < 0 ? "▼" : "▲"} {fmtSignedPct(changePct30d)}
      </span>
      <span className="cg-cw-value-change-window">30d</span>
    </>
  );
}

/**
 * Portfolio value + 30d badge + sparkline.
 *
 * Desktop stacks them (label → 36px figure → badge row → 44px sparkline +
 * month labels). `compact` is the mobile build's treatment: the figure and the
 * badge share one line, and the sparkline sits BESIDE that text rather than
 * under it (2026-07-25) — the line only needs its own row when there's width
 * to spare. Month labels are dropped; the "30d" badge already names the
 * window. The split wraps back to two rows below ~110px of graph width.
 */
function ValueBlock({
  data,
  scopeLabel,
  compact = false,
}: {
  data: CollectionQuickViewData;
  /** "Singles" / "Sealed" — the catalog scope this value is limited to. The
   *  same collection reads very differently between the dashboard widget
   *  (scoped) and /collection's All total, so the scope is named inline rather
   *  than left silent (issue #9). */
  scopeLabel: string;
  compact?: boolean;
}) {
  const hasSparkline = data.sparkline.length >= 2;

  if (compact) {
    return (
      <div className="cg-cw-block cg-cw-value-split">
        <div className="cg-cw-value-figs">
          <div className="cg-cw-value-label">
            Portfolio value <span className="cg-cw-value-scope">· {scopeLabel}</span>
          </div>
          <div className="cg-cw-value-row">
            <span className="cg-cw-value-fig cg-cw-value-fig--compact">
              {fmtWholeDollars(data.totalValueCents)}
            </span>
            {data.changePct30d != null && <ChangeBadge changePct30d={data.changePct30d} />}
          </div>
        </div>
        {hasSparkline && (
          <div className="cg-cw-value-graph">
            <Sparkline values={data.sparkline} height={40} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="cg-cw-block">
      <div className="cg-cw-value-label">
        Portfolio value <span className="cg-cw-value-scope">· {scopeLabel}</span>
      </div>
      <div className="cg-cw-value-fig">{fmtWholeDollars(data.totalValueCents)}</div>
      {data.changePct30d != null && (
        <div className="cg-cw-value-change-row">
          <ChangeBadge changePct30d={data.changePct30d} />
        </div>
      )}
      {hasSparkline && (
        <>
          <Sparkline values={data.sparkline} height={44} />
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
  );
}

/**
 * Most-valuable tab body (mobile). Renders every row the hook returns (up to
 * `MOST_VALUABLE_LIMIT` = 6) rather than the desktop column's 3, so the Top
 * tab's height sits closer to the Movers and Stats tabs and switching between
 * them doesn't resize the card as sharply.
 */
function ValuablePanel({ data }: { data: CollectionQuickViewData }) {
  return (
    <div className="cg-cw-valuable-panel">
      {data.mostValuable.length > 0 ? (
        <div className="cg-cw-row-list">
          {data.mostValuable.map((card) => (
            <ValuableRow key={card.listKey} card={card} />
          ))}
        </div>
      ) : (
        <div className="cg-cw-empty-note">Nothing valued yet.</div>
      )}
    </div>
  );
}

type ActiveTab = "movers" | "stats" | "valuable";

const MOBILE_TABS: Array<{ id: ActiveTab; label: string; heading: string }> = [
  { id: "stats", label: "Stats", heading: "Collection stats" },
  { id: "movers", label: "Movers", heading: "Biggest movers" },
  { id: "valuable", label: "Top", heading: "Most valuable" },
];

/**
 * Mobile build (design 3a) — alerts strip over a single vertical card: a
 * summary block above a toggle bar + one tabbed insights panel.
 *
 * Height pass (2026-07-25): the card ran ~900px on a 390px-wide phone, past
 * the viewport. "Most valuable" moved out of the always-on summary into a
 * third tab, so exactly one list is on screen at a time; the summary is now
 * just the compact value block. With the CSS-side trims (2-up stat tiles below
 * 420px, capped stats lists) this lands around ~480px. **Keep it that way** —
 * anything added here should go in a tab, not above the toggle bar.
 */
function MobileBody({ data, isSealed }: { data: CollectionQuickViewData; isSealed: boolean }) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("stats");
  const heading = MOBILE_TABS.find((t) => t.id === activeTab)!.heading;

  return (
    <div className="cg-cw-main">
      <div className="cg-cw-summary">
        <ValueBlock data={data} scopeLabel={isSealed ? "Sealed" : "Singles"} compact />
      </div>

      {/* Toggle bar (design 3a §4) + the active tabbed panel (§5a/§5b) */}
      <div className="cg-cw-insights">
        <div className="cg-cw-toggle-bar">
          <span className="cg-cw-toggle-label">{heading}</span>
          <div className="cg-cw-toggle" role="tablist" aria-label="Collection insights">
            {MOBILE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`cg-cw-toggle-btn${activeTab === tab.id ? " is-active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        {activeTab === "movers" && <MoversPanel data={data} />}
        {activeTab === "stats" && <StatsPanel data={data} isSealed={isSealed} />}
        {activeTab === "valuable" && <ValuablePanel data={data} />}
      </div>
    </div>
  );
}

/**
 * Desktop build — the pre-2026-07-24 three-column body, restored on
 * 2026-07-25: collection stats (left) · value + sparkline + a movers/drops
 * mini-list (middle) · most valuable + recently added (right). Nothing is
 * tabbed here; the width is there to show every section at once.
 */
function DesktopBody({ data, isSealed }: { data: CollectionQuickViewData; isSealed: boolean }) {
  const maxRarityCount = Math.max(1, ...data.stats.rarity.map((r) => r.count));
  // Single "most collected set" tile — the top entry of the ranked list the
  // 2026-07-24 hook change produced (same ordering the old scalar field had).
  const mostCollectedSet = data.stats.mostCollectedSets[0] ?? null;
  const biggestMoves = [...data.biggestMovers, ...data.biggestDrops]
    .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents))
    .slice(0, 3);

  return (
    <div className="cg-cw-body">
      <div className="cg-cw-movers-block">
        <div className="cg-cw-section-label">Collection stats</div>
        <div className="cg-cw-stats-panel cg-cw-stats-panel--desktop">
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

          {mostCollectedSet && (
            <div className="cg-cw-tile cg-cw-tile--wide">
              <div className="cg-cw-tile-header-row">
                <div className="cg-cw-tile-label">Most collected set</div>
                <div className="cg-cw-tile-pct">{mostCollectedSet.pct}%</div>
              </div>
              <div className="cg-cw-set-name">{mostCollectedSet.name}</div>
              <StatBar pct={mostCollectedSet.pct} tone="accent" />
              <div className="cg-cw-set-sub">
                {mostCollectedSet.owned} of {mostCollectedSet.total} cards
              </div>
            </div>
          )}

          {data.stats.rarity.length > 0 && (
            <div className="cg-cw-tile cg-cw-tile--wide">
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
      </div>

      <div className="cg-cw-value-col">
        <ValueBlock data={data} scopeLabel={isSealed ? "Sealed" : "Singles"} />

        {biggestMoves.length > 0 && (
          <div className="cg-cw-block">
            <div className="cg-cw-recent-label">Biggest movers &amp; drops</div>
            <div className="cg-cw-row-list cg-cw-row-list--tight cg-cw-movers-mini">
              {biggestMoves.map((card) => (
                <MoverRow key={card.listKey} card={card} positive={card.deltaCents > 0} />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="cg-cw-valuable-col">
        <div className="cg-cw-col-label">Most valuable</div>
        <div className="cg-cw-row-list">
          {/* Three, as this column has always shown — the hook returns up to 6
              for the mobile Top tab, which has the vertical room for them. */}
          {data.mostValuable.slice(0, DESKTOP_VALUABLE_LIMIT).map((card) => (
            <ValuableRow key={card.listKey} card={card} />
          ))}
        </div>

        <div className="cg-cw-col-label cg-cw-col-label--spaced">Recently added</div>
        {data.recentlyAdded.length > 0 ? (
          <div className="cg-cw-recent-chips">
            {data.recentlyAdded.map((card) => (
              <Link key={card.listKey} to={`/card/${card.id}`} className="cg-cw-chip" title={card.name}>
                <CardThumb card={card} size="chip" />
                <div className="cg-cw-chip-body">
                  <div className="cg-cw-chip-name">{card.name}</div>
                  <div className="cg-cw-chip-sub">{card.setLabel || "—"}</div>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="cg-cw-empty-note">No cards added yet.</div>
        )}
      </div>
    </div>
  );
}

/**
 * Desktop and mobile render genuinely different trees (three-column body vs.
 * design-3a tabbed card), so the breakpoint is a JS switch rather than CSS —
 * `useIsNarrowViewport` matches the same 640px boundary the widget's mobile
 * CSS uses. Only the chosen tree mounts, so nothing is rendered twice.
 */
const COLLAPSE_KEY = "listing-admin-collection-widget-collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export default function CollectionQuickViewWidget({
  userId,
  catalogMode,
  collectionId = null,
}: Props) {
  const isNarrow = useIsNarrowViewport(640);
  // "Recently added" is desktop-only; skipping it saves phones two queries.
  const data = useCollectionQuickView(userId, catalogMode, {
    includeRecentlyAdded: !isNarrow,
    collectionId,
  });
  const isSealed = catalogMode === "sealed";

  // Anyone here only to look up card prices can fold their own stats away; the
  // choice is remembered so the grid stays uncluttered on the next visit.
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggleCollapsed = () => {
    setCollapsed((v) => {
      const next = !v;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  if (!userId) return null;
  // Matches the old banner's behavior: stay absent until there's something to
  // show, rather than popping in empty and then filling in.
  if (!data.hasCollection) return null;

  return (
    <section className={`cg-cw${collapsed ? " cg-cw--collapsed" : ""}`} aria-label="Collection quick view">
      {/* Collapse header — folds the whole widget away for price-only browsing.
          Shares the .cg-panel-* chrome with Hot 24 so both foldable panels
          look identical. The entire row toggles, label included. */}
      <button
        type="button"
        className="cg-panel-head"
        aria-expanded={!collapsed}
        onClick={toggleCollapsed}
      >
        <span className="cg-panel-head-main">
          <span className={`cg-panel-caret${collapsed ? " is-collapsed" : ""}`} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
          <span className="cg-panel-title">Your collection</span>
        </span>
        <span className="cg-panel-hint">{collapsed ? "Show my stats" : "Hide"}</span>
      </button>

      {collapsed ? null : (
        <>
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

      {isNarrow ? <MobileBody data={data} isSealed={isSealed} /> : <DesktopBody data={data} isSealed={isSealed} />}

      {/* Footer */}
      <div className="cg-cw-footer">
        <span className="cg-cw-footer-updated">
          {data.lastUpdated ? `Updated ${formatRelativeAgo(new Date(data.lastUpdated).toISOString())}` : "Loading…"}
        </span>
        <Link to="/collection" className="cg-cw-footer-link">
          View full collection <span aria-hidden="true">→</span>
        </Link>
      </div>
        </>
      )}
    </section>
  );
}
