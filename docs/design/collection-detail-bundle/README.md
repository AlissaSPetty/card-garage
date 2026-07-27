# Handoff: Card Garage — Collection Detail Page

## Overview
The collection detail page is where a Card Garage collector sees the shape and value of everything they own: total portfolio value over time, where that value is concentrated (series / set / card), what moved today, what's worth selling or grading, price alerts, set-completion progress, and the holdings list itself with inline quantity editing.

Two competing directions are in this bundle. They contain the **same modules and the same data** — they differ only in navigation model and information density:

- **Ledger (`3a` desktop / `4a` mobile)** — one long scrolling document. Everything is on the page; you scroll to it. Hero chart at top, analysis modules stacked below, holdings list at the bottom.
- **Cockpit (`3b` desktop / `4b` mobile)** — a persistent left **lens rail** (Overview / Performance / Grading / Alerts / Sets) plus tabs. Compact hero, and the body swaps with the selected tab.

Pick one before building. If the team is undecided, Ledger is the safer default (no navigation to learn, works identically on mobile); Cockpit is better if the page is expected to keep growing.

## About the design files
The `.dc.html` files in this bundle are **design references, not production code.** They are HTML prototypes that demonstrate intended layout, styling, and interaction behavior. Do not lift the markup.

The task is to **recreate these designs in the target codebase's existing environment** — React, Vue, SwiftUI, native, whatever the app already uses — following its established component library, styling approach, routing, and data-fetching patterns. If no environment exists yet, choose the framework appropriate to the product and implement there.

All numbers in the prototype (`$7,412`, `418 cards`, card names, percentages) are **synthetic sample data** generated in the prototype's logic class from a seeded pseudo-random function. Charts and sparklines are drawn from that generator, not from an API. Replace every value with real data; use the sample data only to understand the shape and formatting of each field.

### How to open the files
Each `.dc.html` opens directly in a browser. `support.js` must stay in the same folder — it is the prototype runtime and is not part of the design. The prototype pages are "canvas" documents: multiple design options laid out side by side with id badges (`3a`, `3b`, `4a`, `4b`). Pan and zoom to read them.

## Fidelity
**High fidelity.** `Collection Detail Hi-fi.dc.html` has final colors, typography, spacing, chart treatments, and interaction states. Recreate it closely, substituting the codebase's own primitives (buttons, tables, chart library) where equivalents exist. The wireframe files are historical context only — where they conflict with the hi-fi file, the hi-fi file wins.

---

## Design tokens

### Color

| Token | Value | Use |
|---|---|---|
| Canvas | `#26262a` | Page background behind the app frame |
| Surface | `#2e2e33` | Default panel / page surface |
| Surface raised | `#38383e` | Alternating module bands, header, hero |
| Surface sunken | `#3d3d43` | Toggle-group track, group header rows, sticky search bar |
| Fill | `#48484f` | Progress-bar track, stepper button fill, inner row divider |
| Border | `#5e5e66` | Standard 1px border and divider |
| Text primary | `#f8f8f6` | Values, names, headings |
| Text secondary | `#bdbdc2` | Supporting labels |
| Text muted | `oklch(62% .08 240)` | Metadata, captions, inactive controls |
| Label / eyebrow | `oklch(70% .1 240)` | Uppercase section eyebrows |
| Accent (primary) | `oklch(72% .18 300)` | Violet — primary action, "raw" series, links, active toggle |
| Accent on-color | `oklch(18% .1 300)` | Text on accent fill |
| Accent surface | `oklch(20% .06 300)` | Tinted accent chip background |
| Accent border | `oklch(45% .14 300)` | Accent chip border |
| Positive | `oklch(74% .14 160)` | Green — gains, "graded" series, confidence fill |
| Positive surface / border | `oklch(18% .07 160)` / `oklch(30% .09 160)` | Gain pill |
| Negative | `#fb7185` | Losses |
| Neutral chart 2 | `#8a8a94` | Second data series, "estimated" segment |
| Neutral chart 3 | `#6e6e78` | Third data series |
| Neutral chart 4 | `#5e5e66` | Fourth data series, "stale" segment |
| Axis label | `#7c7c86` | Chart gridline labels |

Semantics to preserve: **violet = raw / primary action**, **green = graded and positive change**, **greys = descending series in any breakdown**. Never use green for anything that isn't a gain or graded value.

### Typography
Two families, loaded from Google Fonts:
- **Space Grotesk** (400/500/600/700) — all prose, labels, names, buttons.
- **Space Mono** (400/700) — every number, every uppercase micro-label, every currency value. Numbers never render in Space Grotesk.

| Role | Spec |
|---|---|
| Hero value (desktop) | Space Mono 700, 52px, letter-spacing −0.03em, line-height 1 |
| Hero value (mobile) | Space Mono 700, 38px (Ledger) / 30px (Cockpit), letter-spacing −0.03em |
| Page title | Space Grotesk 700, 17px |
| Section eyebrow | Space Grotesk 700, 10px, uppercase, letter-spacing 0.12em, color `oklch(70% .1 240)` |
| Row name | Space Grotesk 600, 12–13px |
| Row metadata | Space Grotesk 500, 10px, muted |
| Row value | Space Mono 700, 12–13px |
| Delta / change | Space Mono 700, 12px, green or `#fb7185` |
| Button / toggle label | Space Mono 700, 10px, uppercase |
| Stepper glyph | Space Mono 700, 20px |

### Spacing, radius, borders
- Module padding: **16px** mobile, **20–24px** desktop.
- Gap between rows in a list: **7–11px** vertical padding per row, separated by a 1px `#48484f` rule (no rule on the last row).
- Radius: **3px** card art · **4–5px** pills and small chips · **8px** buttons, inputs, toggle groups · **10px** panels and 44px steppers · **50%** donut.
- Borders: always `1px solid #5e5e66` for structure, `1px solid #48484f` for in-list dividers.
- Shadows: none, except `inset 0 0 0 1px rgba(255,255,255,.09)` on card-art placeholders.

### Layout
- Desktop canvas: **1440px** wide.
- Mobile canvas: **390px** wide.
- Cockpit lens rail: fixed width on the left, full-height, body min-height 1060px.
- Mobile tap targets: **44×44px minimum** (steppers are exactly 44×44 with 10px radius).

---

## Screens / modules

Every module below appears in both directions. Where they differ, both are noted.

### 1. Header
**Purpose:** identity, scope, and the primary add action.

- Ledger: title "My Collection", subtitle `418 cards · updated 2 min ago` in muted blue; right side has a scope dropdown (`SINGLES ▾`, Space Mono 700 10px, bordered pill) and a **40×40 violet `+` button** (radius 10, `oklch(18% .1 300)` glyph).
- Cockpit: replaces the title with a lens button (`☰ OVERVIEW`) and a filter chip (`FILTERS · 2`) rendered in accent surface/border; the `+` button is right-aligned via `margin-left:auto`.
- Background `#38383e`, bottom border `1px #5e5e66`, padding 12–14px × 16px.

### 2. Portfolio hero + value chart
**Purpose:** the single number the collector came for, and its trajectory.

- Eyebrow `PORTFOLIO VALUE`, then the hero value and a gain pill (`▲ +9.0%`) — green text on `oklch(18% .07 160)` with a `oklch(30% .09 160)` border, 4px radius, 3px×8px padding.
- **Stacked area chart**, viewBox `0 0 700 200`, `preserveAspectRatio="none"`, 130px tall on mobile. Two series:
  - *Graded* (total) — green line, stroke-width 3, area fill green gradient 0.34 → 0.02 opacity top-to-bottom.
  - *Raw* — violet line, stroke-width 2, stroke-opacity 0.85, area fill violet gradient 0.42 → 0.02.
  - Total is drawn behind raw. Both use round joins and caps.
  - Desktop adds horizontal gridlines at $8k/$6k/$4k/$2k with Space Mono 600 9px labels in `#7c7c86` on a `#38383e` chip, plus x-axis date labels and a hover marker + tooltip.
- Legend: two 8×8px 2px-radius swatches labelled Raw (violet) and Graded (green).
- **Range selector:** `7D · 30D · 90D · 1Y · ALL`, default **90D**. Active = violet fill with dark text; inactive = transparent with `#5e5e66` border and muted text.
- **Hero stats strip** (4 items, above-a-rule on mobile, inline on desktop): Since added `+18.4%` (green) · All-time high `$7,590` · Cards owned `418` · Net today `+$41` (green).
- Cockpit variant: smaller value, a 190×52 mini sparkline to its right, and a 4-column stat grid beneath.

### 3. Value confidence banner
**Purpose:** tell the collector how much of the valuation they can trust. Full-width band, not a table column.

- A 3-bar ascending trust glyph (3.5px wide bars at 6/9/12px, green, 1px radius), eyebrow `VALUE CONFIDENCE`, and a right-aligned `RECEIPTS →` link in accent.
- Headline: `81%` in Space Mono 700 14px followed by "backed by real sold data" in Space Grotesk 500 12px `#bdbdc2`.
- **Stacked bar**, 8px tall, 4px radius, track `#48484f`, 1px gap between segments: green 81% (real) · `#8a8a94` 13% (estimated) · `#5e5e66` 6% (stale).
- Beneath, three space-between labels: `Real $6,004` · `Est. $964` · `Stale $444`.

### 4. Where value sits (donut)
**Purpose:** concentration at a glance, with a switchable grouping.

- Header row: eyebrow `WHERE VALUE SITS` + a grouping switch (`SERIES ▾` → series / set / card).
- **Donut:** 112px conic-gradient ring with a 66px `#2e2e33` hole containing the total (`$7,412`) and a caption (`8 SERIES`). Segment colors in order: accent violet, green, `#8a8a94`, `#6e6e78`, `#5e5e66`. Sample split 34 / 22 / 16 / 14 / 14.
- **Legend:** one row per segment — 10×10 swatch, truncating name (`text-overflow:ellipsis`), right-aligned Space Mono value.

### 5. Highest-value series / sets / cards
**Purpose:** ranked breakdowns.

- Series and sets render as **labelled progress bars**: name (left) and value (right) on one baseline, then a 6px `#48484f` track with a filled bar (accent violet for series, `#8a8a94` for sets) sized as a percentage of the top item, and a metadata line (`9 sets · 214`, `80 of 195`).
- Cards render as a **ranked list**: rank number in Space Mono muted, card-art thumbnail, name + subtitle (both truncate), right-aligned value.
- Sample top cards: Charizard (Base Set · PSA 9) $1,240 · Moonbreon (Evolving Skies · 215) $836 · Umbreon ex $424 · Blastoise $310 · Charizard ex $288 · Pikachu ex $222 · Sylveon ex $192 · Iono $176 · Lugia V $148 · Giratina V $132.
- Each list shows **5–10 rows** and ends with a **VIEW ALL** button that expands the list in place (it does not navigate).

### 6. Movers today
- Header: eyebrow `MOVERS TODAY` with `net +$41` right-aligned (green mono).
- Row: card art · name + set/number subtitle (both truncate) · **48×20 sparkline** (`viewBox 0 0 78 22`, stroke-width 2, colored green for gains and `#fb7185` for losses) · right-aligned price over delta.
- VIEW ALL expander.

### 7. Sell or grade
**Purpose:** the merged "what should I do" module. Grading candidates and sell-now are one ranked table.

- **Segmented toggle** (`HIGHEST VALUE` / `GRADING CANDIDATE`) in a `#3d3d43` track with `#5e5e66` border, 8px radius, 3px padding. Default **HIGHEST VALUE**. The toggle re-ranks the list — **both metrics stay visible in every row regardless of mode.**
- Row: card art, name + comp value on the first baseline, subtitle + a `BIN $x` chip on the second, then a rule, then `PSA 10 <value>` · `PSA 9 <value>` · a right-aligned liquidity chip.
- VIEW ALL expander.

### 8. Alerts & watchlist
- Header: eyebrow + `4 active · 12 watched`.
- Row: card art · name + current price on the first baseline · `above <threshold>` · `below <threshold>` · right-aligned last-triggered status.
- Shows **10 rows** by default (owned holdings and watchlist cards mixed), then VIEW ALL.

### 9. Set completion
- **Segmented toggle** `BASE SET` / `+ ART & SECRETS`, default **BASE SET**. This re-keys **both** the completion percentages **and** the shape metrics elsewhere on the page — it is a page-level mode, not a local filter.
- Row: set name + percentage (Space Mono 700 13px, accent violet), a 7px progress bar on `#48484f` (4px radius), then a metadata line (`80 of 195 · 12 to go`).
- VIEW ALL expander.

### 10. Holdings list
**Purpose:** the actual inventory, editable in place.

- **Sticky search bar** (`position:sticky; top:0; z-index:2`) on `#3d3d43`: a search/quick-add field ("Search or quick-add…") with a `⌕` glyph, plus a settings button.
- **Group headers** (`#3d3d43`): disclosure caret, group name, completion caption, right-aligned group total and delta.
- **Card rows:** card art · name + a condition/grade tag chip · unit price, growth-since-added, and a 3-bar trust glyph (3px bars at 4/7/10px, colored per-bar by confidence) · a **quantity stepper** on the right (`−` / count / `+`).
  - Mobile steppers are **44×44px**, radius 10, `#48484f` fill, `#5e5e66` border, Space Mono 700 20px glyph.
- **Footer:** `LOAD MORE ↓` in accent with `10 of 418 holdings` beneath it.

### 11. Mobile bottom nav (mobile only)
Four items on `#38383e` with a top border; padding `8px 0 14px` (safe-area allowance). Icon in Space Mono 15px above a Space Grotesk 600 9px label with 0.04em tracking. Active item uses `#f8f8f6`, inactive `oklch(62% .08 240)`.

### 12. Cockpit-only: lens rail and tabs
- Left rail lists **Overview · Performance · Grading · Alerts · Sets**; the selected lens is highlighted with accent. On mobile the rail collapses into the `☰ OVERVIEW` header button.
- Below the hero, a tab strip on `#3d3d43` swaps the body. The Performance tab adds a "Growth since added" list — "Market price the day it entered your collection vs today" — with `then → now` and a colored change value.
- Filters render as a checkbox set; the header chip shows the active count.

---

## Card art
Every card thumbnail is a **5:7 portrait rectangle** (`height = round(width × 1.4)`). Never stretch card images to another ratio.

When a real image is unavailable, the prototype renders a deterministic placeholder:
- `linear-gradient(150deg, oklch(52% 0.13 <hue>), oklch(34% 0.09 <hue+40>))` with `inset 0 0 0 1px rgba(255,255,255,.09)`
- the card's first initial centered, Space Grotesk 700 at `max(10, round(width × 0.42))px`, `rgba(255,255,255,.82)`
- radius 3px, `flex:none`
The hue is derived per card so the same card always gets the same placeholder. Reproduce this — the fallbacks are load-bearing at this density.

## Interactions & behavior

| Control | Behavior |
|---|---|
| Range selector (7D…ALL) | Re-fetches / re-slices the hero series. Default 90D. |
| Grouping switch (series/set/card) | Re-keys the donut and its legend. |
| Sell-or-grade toggle | Re-ranks the list. Both metrics remain visible in both modes. |
| Set-completion toggle | Page-level mode; re-keys completion bars *and* shape metrics. |
| Lens rail / tabs (Cockpit) | Swaps the body region. Lens selection should survive navigation within the page. |
| Filter checkboxes (Cockpit) | Multi-select; header chip shows the count. |
| VIEW ALL | Expands that list **in place**; label flips to a collapse affordance. Per-list state. |
| Quantity stepper | Optimistic increment/decrement, clamped at 0. Debounce the write. Removing the last copy should confirm before deleting the holding. |
| LOAD MORE | Appends the next page of holdings; caption reflects `<loaded> of <total>`. |
| Search field | Doubles as quick-add — typing an unowned card offers to add it. |
| Row hover (desktop) | Row background lifts one surface step; the stepper and row actions reveal. |
| RECEIPTS → | Opens the valuation-sources detail. |

Transitions are short and mechanical: 120–160ms ease for hover and toggle fills, no springs, no entrance animation on data. Charts may animate their draw on first paint only.

## Long text
Every name and subtitle in a list truncates with `overflow:hidden; text-overflow:ellipsis; white-space:nowrap` inside a `flex:1; min-width:0` container. Values never truncate — they are `flex:none`.

## State
```
range            '7D' | '30D' | '90D' | '1Y' | 'ALL'      default '90D'
completionMode   'base' | 'art'                            default 'base'   (page-level)
valueMode        'value' | 'grade'                         default 'value'
grouping         'series' | 'set' | 'card'                 default 'series'
tab              string                                    default 'perf'    (Cockpit)
lens             string                                    default 'Overview'(Cockpit)
filters          Record<string, boolean>                   default {}
expanded         Record<listId, boolean>                   default {}       (VIEW ALL)
qty              Record<holdingId, number>                 optimistic overlay
holdingsPage     number                                    LOAD MORE cursor
```

## Data requirements
Group the fetches so the hero paints before the analysis modules:

1. **Portfolio summary** — current value, % change for the selected range, since-added %, all-time high, card count, net today.
2. **Value series** — dated points split into raw and graded components, for the selected range.
3. **Confidence** — overall %, and the real / estimated / stale dollar split.
4. **Breakdowns** — value by series, by set, by card, each with value, share, and count metadata; paginated, top N first.
5. **Movers** — card, price, absolute and % delta, and an intraday point series for the sparkline.
6. **Sell-or-grade candidates** — comp value, BIN price, PSA 10 and PSA 9 comps, liquidity rating, and a grading-upside score for the alternate ranking.
7. **Alerts** — card, current price, above/below thresholds, last-triggered timestamp, and whether the card is owned or watched.
8. **Set completion** — per set: owned count, total count, percentage, for both base and base+art keyings.
9. **Holdings** — paginated, grouped, with quantity, unit price, growth since added, condition/grade tag, and a per-row confidence rating.

Stale or missing prices must be visible, not hidden — that is what the confidence banner and per-row trust glyph exist for.

## Not yet designed
These are acknowledged gaps, scaffolded in the prototype but not styled. Ask design before inventing treatments:
- **Empty states** — new collection, empty watchlist, no movers today, no grading candidates.
- **Loading states** — skeletons per module (the prototype's `hint-placeholder-count` values indicate the intended skeleton row counts: 3–5 per list).
- **Free-tier lock treatment** — which modules gate and how they're presented.
- **Error states** — failed price fetch, partial data.

## Deliberate omissions
Do not reintroduce these; they were removed on purpose:
- Pricing-requirement or "complete your pricing setup" language.
- Export buttons.
- Cost-basis prompts or profit/loss nagging.
- Confidence as a per-row table column (it is a banner plus a compact per-row glyph).

## Assets
No image assets. Fonts are Space Grotesk and Space Mono from Google Fonts — substitute the codebase's own equivalents if it has a grotesk + mono pairing already. All icons in the prototype are text glyphs (`▾ ▲ ▼ ⌕ ⚙ ☰ → ↓ + −`); replace them with the codebase's icon set.

## Files
- `Collection Detail Hi-fi.dc.html` — **the source of truth.** Turn 3: desktop 1440 (`3a` Ledger, `3b` Cockpit). Turn 4: mobile 390 (`4a` Ledger, `4b` Cockpit).
- `Collection Detail Wireframes.dc.html`, `Collection Detail Lo-fi Wireframes.dc.html` — earlier structural explorations, context only.
- `support.js` — prototype runtime. Required to open the files; not part of the design.
