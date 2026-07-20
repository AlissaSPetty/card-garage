# Handoff: Card Detail

## Overview
The Card Detail screen is the core product view for Card Garage — a Pokémon TCG pricing and collection-tracking app. It shows market price data from multiple sources, lets users log copies they own, view cost basis/P&L, set price alerts, and browse live eBay listings for a specific card.

## About the Design Files
The files in this bundle are **high-fidelity HTML prototypes** created as design references — not production code to ship directly. Your task is to recreate these designs in your target codebase (React Native, Swift, Kotlin, React web, etc.) using its established patterns, navigation system, and component libraries.

The prototype is interactive: price history range tabs, TCGplayer market/low/high selector, watchlist star, and collection counters all work. Treat all interactions as spec.

## Fidelity
**High-fidelity.** Colors, typography, spacing, border radii, shadows, badge colors, and component hierarchy are all final and should be implemented pixel-accurately. The typography and color palette come from the Card Garage Brand Guidelines (see `Card Garage Brand Guidelines.dc.html`).

---

## Screens / Views

### Mobile — Card Detail (`375pt wide`)

**Layout:** Single-column scroll with a sticky nav bar at top and a sticky "Save to collection" CTA at the bottom.

#### Nav Bar (sticky top)
- Background: `#3d3d43`, `border-bottom: 1px solid #5e5e66`
- Height: ~44pt
- Left: `←` back arrow, `Space Mono`, 20px, `#f8f8f6`
- Center: card name, `Space Grotesk 600`, 13px, `#f8f8f6`
- Right: `★` watchlist toggle (inactive: `#65656d`, active: `oklch(72% 0.18 300)`) + `⬆` share icon `#8a8a90`

#### Scrollable Content (`padding: 20px 18px`, `gap: 22px` between sections)

**1. Card Image Placeholder**
- Centered, `200×280pt`, `border-radius: 10px`
- Striped placeholder pattern (`#54545b` / `#48484f` diagonal)
- `box-shadow: 0 10px 24px rgba(0,0,0,0.35)`
- Label: `"CARD IMAGE"`, `Space Mono`, 11px, `#8a8a90`, uppercase, letter-spacing 0.06em

**2. Card Identity**
- Centered text
- Name: `Space Grotesk 700`, 24px, `#f8f8f6`
- Subtitle: `Big Shoulders Display 700`, 13px, `oklch(72% 0.18 300)`, uppercase, letter-spacing 0.06em — format: `SET 04 · NO. 102 · HOLO RARE`

**3. Metadata Grid** (2×2)
- Each cell: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 6px`, `padding: 10px 12px`
- Label: `Space Mono`, 10px, uppercase, letter-spacing 0.05em, `#8a8a90`
- Value: `Space Grotesk 600`, 13px, `#f8f8f6`, `margin-top: 3px`
- Cells: Series · Card # · Set · Type

**4. Price Sources Section**
- Section header: `Space Mono`, 11px, uppercase, letter-spacing 0.1em, `#8a8a90`, `border-bottom: 1px solid #5e5e66`, `padding-bottom: 8px`
- Header right: "refreshed 5m ago" (`Space Mono` 9px, `#65656d`) + confidence bar meter + label

**Confidence bar meter:**
- 3 vertical bars (`4×6pt`, `4×9pt`, `4×12pt`), `border-radius: 1px`
- High confidence: all `oklch(72% 0.18 300)`; medium: 2 violet + 1 `#65656d`; low: 1 violet + 2 gray

**Price source rows** (stacked, `gap: 8px`):
- Container: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 8px`, `padding: 12px 14px`
- Layout: icon/label left, price right
- Name: `Space Grotesk 700`, 13px, `#f8f8f6`
- Badge (see Badge spec below)
- Metadata: `Space Mono` 9px, `#65656d`
- Price: `Space Mono 700`, 22px, `#f8f8f6`

**Source badges:**
| Source | Text | Text color | Background | Border |
|--------|------|-----------|------------|--------|
| eBay | real sold | `oklch(72% 0.18 300)` | `oklch(18% 0.1 300)` | `oklch(28% 0.13 300)` |
| TCGplayer | observed | `#bdbdc2` | `#3d3d43` | `#5e5e66` |
| PPT estimate | PPT estimate | `#f8f8f6` | `#48484f` | `#8a8a90` |
| Graded | grade label | `oklch(72% 0.18 300)` | `oklch(18% 0.1 300)` | `oklch(28% 0.13 300)` |

Badge style: `Space Mono 600`, 9px, uppercase, letter-spacing 0.04em, `border-radius: 3px`, `padding: 3px 7px`

**TCGplayer row** — has an additional segmented tab below: Market / Low / High
- Tab container: `background: #3d3d43`, `border: 1px solid #5e5e66`, `border-radius: 4px`, `overflow: hidden`
- Each tab: `Space Mono 700`, 11px, `padding: 7px 0`, equal width (`flex: 1`)
- Active tab: `background: oklch(72% 0.18 300)`, text `oklch(18% 0.1 300)`
- Inactive: transparent bg, text `#8a8a90`

**Graded row** — has a grade distribution section below the price:
- Divider: `border-top: 1px solid #5e5e66`, `padding-top: 10px`
- Label: "Grade distribution (PSA)", `Space Mono` 9px, uppercase, `#8a8a90`
- Each grade row: label (`Space Mono` 9px, `#bdbdc2`, `width: 44px`) + bar track (`flex:1`, `height: 5px`, `background: #3d3d43`, `border-radius: 2px`) + count (`Space Mono` 9px, `#8a8a90`, right-aligned, `width: 40px`)
- PSA 10 bar fill: `oklch(72% 0.18 300)`; others: `#5e5e66`

**5. Price History**
- Header: same section header style + range tabs right (7d / 30d / 90d / All)
- Range tabs: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 4px`, `overflow: hidden`
- Each tab: `Space Mono 700`, 10px, `padding: 5px 9px`
- Active: `background: oklch(72% 0.18 300)`, text `oklch(18% 0.1 300)`; inactive: transparent, `#8a8a90`
- Chart card: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 8px`, `padding: 14px`
- Min/max labels: `Space Mono` 10px, `#8a8a90`
- Line chart: SVG polyline, color `oklch(74% 0.14 160)` (up) or `#fb7185` (down), 2px stroke, dots `r=2.5`
- Date labels: `Space Mono` 9px, `#8a8a90`

**6. Set Completion**
- Card: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 8px`, `padding: 12px 14px`
- Progress bar: `height: 6px`, track `#3d3d43`, fill `oklch(72% 0.18 300)`, `border-radius: 3px`
- Percent: `Space Mono 700`, 13px, `oklch(72% 0.18 300)`
- Count text: `Space Mono` 10px, `#8a8a90`
- "View full set →" button: full-width, `Space Grotesk 700` 12px, `#f8f8f6`, transparent bg, `border: 1.5px solid #5e5e66`, `border-radius: 3px`, `padding: 9px`

**7. In Your Collection** (conditional — only when user owns copies)
- Card: `background: #48484f`, `border: 1px solid #8a8a90`, `border-radius: 8px`, `padding: 12px 14px`
- Label: `Space Mono` 10px, uppercase, `#bdbdc2`
- Chips: `Space Mono 700` 12px, `#f8f8f6`, `background: #3d3d43`, `border: 1px solid #8a8a90`, `border-radius: 4px`, `padding: 5px 10px`
- Format: `"Normal ×2"`, `"Holo ×1"`, `"PSA Graded ×1"`

**8. Track Copies**
- Section label: `Space Mono` 11px, uppercase, letter-spacing 0.1em, `#8a8a90`
- Each finish row card: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 6px`, `padding: 10px 12px`
- Finish name: `Space Grotesk 600`, 12px, `#f8f8f6`
- Qty stepper: `−` / count / `+` buttons, count `Space Mono 700` 14px, `#f8f8f6`
- Stepper buttons: `26×26px`, `border-radius: 4px`, `border: 1px solid #5e5e66`, `background: transparent`, `#bdbdc2`
- Inputs (stacked vertically on mobile): price text field + date picker
  - `background: #3d3d43`, `border: 1px solid #5e5e66`, `border-radius: 4px`, `padding: 8px 10px`, `Space Mono` 11px, `#f8f8f6`
  - Full width, `box-sizing: border-box`
- Graded row: service selector dropdown (PSA/BGS/CGC) + same stepper + same inputs

**9. Cost Basis** (conditional — only when prices entered)
- Section header style
- Each row: card with finish name + quantity left, buy price + date below; current value + gain/loss right
- Gain color: `oklch(74% 0.14 160)` (positive), `#fb7185` (negative), `#8a8a90` (flat)
- Gain format: `+$18.00 (+4.7%)`

**10. Price Alert**
- "Set price alert" button: full-width secondary outline button (same as "View full set →")
- When active: `background: oklch(72% 0.18 300)`, text `oklch(18% 0.1 300)`, border matches
- Alert form (when expanded): input + "Set alert" primary button (`oklch(72% 0.18 300)` bg)
- "clear alert" text link: `Space Mono` 10px, `#8a8a90`, underlined

**11. For Sale on eBay**
- Section header style
- Each listing row: `background: #48484f`, `border: 1px solid #5e5e66`, `border-radius: 6px`, `padding: 10px`
- Layout: `36×36px` thumbnail (striped placeholder) + title/shipping + price/View→ right-aligned
- Title: `Space Grotesk 600` 12px, `#f8f8f6`, truncated with ellipsis
- Shipping: `Space Mono` 9px, `#8a8a90`
- Price: `Space Mono 700` 14px, `#f8f8f6`
- "View →": `Space Mono` 9px, `oklch(72% 0.18 300)`

#### Sticky CTA (bottom, fixed)
- `background: #3d3d43`, `border-top: 1px solid #5e5e66`, `padding: 12px 18px`
- "Save to collection" button: full-width, `Space Grotesk 700` 13px, `color: oklch(18% 0.1 300)`, `background: #f8f8f6`, no border, `border-radius: 3px`, `padding: 13px`

---

### Desktop — Card Detail (`860px wide panel`)

**Layout:** Rounded panel (`border-radius: 12px`, `border: 1px solid #5e5e66`, `background: #3d3d43`, `overflow: hidden`) inside a centered `860px` container.

#### Desktop Nav Bar
- `padding: 14px 24px`, `border-bottom: 1px solid #5e5e66`
- Left: `←` + breadcrumb `"Collection / {card name}"`, `Space Mono` 11px, `#8a8a90`
- Right: watchlist star + share icon + `"Save to collection"` primary button (white bg)

#### Two-Column Layout
- Left column: `300px` fixed width, `padding: 28px`, `border-right: 1px solid #5e5e66`
- Right column: `flex: 1`, `padding: 28px`, `gap: 24px` between sections
- Both columns equalized to the same height

**Left column contains (top to bottom):**
1. Card image placeholder (`244×340px`)
2. "In your collection" chips (conditional)
3. Set completion card
4. Cost basis section (conditional)
5. Track copies editor (all finish types + graded)
6. Price alert button + form

**Right column contains (top to bottom):**
1. Card identity (name 30px + subtitle)
2. Metadata grid (4 columns: Series, Card #, Set, Type)
3. Price sources (same badge + confidence system as mobile)
4. Price history with range tabs
5. For sale on eBay (single-column stacked list)

**Desktop price source rows** use `padding: 12px 16px` (slightly more than mobile's 14px)

---

## Interactions & Behavior

| Interaction | Behavior |
|-------------|----------|
| TCGplayer tabs | Switches price shown between Market / Low / High price |
| Price history range tabs | Filters chart to 7d / 30d / 90d / All data |
| Watchlist star | Toggles `#65656d` ↔ `oklch(72% 0.18 300)` |
| `−` / `+` stepper | Decrements/increments qty (min 0) |
| Price/date inputs | Stored per finish type; feeds cost basis calculation |
| "Set price alert" | Expands form below button; button bg becomes violet when active |
| "Save to collection" | Confirms save (success message: `oklch(74% 0.14 160)`) |
| "View sold on eBay →" | Opens eBay sold listings |
| "View full set →" | Opens set completion view |

---

## State

| Variable | Type | Default | Notes |
|----------|------|---------|-------|
| `tcgMode` | `'market' \| 'low' \| 'high'` | `'market'` | TCGplayer price selector |
| `historyRange` | `'7d' \| '30d' \| '90d' \| 'All'` | `'30d'` | Price history filter |
| `quantities` | `Record<finish, number>` | `{}` | Copies owned per finish |
| `finishDetails` | `Record<finish, {price, date}>` | `{}` | Buy price + date per finish |
| `gradedQty` | `number` | `0` | Graded copies owned |
| `gradedService` | `'PSA' \| 'BGS' \| 'CGC'` | `'PSA'` | Grading service |
| `gradedPrice` | `string` | `''` | Buy price for graded copy |
| `gradedDate` | `string` | `''` | Purchase date (ISO) |
| `alertActive` | `boolean` | `false` | Price alert enabled |
| `alertPrice` | `string` | `''` | Target alert price |
| `watchlisted` | `boolean` | `false` | Watchlist toggle |

**Cost basis calculation:**
- `gain = (currentPrice - buyPrice) × qty`
- `gainPct = (currentPrice - buyPrice) / buyPrice × 100`
- Show only when `qty > 0` AND `buyPrice` entered

---

## Design Tokens

### Colors
```
Background page:    #38383e
Surface base:       #3d3d43
Surface:            #48484f
Surface high:       #54545b
Border subtle:      #5e5e66
Border muted:       #8a8a90 (used for "owned" highlights)
Border dim:         #65656d

Text primary:       #f8f8f6
Text secondary:     #bdbdc2
Text muted:         #8a8a90
Text dim:           #65656d

Accent violet:      oklch(72% 0.18 300)   — primary brand, eBay badge, active states
Accent violet dark: oklch(18% 0.1 300)    — badge bg, button text on violet
Accent violet mid:  oklch(28% 0.13 300)   — badge border

Success (up):       oklch(74% 0.14 160)   — green, price up, gain
Danger (down):      #fb7185               — red, price down, loss
```

### Typography
```
Display / UI labels:   Space Grotesk, weights 500/600/700
Data / prices / mono:  Space Mono, weights 400/700
Mechanical accent:     Big Shoulders Display 700 — set/card number stamps only
```

### Spacing
- Section gap (mobile): 22px
- Section gap (desktop right col): 24px
- Left column item gap: 16px
- Card internal padding: 12px 14px (mobile), 12px 16px (desktop)
- Page padding (mobile): 20px 18px

### Border radii
```
Panel:        12px
Cards:        8px
Small cards:  6px
Badges:       3px
Buttons:      3px
Inputs:       4px
Steppers:     4px
Chip tags:    4px
```

---

## Assets
- Card image: placeholder only — implement as `ImageSlot` or equivalent, 63:88 aspect ratio (standard card)
- Listing thumbnails: placeholder only — implement as square image slot
- All icons (←, ★, ⬆) are Unicode characters, not icon assets

---

## Files
- `Card Detail.dc.html` — interactive HTML prototype (mobile + desktop views side by side)
- `Card Garage Brand Guidelines.dc.html` — full brand reference (colors, type, components, voice)
