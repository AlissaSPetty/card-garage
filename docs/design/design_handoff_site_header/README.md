# Handoff: Card Garage — Global Site Header

## Overview
A global top navigation header for **Card Garage**, a trading-card collection-tracking web app. It is the persistent chrome that sits above every page (My Collection, Deals, Price alerts, Settings). This handoff covers the desktop header (1440), its interactive states, and the mobile chrome (top app bar, bottom tab bar, and slide-in nav drawer), each in both **Free** and **Pro** account states.

## About the Design Files
The files in this bundle are **design references created in HTML** — prototypes that show the intended look and behavior. They are **not** production code to copy directly. The task is to **recreate these designs in the target codebase's existing environment** (React, Vue, SwiftUI, etc.) using its established components, tokens, and patterns. If there is no environment yet, choose the most appropriate framework and implement there.

`Site Header.dc.html` is authored in a small in-house component runtime (an `x-dc` template + a `Component` logic class). Treat it as a spec of markup + computed styles, not as a library to import. `site-header-all-versions.html` is a **static, self-contained render** of every variant — open it in any browser to see the exact target pixels offline.

## Fidelity
**High-fidelity.** Final colors, typography, spacing, radii, and interaction states are all specified below and are exact. Recreate pixel-for-pixel using the codebase's own primitives.

## Design Tokens

### Color
| Token | Value | Use |
|---|---|---|
| Accent (purple) | `oklch(72% 0.18 300)` | active nav, badges, primary CTAs, PRO badge, focus rings |
| Accent hover | `oklch(82% 0.14 300)` | hover on solid accent buttons |
| Accent-on-dark text | `oklch(18% 0.1 300)` | text/icon on solid accent fills |
| Accent tint | `oklch(72% 0.18 300 / .12–.18)` | soft badge/row backgrounds |
| Page background | `#26262a` | app canvas |
| Header surface | `#2b2b30` | the header bar itself |
| Header border | `#3f3f47` | header bottom border / outline |
| Inset surface | `#232327` | search field, icon buttons, account chip |
| Card surface | `#38383e` | dropdown/drawer panels |
| Card surface alt | `#3d3d43` | panel headers, hover |
| Divider | `#48484f` | internal separators |
| Border | `#5e5e66` | panel & control borders |
| Text primary | `#f8f8f6` | titles, active labels |
| Text secondary | `oklch(62% 0.08 240)` | inactive nav, meta, placeholders |
| Text tertiary | `#8a8a94` / `#bdbdc2` | carets, hints, captions |
| Text on panel | `#dcdce2` | menu/drawer item labels |
| Sign-out red | `oklch(76% 0.1 25)` text · `oklch(70% 0.17 25)` icon | destructive action only |
| Upgrade gradient | `linear-gradient(150deg, oklch(38% 0.11 300), #3d3d43)`, border `oklch(46% 0.1 300)` | free-tier upgrade rows |
| Avatar / brand gradient | `linear-gradient(150deg, oklch(56% 0.16 300), oklch(38% 0.1 340))` | brand glyph, avatar |

> Note: the alerts indicator was intentionally moved **off** red to the muted purple tint so it does not read as an error. Keep it purple.

### Typography
Two families, both Google Fonts:
- **Space Grotesk** (400/500/600/700) — all UI text, labels, headings.
- **Space Mono** (400/700) — numbers, badges, uppercase micro-labels, CTA text, the brand glyph "CG", key hints.

Key sizes: brand wordmark 15/700; brand kicker "COLLECTION TRACKER" 8/700 Mono, letter-spacing .14em; nav labels 13 (active 600, inactive 500); badges 9 Mono/700; search placeholder 12–13/500; account name 12–13/600; menu items 13/500; micro captions 10 Mono/700 letter-spacing ≈ .08–.12em.

### Spacing / radius / shadow
- Desktop header height **64px**, horizontal padding **28px**, gap between brand/nav/search/account **26px**.
- Mobile top bar padding **11px 14px 13px**; two stacked rows, **11px** gap.
- Radii: header controls 7–8px; panels 11–12px; pills/badges 8–10px; avatar 50% (44px avatars in panels use 11px squircle); brand glyph 8–9px.
- Popover/drawer shadow: `0 18px 44px rgba(0,0,0,.5)`. Sticky-header scrolled shadow: `0 10px 26px rgba(0,0,0,.45)`.
- Drawer width **312px**; scrim `rgba(18,18,20,.62)`.

## Screens / Views

### 1. Desktop header (1440) — persistent
- **Layout:** single 64px flex row. Left → right: brand block (glyph + wordmark/kicker), `PRO` badge (Pro only), primary `<nav>`, flexible spacer, 285px search field, account area.
- **Brand:** 34px gradient squircle with "CG" (Space Mono 13/700) + "Card Garage" 15/700 and "COLLECTION TRACKER" kicker.
- **PRO badge (Pro only):** solid accent fill, dark text, `◆ PRO`, 9px Mono, padding 7×11, radius 7. Sits right after the brand.
- **Nav items** (`My Collection`, `Deals`, `Price alerts`): full-height, 0×15 padding, 2px bottom border in accent when active (else transparent). Active label `#f8f8f6`/600, inactive `oklch(62% .08 240)`/500.
  - `My Collection` has a **caret ▾** — it is a dropdown trigger (see state 3).
  - `Deals` has a soft-purple count badge (`9`).
  - `Price alerts` has a soft-purple pill badge (`2`) = unread triggered alerts.
- **Search:** 285px inset field, `⌕` + placeholder "Search cards, sets, sealed…" + `/` keyboard-hint chip.
- **Account area:**
  - *Pro:* chip = 30px avatar "S" + "Sam" + `▾`, bordered, inset background.
  - *Free:* solid accent **`◆ UPGRADE TO PRO`** button + bare 36px avatar (no chip, no PRO badge).
- **Sticky behavior:** header is `position: sticky; top: 0`. On scroll (scrollTop > 4) it gains the scrolled shadow `0 10px 26px rgba(0,0,0,.45)` with a 150ms transition.

### 2. Account menu (desktop, opens from account area)
278px panel, card surface, dropped from the account chip (top ≈ 70, right ≈ 28). Contents top→bottom:
1. Header row: 44px squircle avatar, "Sam Ortega" + "sam@email.com" (Mono), plan pill (`PRO` solid / `FREE` outline).
2. *(Free only)* Upgrade row (gradient) with `UPGRADE` button.
3. Items: **Settings**, **Plan & billing** (trailing `PRO`/`FREE` tag), **Shared collection** (`↗`), **Help & feedback** (`?`). Each: 22px mono icon in accent + 13/500 label.
4. Divider, then **Sign out** (red text + `⏻`).

### 3. My Collection dropdown (desktop)
Opens under the `My Collection` nav item (caret flips ▾→▴). 236px panel: micro-label "VIEW", then two selectable rows:
- **Singles** — meta "418 cards" — selected (accent dot, `#f8f8f6`/600 label, accent meta, trailing `✓`).
- **Sealed** — meta "31 products" — idle (grey dot, `#dcdce2` label).
Selecting switches the collection sub-view (the Singles/Sealed toggle that already exists inside the Collection page).

### 4. Mobile top app bar (390) — persistent
Two stacked rows in one `#2b2b30` bar:
- Row 1: brand glyph + wordmark (flex:1), `PRO` badge (Pro only), 34px avatar.
- Row 2: **full-width prominent search field** (`⌕` + "Search cards, sets, sealed…"), 10px radius, inset background.

### 5. Mobile bottom tab bar (390) — persistent
Fixed to bottom, `#2b2b30`, top border `#3f3f47`, padding `8px 6px 18px` (last value = safe-area). Four equal tabs: **Collection ▤**, **Deals ◈**, **Alerts ◔**, **Settings ⚙**. Active tab = accent icon+label (label 700); inactive = `oklch(58% .06 240)`. The **Alerts** tab shows a small accent dot at top-right when there are unread alerts. Icon 20px Mono, label 10.

### 6. Mobile nav drawer (390)
Right-side 312px drawer over a `rgba(18,18,20,.62)` scrim.
- Header: 44px avatar + "Sam Ortega" + email + `✕`.
- **My Collection** row (active tint) with caret ▾, then indented (padding-left 40) **Singles** (selected, `✓`) and **Sealed** sub-rows.
- Divider, then **Deals** (`9 new`) and **Price alerts** (`2`) rows.
- Divider, then **Settings**.
- *(Free only)* gradient **Collector Pro** upgrade card near the bottom.
- Footer: **Sign out** (red).

## Interactions & Behavior
- **Nav click** → route to the page; set that item active (accent underline on desktop, accent icon+label on the mobile tab bar).
- **My Collection caret / row** → toggle the Singles/Sealed dropdown (desktop) or expand sub-rows (drawer); picking one sets the collection sub-view and closes the menu.
- **Account chip / avatar** → toggle account menu (desktop) or open the drawer (mobile). Dismiss on outside click / `Esc`.
- **Search** → focusable; `/` is a global shortcut hint to focus it (desktop). Mobile: tapping the field opens search (full-screen search view — not designed here, define in-app).
- **Sticky header** → sticks to top; adds shadow once the page scrolls beneath it (150ms transition).
- **Upgrade CTA** (free) → open the plan/upgrade flow (lives in Settings → Plan & billing).
- Hover states: bordered controls lighten border `#5e5e66 → #8a8a94`; menu/drawer rows get a subtle surface hover; solid accent buttons go to `oklch(82% .14 300)`.

## State Management
- `activePage`: `'collection' | 'deals' | 'alerts' | 'settings'` — drives active nav/tab styling.
- `plan`: `'free' | 'pro'` — toggles the PRO badge / upgrade CTA, the account-menu & drawer upgrade rows, and the plan pill. **The header does not fetch this** — it should read the current user/plan from the app's auth/session store.
- `collectionSubView`: `'singles' | 'sealed'` — the selected option in the My Collection dropdown; shared with the Collection page's existing toggle.
- Ephemeral UI: `accountMenuOpen`, `collectionMenuOpen`, `drawerOpen`, `scrolled` (from a scroll listener), search focus.
- Badge counts (`deals: 9`, unread `alerts: 2`) are placeholders — wire to real data; handle zero-states (hide badge/dot when 0).

## Responsive behavior
- ≥ ~1100px: full desktop header as specified.
- Small laptop/tablet (~768–1100): not explicitly designed — collapse gracefully (the search can shrink or become an icon; nav can tighten). Confirm the exact breakpoint with design.
- ≤ ~430px: mobile — two-row top bar + bottom tab bar; nav lives in the drawer and the tab bar.

## Assets
No raster assets. The brand glyph ("CG") and avatars are CSS gradients + text — swap for the real logo/user avatar when available. All glyph "icons" (`▤ ◈ ◔ ⚙ ⌕ ↗ ⏻ ◆ ✓ ✕ ▾`) are Unicode placeholders standing in for the codebase's real icon set — replace with proper icons (collection/grid, deals/tag, bell, gear, search, share, power, diamond, check, close, chevron).

## Files
- `Site Header.dc.html` — source prototype (template + logic; `activePage` & `plan` are the tweakable props).
- `site-header-all-versions.html` — self-contained static render of every variant (desktop Pro/Free + states, mobile Pro/Free + drawers). Open in a browser; no build step.
- `support.js` — runtime needed only to open the `.dc.html` prototype locally; not part of the design.
