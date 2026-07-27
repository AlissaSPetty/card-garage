# Design Handoff — "My Collection" detail page (`/collection`)

**Read `docs/DESIGN_HANDOFF.md` first** for the product, palette, typography, and existing
surfaces. This file is the page-specific brief: what the page is today, what data actually
exists behind it, and what the homepage widget already promises.

Paste this whole file into a fresh design conversation. Companion file:
`docs/design/collection-widget-snapshot.html` — open it in a browser to see the shipped
homepage widget rendered with realistic data (the same markup is inlined in §2 below).

---

## 1. What this page is

`/collection` is the **signed-in owner's view of everything they own** — raw singles, sealed
product, and graded slabs — valued at current market, with cost basis and gain/loss where the
user has logged purchase prices.

Two audiences, same page:

- **Collector** — "what is my collection worth, what did I gain, what am I missing."
- **Seller/operator** — "what should I sell right now, what's liquid, what's mispriced."

It is **authenticated-only** (logged-out visitors get bounced to `/auth?next=/collection`),
so unlike most of the app there is no anonymous/SEO version to design around.

It is reached from exactly one place today: the **"View full collection →"** link in the
footer of the homepage Collection Quick View widget (§2). The widget is the teaser; this page
has to read as its full-size payoff, not a different product.

---

## 2. The homepage widget (rendered)

This is what a signed-in user sees on the catalog homepage before clicking through. Every
number in it is live data the app already fetches, so it sets the expectation for what the
detail page must at minimum match.

Two builds, swapped in JS at a 640px breakpoint (not a CSS reflow — genuinely different DOM):

- **Desktop:** three columns — collection stats · portfolio value + sparkline + movers ·
  most valuable + recently added.
- **Mobile:** compact value block over a tabbed Stats / Movers / Top panel, deliberately
  capped to ~480px tall on a 390px phone.

Open `docs/design/collection-widget-snapshot.html` for the live render of both builds. The
same page, self-contained, is inlined below — this fenced block is byte-identical to that
file, so it can be saved as `.html` and opened directly:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Card Garage — "My Collection" homepage widget (as shipped)</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;600;700&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet">
<style>
  /* ── Card Garage dark-mode tokens (subset — styles.css html[data-theme="dark"]) ── */
  :root {
    --cg-bg: #38383e;
    --cg-surface: #48484f;
    --cg-surface-2: #3d3d43;
    --cg-surface-hi: #54545b;
    --cg-border: #5e5e66;
    --cg-text: #f8f8f6;
    --cg-text-muted: #bdbdc2;
    --cg-accent: oklch(72% 0.18 300);
    --cg-accent-hover: oklch(82% 0.14 300);
    --cg-success: oklch(74% 0.14 160);
    --cg-danger: #fb7185;
    --cg-label: oklch(70% 0.1 240);
    --cg-meta: oklch(62% 0.08 240);
    --font-display: "Space Grotesk", sans-serif;
    --font-mono: "Space Mono", monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 20px 60px;
    background: #2e2e33;
    color: var(--cg-text);
    font-family: var(--font-display);
  }
  .doc-wrap { max-width: 1120px; margin: 0 auto; }
  .doc-h {
    font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase;
    color: var(--cg-label); margin: 0 0 6px;
  }
  .doc-note {
    font-size: 12px; color: var(--cg-meta); margin: 0 0 14px; line-height: 1.6; max-width: 70ch;
  }
  .doc-note code { font-family: var(--font-mono); color: var(--cg-text-muted); }
  .doc-block { margin-bottom: 46px; }
  .phone-frame { width: 390px; max-width: 100%; }

  /* ══════════════════════════════════════════════════════════════════════
     Below this line: verbatim from listing-admin/src/styles.css (.cg-cw-*).
     Keep in sync if the shipped widget changes.
     ══════════════════════════════════════════════════════════════════════ */
  .cg-cw {
    width: 100%;
    margin: 0 0 20px;
    background: var(--cg-bg);
    border: 1px solid var(--cg-border);
    border-radius: 10px;
    overflow: hidden;
    font-family: var(--font-mono);
    --cg-cw-heading-color: var(--cg-label);
  }
  .cg-cw-value-label, .cg-cw-col-label, .cg-cw-recent-label,
  .cg-cw-section-label, .cg-cw-toggle-label, .cg-cw-tile-label {
    font-family: var(--font-display);
    font-size: 11px; font-weight: 700; letter-spacing: 0.1em;
    text-transform: uppercase; color: var(--cg-cw-heading-color);
  }
  .cg-cw-value-change-window, .cg-cw-chip-sub, .cg-cw-row-sub, .cg-cw-empty-note,
  .cg-cw-tile-sub-lbl, .cg-cw-set-sub, .cg-cw-rarity-label, .cg-cw-rarity-count,
  .cg-cw-footer-updated {
    font-family: var(--font-display);
    font-weight: 600; font-size: 11px; color: var(--cg-meta);
  }
  .cg-cw-alert-strip {
    padding: 7px 18px; background: oklch(15% 0.08 300);
    border-bottom: 1px solid oklch(28% 0.13 300);
    display: flex; align-items: center; justify-content: space-between;
    cursor: pointer; text-decoration: none;
  }
  .cg-cw-alert-left { display: flex; align-items: center; gap: 8px; font-size: 9px; color: var(--cg-accent); }
  .cg-cw-alert-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--cg-accent); flex: none; }
  .cg-cw-alert-view { font-size: 9px; color: var(--cg-accent); letter-spacing: 0.04em; }

  /* Desktop build */
  .cg-cw-body { display: grid; grid-template-columns: 1.2fr 1fr 0.9fr; background: var(--cg-surface-2); align-items: stretch; }
  .cg-cw-movers-block { display: flex; flex-direction: column; border-right: 1px solid var(--cg-border); min-width: 0; }
  .cg-cw-movers-block .cg-cw-stats-panel { flex: 1; }
  .cg-cw-stats-panel--desktop { border-top: none; }
  .cg-cw-value-col { padding: 18px 18px 14px; border-right: 1px solid var(--cg-border); min-width: 0; overflow: hidden; }
  .cg-cw-value-col .cg-cw-block + .cg-cw-block { margin-top: 12px; }
  .cg-cw-section-label { border-bottom: 1px solid var(--cg-border); padding: 10px 16px; }
  .cg-cw-recent-label { margin-bottom: 8px; }
  .cg-cw-recent-chips { display: flex; gap: 8px; align-items: stretch; }
  .cg-cw-chip {
    flex: 1; display: flex; flex-direction: column; gap: 6px;
    background: var(--cg-surface); border: 1px solid var(--cg-border);
    border-radius: 4px; padding: 7px 7px 8px; min-width: 0; text-decoration: none;
  }
  .cg-cw-chip-body { min-width: 0; }
  .cg-cw-chip-name {
    font-family: var(--font-display); font-weight: 700; font-size: 10px; color: var(--cg-text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .cg-cw-chip-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cg-cw-valuable-col { padding: 14px; min-width: 0; }
  .cg-cw-col-label--spaced { margin-top: 14px; }
  .cg-cw-movers-mini { margin-bottom: 4px; }
  .cg-cw-tile--wide { margin-bottom: 10px; }
  .cg-cw-tile-header-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
  .cg-cw-set-name { font-family: var(--font-display); font-weight: 700; font-size: 12px; color: var(--cg-text); margin-bottom: 5px; }
  .cg-cw-set-sub { margin-top: 5px; }
  @media (max-width: 900px) {
    .cg-cw-body { grid-template-columns: 1fr 1fr; grid-template-areas: "movers movers" "value valuable"; }
    .cg-cw-movers-block { grid-area: movers; border-right: none; border-bottom: 1px solid var(--cg-border); }
    .cg-cw-value-col { grid-area: value; }
    .cg-cw-valuable-col { grid-area: valuable; }
  }

  /* Mobile build */
  .cg-cw-main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); background: var(--cg-surface-2); align-items: stretch; }
  .cg-cw-summary { padding: 16px 18px; border-right: 1px solid var(--cg-border); min-width: 0; overflow: hidden; }
  .cg-cw-insights { display: flex; flex-direction: column; min-width: 0; }
  .cg-cw-value-label { margin-bottom: 4px; }
  .cg-cw-value-fig { font-weight: 700; font-size: 36px; color: var(--cg-text); letter-spacing: -0.02em; line-height: 1; }
  .cg-cw-value-fig--compact { font-size: 28px; }
  .cg-cw-value-split { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px; }
  .cg-cw-value-figs { flex: 1 1 auto; min-width: 0; }
  .cg-cw-value-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .cg-cw-value-graph { flex: 1 1 110px; min-width: 110px; }
  .cg-cw-value-change-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
  .cg-cw-change-badge {
    font-weight: 700; font-size: 12px; color: var(--cg-success);
    background: oklch(15% 0.08 160); border: 1px solid oklch(26% 0.1 160);
    border-radius: 3px; padding: 3px 8px;
  }
  .cg-cw-change-badge--down { color: var(--cg-danger); background: oklch(20% 0.09 20); border-color: oklch(30% 0.12 20); }
  .cg-cw-sparkline { display: block; margin-top: 12px; }
  .cg-cw-sparkline-labels {
    display: flex; justify-content: space-between; margin-top: 3px;
    font-family: var(--font-display); font-weight: 600; font-size: 10px; color: var(--cg-meta);
  }
  .cg-cw-col-label { margin-bottom: 10px; }
  .cg-cw-row-list { display: flex; flex-direction: column; }
  .cg-cw-row-list--tight { gap: 0; }
  .cg-cw-row {
    padding: 7px 0; border-bottom: 1px solid var(--cg-border);
    display: flex; align-items: center; gap: 8px; text-decoration: none; border-radius: 4px;
  }
  .cg-cw-row-list--tight .cg-cw-row { border-bottom-color: var(--cg-surface); }
  .cg-cw-row:last-child { border-bottom: none; }
  .cg-cw-row:hover { background: var(--cg-surface); }
  .cg-cw-row-body { flex: 1; min-width: 0; }
  .cg-cw-row-top { display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
  .cg-cw-row-name {
    font-family: var(--font-display); font-weight: 700; font-size: 12px; color: var(--cg-text);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .cg-cw-row-price { font-weight: 700; font-size: 12px; color: var(--cg-text); flex: none; }
  .cg-cw-row-sub { margin-top: 1px; }
  .cg-cw-row-sub--graded { color: var(--cg-accent); }
  .cg-cw-mover-top, .cg-cw-mover-bottom { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; }
  .cg-cw-mover-bottom { margin-top: 2px; }
  .cg-cw-mover-top .cg-cw-row-name, .cg-cw-mover-bottom .cg-cw-row-sub { flex: 1 1 auto; min-width: 0; }
  .cg-cw-mover-price { font-weight: 700; font-size: 16px; color: var(--cg-text); letter-spacing: -0.01em; flex: none; white-space: nowrap; }
  .cg-cw-mover-delta { flex: none; white-space: nowrap; font-weight: 700; font-size: 11px; color: var(--cg-success); }
  .cg-cw-mover-delta--down { color: var(--cg-danger); }
  .cg-cw-mover-pct { font-weight: 400; font-size: 9px; }
  .cg-cw-thumb {
    width: 22px; height: 30px; flex: none; border-radius: 2px; object-fit: cover;
    background: repeating-linear-gradient(135deg, #5e5e66, #5e5e66 3px, #54545b 3px, #54545b 6px);
  }
  .cg-cw-thumb--chip { width: 100%; height: 88px; }
  .cg-cw-empty-note { padding: 6px 0; }
  .cg-cw-toggle-bar { padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .cg-cw-toggle-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cg-cw-toggle { display: flex; flex: none; background: var(--cg-surface-2); border: 1px solid var(--cg-border); border-radius: 4px; overflow: hidden; }
  .cg-cw-toggle-btn {
    font-family: var(--font-mono); font-weight: 700; font-size: 10px; letter-spacing: 0.04em;
    padding: 5px 12px; border: none; background: transparent; color: var(--cg-meta); cursor: pointer;
  }
  .cg-cw-toggle-btn.is-active { background: var(--cg-accent); color: oklch(18% 0.1 300); }
  .cg-cw-valuable-panel { border-top: 1px solid var(--cg-border); background: var(--cg-surface-2); padding: 6px 16px 12px; }
  .cg-cw-movers-panel {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    border-top: 1px solid var(--cg-border); background: var(--cg-surface-2);
  }
  .cg-cw-movers-sub { padding: 12px 16px 16px; min-width: 0; }
  .cg-cw-movers-sub--gain { border-right: 1px solid var(--cg-border); }
  .cg-cw-movers-sub .cg-cw-col-label { margin-bottom: 8px; }
  .cg-cw-stats-panel { border-top: 1px solid var(--cg-border); background: var(--cg-surface-2); padding: 14px 16px 16px; }
  .cg-cw-stats-tiles { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; margin-bottom: 10px; }
  .cg-cw-stats-boxes { display: flex; flex-direction: column; gap: 10px; }
  .cg-cw-tile { background: var(--cg-surface-2); border: 1px solid var(--cg-border); border-radius: 6px; padding: 10px 12px; }
  .cg-cw-tile-label { letter-spacing: 0.08em; margin-bottom: 6px; }
  .cg-cw-tile-num { font-weight: 700; font-size: 24px; color: var(--cg-text); letter-spacing: -0.01em; line-height: 1; }
  .cg-cw-tile-subrow { display: flex; gap: 10px; margin-top: 6px; }
  .cg-cw-tile-sub-val { font-weight: 700; font-size: 13px; color: var(--cg-text-muted); }
  .cg-cw-tile-sub-val--green { color: var(--cg-success); }
  .cg-cw-tile-sub-val--violet { color: var(--cg-accent); }
  .cg-cw-tile-pct { font-weight: 700; font-size: 11px; color: var(--cg-accent); flex: none; }
  .cg-cw-set-list { display: flex; flex-direction: column; gap: 9px; }
  .cg-cw-set-item-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
  .cg-cw-set-item-name {
    font-family: var(--font-display); font-weight: 700; font-size: 12px; color: var(--cg-text);
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .cg-cw-bar-track { height: 4px; background: var(--cg-surface); border-radius: 2px; overflow: hidden; }
  .cg-cw-bar-fill { height: 100%; background: var(--cg-border); border-radius: 2px; }
  .cg-cw-bar-fill--accent { background: var(--cg-accent); }
  .cg-cw-rarity-list { display: flex; flex-direction: column; gap: 5px; }
  .cg-cw-rarity-row { display: flex; align-items: center; gap: 8px; }
  .cg-cw-rarity-label { width: 80px; flex: none; }
  .cg-cw-rarity-row .cg-cw-bar-track { flex: 1; }
  .cg-cw-rarity-count { width: 20px; text-align: right; flex: none; }
  .cg-cw-footer {
    border-top: 1px solid var(--cg-border); padding: 10px 18px;
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
  }
  .cg-cw-footer-link {
    font-family: var(--font-display); font-weight: 700; font-size: 11px;
    letter-spacing: 0.06em; text-transform: uppercase;
    color: var(--cg-accent); text-decoration: none;
  }
</style>
</head>
<body>
<div class="doc-wrap">

  <div class="doc-block">
    <p class="doc-h">1 · Desktop build (&gt; 640px) — signed-in home page, Singles mode</p>
    <p class="doc-note">
      This is the snapshot a user sees before clicking through. Every number here is real,
      already-fetched data (<code>useCollectionQuickView.ts</code>). The footer link
      <strong>“View full collection →”</strong> is the entry point to the
      <code>/collection</code> detail page being designed — that page has to feel like the
      full-size version of this promise.
    </p>

    <section class="cg-cw" aria-label="Collection quick view">
      <a class="cg-cw-alert-strip" href="/alerts">
        <span class="cg-cw-alert-left">
          <span class="cg-cw-alert-dot"></span>
          <span><strong>4</strong> price alerts active</span>
        </span>
        <span class="cg-cw-alert-view">View →</span>
      </a>

      <div class="cg-cw-body">
        <!-- ── Column 1: collection stats ── -->
        <div class="cg-cw-movers-block">
          <div class="cg-cw-section-label">Collection stats</div>
          <div class="cg-cw-stats-panel cg-cw-stats-panel--desktop">
            <div class="cg-cw-stats-tiles">
              <div class="cg-cw-tile">
                <div class="cg-cw-tile-label">Cards owned</div>
                <div class="cg-cw-tile-num">418</div>
                <div class="cg-cw-tile-subrow">
                  <div class="cg-cw-tile-sub">
                    <div class="cg-cw-tile-sub-lbl">Raw</div>
                    <div class="cg-cw-tile-sub-val">401</div>
                  </div>
                  <div class="cg-cw-tile-sub">
                    <div class="cg-cw-tile-sub-lbl">Graded</div>
                    <div class="cg-cw-tile-sub-val cg-cw-tile-sub-val--violet">17</div>
                  </div>
                  <div class="cg-cw-tile-sub">
                    <div class="cg-cw-tile-sub-lbl">Added / mo</div>
                    <div class="cg-cw-tile-sub-val cg-cw-tile-sub-val--green">+23</div>
                  </div>
                </div>
              </div>
              <div class="cg-cw-tile">
                <div class="cg-cw-tile-label">Sets tracked</div>
                <div class="cg-cw-tile-num">14</div>
                <div class="cg-cw-tile-subrow">
                  <div class="cg-cw-tile-sub">
                    <div class="cg-cw-tile-sub-lbl">Complete</div>
                    <div class="cg-cw-tile-sub-val cg-cw-tile-sub-val--green">2</div>
                  </div>
                  <div class="cg-cw-tile-sub">
                    <div class="cg-cw-tile-sub-lbl">In progress</div>
                    <div class="cg-cw-tile-sub-val">12</div>
                  </div>
                </div>
              </div>
            </div>

            <div class="cg-cw-tile cg-cw-tile--wide">
              <div class="cg-cw-tile-header-row">
                <div class="cg-cw-tile-label">Most collected set</div>
                <div class="cg-cw-tile-pct">68%</div>
              </div>
              <div class="cg-cw-set-name">Surging Sparks</div>
              <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill cg-cw-bar-fill--accent" style="width:68%"></div></div>
              <div class="cg-cw-set-sub">132 of 194 cards</div>
            </div>

            <div class="cg-cw-tile cg-cw-tile--wide">
              <div class="cg-cw-tile-label" style="margin-bottom:8px">By rarity</div>
              <div class="cg-cw-rarity-list">
                <div class="cg-cw-rarity-row">
                  <div class="cg-cw-rarity-label">Holo Rare</div>
                  <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill cg-cw-bar-fill--accent" style="width:100%"></div></div>
                  <div class="cg-cw-rarity-count">96</div>
                </div>
                <div class="cg-cw-rarity-row">
                  <div class="cg-cw-rarity-label">Rare</div>
                  <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill" style="width:79%"></div></div>
                  <div class="cg-cw-rarity-count">76</div>
                </div>
                <div class="cg-cw-rarity-row">
                  <div class="cg-cw-rarity-label">Uncommon</div>
                  <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill" style="width:56%"></div></div>
                  <div class="cg-cw-rarity-count">54</div>
                </div>
                <div class="cg-cw-rarity-row">
                  <div class="cg-cw-rarity-label">Common</div>
                  <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill" style="width:38%"></div></div>
                  <div class="cg-cw-rarity-count">37</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ── Column 2: value + sparkline + movers mini-list ── -->
        <div class="cg-cw-value-col">
          <div class="cg-cw-block">
            <div class="cg-cw-value-label">Portfolio value</div>
            <div class="cg-cw-value-fig">$7,412</div>
            <div class="cg-cw-value-change-row">
              <span class="cg-cw-change-badge">▲ +9%</span>
              <span class="cg-cw-value-change-window">30d</span>
            </div>
            <svg viewBox="0 0 280 44" width="100%" height="44" preserveAspectRatio="none" class="cg-cw-sparkline">
              <defs>
                <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="var(--cg-success)" stop-opacity="0.2" />
                  <stop offset="100%" stop-color="var(--cg-success)" stop-opacity="0" />
                </linearGradient>
              </defs>
              <path d="M 0,38 L 20,36 L 40,39 L 60,34 L 80,31 L 100,33 L 120,28 L 140,30 L 160,24 L 180,26 L 200,21 L 220,17 L 240,19 L 260,12 L 280,8 L 280,44 L 0,44 Z" fill="url(#spark-fill)" />
              <polyline points="0,38 20,36 40,39 60,34 80,31 100,33 120,28 140,30 160,24 180,26 200,21 220,17 240,19 260,12 280,8"
                fill="none" stroke="var(--cg-success)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
            </svg>
            <div class="cg-cw-sparkline-labels"><span>Jun</span><span>Jul</span><span>Jul 25</span></div>
          </div>

          <div class="cg-cw-block">
            <div class="cg-cw-recent-label">Biggest movers &amp; drops</div>
            <div class="cg-cw-row-list cg-cw-row-list--tight cg-cw-movers-mini">
              <a class="cg-cw-row" href="/card/1">
                <span class="cg-cw-thumb"></span>
                <div class="cg-cw-row-body">
                  <div class="cg-cw-mover-top">
                    <span class="cg-cw-row-name">Umbreon ex</span>
                    <span class="cg-cw-mover-price">$212</span>
                  </div>
                  <div class="cg-cw-mover-bottom">
                    <span class="cg-cw-row-sub">Prismatic Evolutions · 161</span>
                    <span class="cg-cw-mover-delta">▲ +$18 <span class="cg-cw-mover-pct">+9%</span></span>
                  </div>
                </div>
              </a>
              <a class="cg-cw-row" href="/card/2">
                <span class="cg-cw-thumb"></span>
                <div class="cg-cw-row-body">
                  <div class="cg-cw-mover-top">
                    <span class="cg-cw-row-name">Pikachu ex</span>
                    <span class="cg-cw-mover-price">$74</span>
                  </div>
                  <div class="cg-cw-mover-bottom">
                    <span class="cg-cw-row-sub">Surging Sparks · 238</span>
                    <span class="cg-cw-mover-delta cg-cw-mover-delta--down">▼ −$11 <span class="cg-cw-mover-pct">−13%</span></span>
                  </div>
                </div>
              </a>
              <a class="cg-cw-row" href="/card/3">
                <span class="cg-cw-thumb"></span>
                <div class="cg-cw-row-body">
                  <div class="cg-cw-mover-top">
                    <span class="cg-cw-row-name">Charizard ex</span>
                    <span class="cg-cw-mover-price">$96</span>
                  </div>
                  <div class="cg-cw-mover-bottom">
                    <span class="cg-cw-row-sub">Obsidian Flames · 223</span>
                    <span class="cg-cw-mover-delta">▲ +$7 <span class="cg-cw-mover-pct">+8%</span></span>
                  </div>
                </div>
              </a>
            </div>
          </div>
        </div>

        <!-- ── Column 3: most valuable + recently added ── -->
        <div class="cg-cw-valuable-col">
          <div class="cg-cw-col-label">Most valuable</div>
          <div class="cg-cw-row-list">
            <a class="cg-cw-row cg-cw-row--valuable" href="/card/4">
              <span class="cg-cw-thumb"></span>
              <div class="cg-cw-row-body">
                <div class="cg-cw-row-top">
                  <span class="cg-cw-row-name">Charizard</span>
                  <span class="cg-cw-row-price">$1,240</span>
                </div>
                <div class="cg-cw-row-sub cg-cw-row-sub--graded">PSA 9</div>
              </div>
            </a>
            <a class="cg-cw-row cg-cw-row--valuable" href="/card/5">
              <span class="cg-cw-thumb"></span>
              <div class="cg-cw-row-body">
                <div class="cg-cw-row-top">
                  <span class="cg-cw-row-name">Moonbreon</span>
                  <span class="cg-cw-row-price">$418</span>
                </div>
                <div class="cg-cw-row-sub">Evolving Skies · 215</div>
              </div>
            </a>
            <a class="cg-cw-row cg-cw-row--valuable" href="/card/6">
              <span class="cg-cw-thumb"></span>
              <div class="cg-cw-row-body">
                <div class="cg-cw-row-top">
                  <span class="cg-cw-row-name">Umbreon ex</span>
                  <span class="cg-cw-row-price">$212</span>
                </div>
                <div class="cg-cw-row-sub">Prismatic Evolutions · 161</div>
              </div>
            </a>
          </div>

          <div class="cg-cw-col-label cg-cw-col-label--spaced">Recently added</div>
          <div class="cg-cw-recent-chips">
            <a class="cg-cw-chip" href="/card/7">
              <span class="cg-cw-thumb cg-cw-thumb--chip"></span>
              <div class="cg-cw-chip-body">
                <div class="cg-cw-chip-name">Iono</div>
                <div class="cg-cw-chip-sub">Paldea Evolved · 269</div>
              </div>
            </a>
            <a class="cg-cw-chip" href="/card/8">
              <span class="cg-cw-thumb cg-cw-thumb--chip"></span>
              <div class="cg-cw-chip-body">
                <div class="cg-cw-chip-name">Sylveon ex</div>
                <div class="cg-cw-chip-sub">PSA 10</div>
              </div>
            </a>
            <a class="cg-cw-chip" href="/card/9">
              <span class="cg-cw-thumb cg-cw-thumb--chip"></span>
              <div class="cg-cw-chip-body">
                <div class="cg-cw-chip-name">Budew</div>
                <div class="cg-cw-chip-sub">Prismatic Evolutions · 004</div>
              </div>
            </a>
          </div>
        </div>
      </div>

      <div class="cg-cw-footer">
        <span class="cg-cw-footer-updated">Updated 2 minutes ago</span>
        <a class="cg-cw-footer-link" href="/collection">View full collection <span aria-hidden="true">→</span></a>
      </div>
    </section>
  </div>

  <div class="doc-block">
    <p class="doc-h">2 · Mobile build (≤ 640px) — a different DOM tree, not a reflow</p>
    <p class="doc-note">
      Below 640px the widget swaps trees in JS: a compact value block over a tabbed
      Stats / Movers / Top panel. The card is held to ~480px tall on a 390px phone by
      deliberate list caps (2 sets, 3 rarities). Any new content on mobile goes
      <em>in a tab</em>, not above the toggle bar.
    </p>
    <div class="phone-frame">
      <section class="cg-cw" aria-label="Collection quick view (mobile)">
        <a class="cg-cw-alert-strip" href="/alerts">
          <span class="cg-cw-alert-left">
            <span class="cg-cw-alert-dot"></span>
            <span><strong>4</strong> price alerts active</span>
          </span>
          <span class="cg-cw-alert-view">View →</span>
        </a>

        <div class="cg-cw-main" style="grid-template-columns: minmax(0,1fr)">
          <div class="cg-cw-summary" style="border-right:none">
            <div class="cg-cw-block cg-cw-value-split">
              <div class="cg-cw-value-figs">
                <div class="cg-cw-value-label">Portfolio value</div>
                <div class="cg-cw-value-row">
                  <span class="cg-cw-value-fig cg-cw-value-fig--compact">$7,412</span>
                  <span class="cg-cw-change-badge">▲ +9%</span>
                  <span class="cg-cw-value-change-window">30d</span>
                </div>
              </div>
              <div class="cg-cw-value-graph">
                <svg viewBox="0 0 280 40" width="100%" height="40" preserveAspectRatio="none" class="cg-cw-sparkline" style="margin-top:0">
                  <defs>
                    <linearGradient id="spark-fill-m" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color="var(--cg-success)" stop-opacity="0.2" />
                      <stop offset="100%" stop-color="var(--cg-success)" stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="M 0,34 L 20,32 L 40,35 L 60,31 L 80,28 L 100,30 L 120,25 L 140,27 L 160,21 L 180,23 L 200,19 L 220,15 L 240,17 L 260,11 L 280,7 L 280,40 L 0,40 Z" fill="url(#spark-fill-m)" />
                  <polyline points="0,34 20,32 40,35 60,31 80,28 100,30 120,25 140,27 160,21 180,23 200,19 220,15 240,17 260,11 280,7"
                    fill="none" stroke="var(--cg-success)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
                </svg>
              </div>
            </div>
          </div>

          <div class="cg-cw-insights">
            <div class="cg-cw-toggle-bar">
              <span class="cg-cw-toggle-label">Collection stats</span>
              <div class="cg-cw-toggle" role="tablist" aria-label="Collection insights">
                <button type="button" role="tab" aria-selected="true" class="cg-cw-toggle-btn is-active">Stats</button>
                <button type="button" role="tab" aria-selected="false" class="cg-cw-toggle-btn">Movers</button>
                <button type="button" role="tab" aria-selected="false" class="cg-cw-toggle-btn">Top</button>
              </div>
            </div>
            <div class="cg-cw-stats-panel">
              <div class="cg-cw-stats-tiles">
                <div class="cg-cw-tile">
                  <div class="cg-cw-tile-label">Cards owned</div>
                  <div class="cg-cw-tile-num">418</div>
                  <div class="cg-cw-tile-subrow">
                    <div class="cg-cw-tile-sub">
                      <div class="cg-cw-tile-sub-lbl">Raw</div>
                      <div class="cg-cw-tile-sub-val">401</div>
                    </div>
                    <div class="cg-cw-tile-sub">
                      <div class="cg-cw-tile-sub-lbl">Graded</div>
                      <div class="cg-cw-tile-sub-val cg-cw-tile-sub-val--violet">17</div>
                    </div>
                  </div>
                </div>
                <div class="cg-cw-tile">
                  <div class="cg-cw-tile-label">Sets tracked</div>
                  <div class="cg-cw-tile-num">14</div>
                  <div class="cg-cw-tile-subrow">
                    <div class="cg-cw-tile-sub">
                      <div class="cg-cw-tile-sub-lbl">Complete</div>
                      <div class="cg-cw-tile-sub-val cg-cw-tile-sub-val--green">2</div>
                    </div>
                    <div class="cg-cw-tile-sub">
                      <div class="cg-cw-tile-sub-lbl">In progress</div>
                      <div class="cg-cw-tile-sub-val">12</div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="cg-cw-stats-boxes">
                <div class="cg-cw-tile">
                  <div class="cg-cw-tile-label" style="margin-bottom:8px">Most collected sets</div>
                  <div class="cg-cw-set-list">
                    <div class="cg-cw-set-item">
                      <div class="cg-cw-set-item-head">
                        <span class="cg-cw-set-item-name">Surging Sparks</span>
                        <span class="cg-cw-tile-pct">68%</span>
                      </div>
                      <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill cg-cw-bar-fill--accent" style="width:68%"></div></div>
                    </div>
                    <div class="cg-cw-set-item">
                      <div class="cg-cw-set-item-head">
                        <span class="cg-cw-set-item-name">Prismatic Evolutions</span>
                        <span class="cg-cw-tile-pct">41%</span>
                      </div>
                      <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill cg-cw-bar-fill--accent" style="width:41%"></div></div>
                    </div>
                  </div>
                </div>
                <div class="cg-cw-tile">
                  <div class="cg-cw-tile-label" style="margin-bottom:8px">By rarity</div>
                  <div class="cg-cw-rarity-list">
                    <div class="cg-cw-rarity-row">
                      <div class="cg-cw-rarity-label">Holo Rare</div>
                      <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill cg-cw-bar-fill--accent" style="width:100%"></div></div>
                      <div class="cg-cw-rarity-count">96</div>
                    </div>
                    <div class="cg-cw-rarity-row">
                      <div class="cg-cw-rarity-label">Rare</div>
                      <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill" style="width:79%"></div></div>
                      <div class="cg-cw-rarity-count">76</div>
                    </div>
                    <div class="cg-cw-rarity-row">
                      <div class="cg-cw-rarity-label">Uncommon</div>
                      <div class="cg-cw-bar-track"><div class="cg-cw-bar-fill" style="width:56%"></div></div>
                      <div class="cg-cw-rarity-count">54</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="cg-cw-footer">
          <span class="cg-cw-footer-updated">Updated 2 minutes ago</span>
          <a class="cg-cw-footer-link" href="/collection">View full collection <span aria-hidden="true">→</span></a>
        </div>
      </section>
    </div>
  </div>

</div>
</body>
</html>
```

**Things to carry forward from it:**

- Headings are Space Grotesk 700 / 11px / uppercase / 0.1em in **sky blue** (`--cg-label`);
  metadata is Space Grotesk 600 / 11px in muted sky (`--cg-meta`); numbers and prices are
  Space Mono 700. That three-tier type system is the widget's whole identity.
- Green = up (`--cg-success`), rose = down (`--cg-danger`), violet = graded / accent.
  Graded holdings are marked by making their sub-label violet, not by a badge.
- Card thumbnails are tiny (22×30) and lists are dense. This product's users have hundreds
  of cards; the widget's information density is a feature, not an accident to fix.

---

## 3. What `/collection` looks like today

Deliberately bare — it was built as a data page and never designed. Current contents, in order:

1. `<h1>My Collection</h1>` plus a paragraph of methodology fine print.
2. A row of stat blocks: **Total Portfolio Value · Single Cards · Sealed Products ·
   Graded Cards** (hidden when zero) **· Unrealized P&L**.
3. An **Export CSV** button (Pro/Shop only), with a "Exported N rows — M omitted (plan limit)"
   status line.
4. The **90-day portfolio value chart** (Recharts) — or, for free users, a centered
   "Value history and gain/loss tracking are a Collector Pro feature" box with an Upgrade link.
5. A flat `<ul>` of every holding, sorted by line total descending. Each row is one line of
   text: name link · finish or grade badge · ×qty · unit value · optional "raw est." /
   "Sold N/A" caveat · P&L (paid only) · line total.

**Known gaps** (all fair game, none of them require new backend work):

- No card art anywhere on the page.
- No search, filter, sort, or grouping — a 400-card collection is a 400-row wall of text.
- No pagination or virtualization.
- No per-lot detail (purchase dates and prices exist but are only visible on card detail).
- No mobile treatment.
- No empty state beyond one sentence.
- The methodology paragraph sits above the data instead of behind a disclosure.
- Nothing on the page explains *why* a value is what it is — the trust-meter language used
  everywhere else in the app is absent here.

---

## 4. Data inventory

**This is the part design can't guess at.** Everything below either is already loaded on the
page, or is a read against data the app already has, with no new pipeline. Grouped by how
cheap it is to use.

### 4A. Per holding — already fetched, on the page right now

Every row in `usePortfolioValuation().lines` carries:

| Field | Notes |
|---|---|
| Card name, image URL, card number, set, series | Art is available and unused today |
| `isSealed` | Sealed product has no finish, no rarity, no set completion |
| Finish (`Normal` / `Holo` / `Reverse Holo`) **or** grade (`PSA 10`, `CGC 9.5`, …) | A card can be owned in several finishes *and* several grades simultaneously — these are separate holdings |
| Quantity owned | |
| TCGplayer unit price · eBay sold unit price · **blended unit value** | Blend rule: `max(TCG, sold)` for the *same finish*, falling back to whichever exists |
| Line total (`unit × qty`) | |
| `soldMissing` | true → today renders a bare "Sold N/A"; this is a *data-confidence* signal worth designing properly |
| `valueBasis: 'raw_estimate'` | A graded holding with no graded sold data — valued at the raw card as a floor. Today: a tiny "raw est." tag |
| Cost basis per unit + total | Average over the user's *priced* lots; `null` when the user never logged a price |
| Unrealized P&L (cents) | `null` when cost basis is null → "—" |

### 4B. Per purchase lot — one query away, currently invisible on this page

`user_collection_card_lots` holds every purchase the user logged:

- quantity, **price paid**, **acquisition date** (both editable in place on card detail)
- optional grading company + grade (a graded lot's basis attaches to the graded holding)
- `price_cents = null` marks an "unpriced quick-add" row — created when the user used the
  plain +/− stepper rather than logging a purchase

**What this unlocks:** per-lot P&L, **holding period** ("held 14 months"), annualized return,
an acquisition timeline / cards-added-per-month history, cost-basis *coverage* ("62% of your
units have a logged price — log the rest to see real P&L"), and a natural nudge surface for
the unpriced rows, which are the single biggest reason P&L reads "—".

### 4C. Portfolio level

- Totals split four ways: **total · singles · sealed · graded** (already computed).
- Portfolio-wide unrealized P&L.
- **Daily value snapshots, up to 400 days retained** (`portfolio_value_snapshots`), each with
  the same total/singles/sealed/graded split. The chart currently reads only 90 days and only
  plots the total — the longer window and the per-category split are both already there.
- Derived from the above with no query: all-time high, best/worst day, 7/30/90/365-day change,
  drawdown from peak, value-added-by-purchases vs. value-added-by-market.

### 4D. Market data available for any owned card — no new pipeline

This is the platform's actual differentiator and none of it is on this page today:

- **Sold comp quality**: `sample_size`, `source` (real sold / observed-inferred /
  observed-estimate / PokemonPriceTracker estimate / asking-price estimate), `source_confidence`,
  and freshness (`last_checked_at`). These feed the **trust meter** — a 3-bar signal indicator
  with a click-to-open "receipt" popover — used on the grid and card detail. A portfolio-level
  version ("81% of your value is backed by real sold data") is unbuilt and would be strong.
- **Flagged/outlier comps**: a comp outside 25–400% of its TCGplayer baseline renders dimmed
  with a tooltip elsewhere in the app. Same treatment could apply to holdings.
- **24-hour price delta per card**, materialized (`tcgplayer_card_max_abs_price_delta_cents`
  + sign) — this is what the widget's movers/drops list uses. It is available for every owned
  card, so "your collection's biggest movers today" scales to the full page for free.
- **Per-card price history** via the `card_price_history` view: TCGplayer series, eBay sold
  series, and graded series (per grade). Sparklines per row are feasible. *(Charts are a paid
  feature — see §5.)*
- **Graded summaries** per (card, company, grade): sale count, average / median / min / max,
  PPT "smart price" + confidence, and a `market_trend` label.
- **Active eBay BIN listings** for owned cards (`market_rss_cards`) — the lowest current asking
  price, listing count, and outbound affiliate links. Enables "sell now" framing: *your comp is
  $212, the cheapest live listing is $185*. This data is **free-tier and even anonymous** by
  design, because those links are the affiliate surface.
- **Deal finder** (`market_deal_finder`): active BIN listings 20–75% under sold comp, already
  quality-gated. A "complete your set / upgrade your copy" module could be sourced from it.
- **Sales velocity**: observed sales in 7 / 30 / 90 days per card, with a "● Liquid" badge at
  ≥5 sales in 30 days. This answers "could I actually sell this?" — a portfolio split into
  liquid vs illiquid value is available today.
- **Hot 24 membership** — whether an owned card is currently a top-24 mover.
- **Set completion**: owned-unique count vs. set total, per set, plus a per-rarity breakdown
  and the list of missing cards (a whole `/set` page already exists for this).
- **Owner count** per card (`card_owner_count()`): "312 collectors own this."
- **Grading ROI** (`gradingRoi.ts`): for a raw card the user owns, net profit *if* it graded
  PSA 10 / 9 / etc., with every cost (grading fee, both shipping legs, sale fee %, raw cost)
  as an editable input. Conditional, never predictive — it does not guess what grade a card
  would get. Currently only on card detail; "your top grading candidates" is a natural
  collection-level module.
- **Alerts** the user has set (sold-above / sold-below / hot-mover-entry / graded-price), and
  **watchlist** cards they follow but don't own.
- A **low-value flag** for sub-$0.99 bulk cards — useful for a "hide bulk" filter.

### 4E. Aggregates computable client-side from what's already loaded

No queries, pure derivation over `lines`: concentration (top holding as % of portfolio, top-10
share), allocation by set / series / rarity / finish / raw-vs-graded / singles-vs-sealed,
average value per card, count of holdings with no sold data, count with stale comps, sum of
"liquid" value, and per-holding ROI %.

### 4F. Actions that already exist and could live on this page

Quantity steppers (+/−), add a priced purchase lot, edit a lot's price or date, delete a lot,
CSV **import** (a modal that exists on the dashboard), CSV **export** (already here), set a
price alert, toggle watchlist, jump to card detail or to the set-completion page.

---

## 5. Hard constraints — please design within these

1. **Tier gating is real and server-enforced.** Free users:
   - see **no graded price data at all** — their graded holdings fall back to the raw-card
     estimate and show "raw est." Designing a rich graded section means designing its locked
     state too.
   - get **no price-history charts** (portfolio history included) and **no alerts** (cap 0).
   - get **no CSV export** (Pro 500 rows / Shop unlimited).
   - BIN / active-listing data is **free**, deliberately — it's the affiliate surface.
   Locked features render as **visible-but-locked panels with an inline upgrade CTA**, never
   hidden. Free users should always see that a thing exists.
2. **No refresh buttons.** The app is read-only for sold-comp data; there is no user-triggered
   price refresh anywhere, by architectural invariant. Values update on their own (sold comps
   push to the page over Realtime within ~1s of a change). "Updated N minutes ago" is the
   honest affordance, not a refresh icon.
3. **Never mix finishes.** A Reverse Holo copy is valued against Reverse Holo comps. Any UI
   that aggregates across finishes must not imply otherwise.
4. **Sealed products have no finish, no rarity, and no set-completion concept.** Modules that
   assume those must omit or substitute for sealed (the widget uses "Categories tracked"
   instead of "Sets tracked" in sealed mode).
5. **Scale.** Collections of several hundred to a few thousand line items are expected; data
   pages are 1000 rows per request, so long lists need pagination/virtualization and the
   design should assume the list is long, not exemplary-length.
6. **Values are estimates.** The methodology sentence ("blends the eBay sold average with the
   TCGplayer market price, whichever is higher, for the same finish") must remain discoverable
   somewhere — a disclosure or info popover is fine, deleting it is not.
7. Card art must degrade gracefully — the shared `CardImage` component renders a deterministic
   gradient + initial when a card has no image. Never a broken-image icon.

---

## 6. What we're hoping design solves

In rough priority order:

1. **Make the page scannable at 400+ rows.** Grouping (by set / by type / by value band),
   sorting, filtering, and a view density toggle — the catalog grid already has card/compact/
   list modes worth echoing.
2. **Make the top of the page answer "how am I doing?" in one glance** — value, change,
   gain/loss, and *confidence in those numbers*, without the current wall of equal-weight stat
   blocks.
3. **Give each holding a reason to be clicked.** Today a row is a line of text; the data for
   art, a sparkline, a trust signal, a live-listing price, and a liquidity badge all exists.
4. **Design the P&L empty state.** Most users will have logged no purchase prices, so the
   default experience of the flagship paid feature is a column of "—". That's a design problem
   with a known fix (lots exist, they're just unpriced).
5. **Design the free-tier version of the page**, not just the paid one.
6. **Mobile.** No treatment exists at all.

## 7. Please don't invent

Anything implying we know: what grade a card *would* receive, a card's future price, a
"recommended sell date," population reports, or per-user trade history. We don't have that
data. If a concept needs data not listed in §4, flag it rather than mocking it as if it exists.
