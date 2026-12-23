# Card Garage — Brand Guide

> **Scope & authority.** This documents the **canonical Card Garage brand: the dark theme** (`--cg-*` palette, Space Grotesk / Space Mono). The light theme is a **legacy surface** kept running until it is migrated to the dark identity — it is documented here as legacy, not as an equal brand. Every value below is cited to the file it lives in; if you change a token, update its `file:line` here in the same commit.
>
> Source-of-truth files: `listing-admin/src/styles.css` (tokens), `listing-admin/src/fonts.css` (fonts), `listing-admin/src/theme.ts` (theme switch), `listing-admin/src/palette.ts` (palette switch), `listing-admin/src/SiteHeader.tsx` + its CSS (wordmark), `listing-admin/src/AdminPage.tsx` (chart color→meaning), `docs/design/DESIGN_TOKENS.md` (token index), `docs/brand-guidelines-extracted/design_handoff_card_detail/Card Garage Brand Guidelines.dc.html` (v1 voice/positioning — **partly stale, see §8**).

> **⚠ UI OVERHAUL IN PROGRESS (2026-09-14, branch `09-14-ui-overhaul`, Phase 1).**
> The brand is being reskinned per `docs/decisions/UI_OVERHAUL_PLAN.md`. Landed in Phase 1:
> - **New self-hosted faces** — **Bricolage Grotesque** (display), **Public Sans** (body),
>   **IBM Plex Mono** (numeric/data), replacing Space Grotesk / Space Mono (dark) and Inter /
>   Nunito (light). Applied in BOTH themes via the base `:root` font tokens. See §4.
> - **Semantic-token palette — LOCKED to "Ink + lilac" (2026-09-14 operator decision).** The
>   `--cg-*` (component) and `--sh-*` (header) tokens are defined unconditionally in `:root` (light)
>   and `html[data-theme="dark"]` (dark) using the lilac values. The earlier candidate-palette
>   machinery (`data-palette`, `palette.ts`, the dev `DesignControls` switcher, and the citron/cherry
>   value sets) has been **removed** — there is one palette now. See the palette table below.
> - **Filled-button split:** `--cg-action` / `--cg-action-ink` (filled-button fill + its own
>   foreground) are SEPARATE from `--cg-accent` (text/icon/link). A text accent must never be a
>   button fill without its own paired ink. See §3 and §6.

---

## 1. Brand at a glance

- **Name:** **Card Garage** (`SiteHeader.tsx:533`). This is the one canonical name — see the name-drift note in §8.
- **What it is:** Market intelligence for Pokémon TCG operators and collectors — Pokémon today, other TCGs to follow.
- **Positioning line:** *"Tuned for accuracy, not hype."*
- **Hero line:** *"Skip the estimate. See the trade."*
- **Feel:** Precise and trustworthy without going clinical or corporate — just enough workshop/garage character to feel like a real place, not a spreadsheet.

The brand promise is **receipts, not vibes**: real sold evidence over estimates. Green in the UI literally means "real sold / a gain"; asking-price estimates are always labeled as such. The visual identity has to keep earning that trust — don't decorate in ways that overstate certainty.

---

## 2. Voice & tone

Source: v1 brand HTML §04 (`docs/brand-guidelines-extracted/design_handoff_card_detail/Card Garage Brand Guidelines.dc.html`).

Precise, "receipts-not-vibes", confident, plain-spoken, a little wry.

**Do**
- State what the data is and where it came from ("eBay sold average", "asking prices only", "no sold comps yet").
- Be concise and concrete. Numbers carry the message; copy frames it.
- Allow light workshop character ("Skip the estimate. See the trade.").
- Stay honest about uncertainty — an estimate is called an estimate.

**Don't**
- Use hype: ~~"skyrocketing!"~~, ~~"don't miss out!"~~, ~~"🚀 to the moon"~~.
- Use clinical fintech / corporate jargon ("leverage synergies", "actionable insights at scale").
- Use cartoon mascots or emoji-as-personality.
- Call an asking price a "sold" price (this is a brand-trust rule, enforced in code — see `soldCompSource.ts`, `soldMetaDescriptionPhrase()`).

**Example copy**
- Good: "eBay sold average $42 · 6 comps · 4 days ago"
- Good: "Asking prices only — no confirmed sales yet"
- Bad: "🔥 Charizard is EXPLODING right now — grab it before it's gone!"

---

## 3. Color

### Canonical dark palette (`--cg-*`)

Defined in `listing-admin/src/styles.css` under `html[data-theme="dark"]` (`styles.css:1317`–`1338`).

| Token | Value | Role |
|---|---|---|
| `--cg-bg` | `#38383e` | Page background (surface 1 of max 2) |
| `--cg-surface` | `#48484f` | Cards / panels (surface 2) |
| `--cg-surface-hi` | `#54545b` | Raised / hover surface |
| `--cg-border` | `#5e5e66` | Borders, dividers |
| `--cg-text` | `#f8f8f6` | Primary text |
| `--cg-text-muted` | `#bdbdc2` | Muted body copy (~4.9–6.2:1 — use the *lightest* muted token, never dimmer; invariant #10) |
| `--cg-select-chevron` | data-URI chevron, stroke `#bcb2ce` (light `:root`: `#696276`) | The `ui/Select` dropdown arrow — a data URI can't read `currentColor`, so it is one token per theme, stroked in that theme's `--cg-text-muted` |
| `--cg-label` | `oklch(70% 0.1 240)` ≈ sky blue | Section labels & stat headings |
| `--cg-meta` | `oklch(62% 0.08 240)` ≈ muted sky | Supporting metadata (timestamps, set info, secondary counts) |
| `--cg-accent` | `oklch(72% 0.18 300)` ≈ `#b786ff` violet | **Primary action**; booster boxes in charts |
| `--cg-accent-hover` | `oklch(82% 0.14 300)` | Accent hover (lighter violet) |
| `--cg-success` | `oklch(74% 0.14 160)` ≈ `#47c58c` green | **Price-up / real-sold evidence / Elite Trainer Boxes only** |
| `--cg-danger` | `#fb7185` | Price-down |
| `--cg-accent-gray` | `#b8b8b8` | Neutral / descending remainder of a breakdown |
| `--cg-tcg-accent` | → `--cg-accent` | **Single swap point** for a future non-Pokémon TCG. Pokémon = violet; a new TCG overrides only this token + its label (`styles.css:1336`–`1338`). |

### New semantic tokens (UI overhaul, Phase 1)

Added for the handoff, defined per palette × theme in `styles.css` (the palette-token
section after the base `:root`). Derived extras (`--cg-accent-hover`, `--cg-action-hover`,
`--cg-label`, `--cg-meta`, `--cg-surface-hi`, `--cg-accent-gray`, `--cg-tcg-accent`) are now
computed **once** from the core tokens (in a trailing `:root` block) so they follow the active
palette and theme — the dark block no longer hardcodes them.

| Token | Role |
|---|---|
| `--cg-action` | Filled-button / filled-control **background** (lilac `#c9afff` light / `#ceb2ff` dark) |
| `--cg-action-ink` | Foreground **on** `--cg-action` (its paired dark/light ink) |
| `--cg-accent-soft` | Tinted accent fill (pressed chip, focus ring, header tint) |
| `--cg-photo` | Art-mat background behind card imagery |
| `--cg-trim` | Garage trim stripe |
| `--cg-petrol` | Dark structural accent (top rules, brand-gradient end) |
| `--cg-label-bg` | Compartment / label chip background (distinct from `--cg-label`, a text color) |
| `--cg-chart-purple` / `-orange` / `-blue` | Chart series hues |
| geometry: `--radius-panel 8px` / `--radius-control 5px` / `--radius-search 7px` / `--radius-art 6px` | Panel / control / search / artwork radii |

**`--cg-action` vs `--cg-accent` (must preserve):** filled buttons/CTAs and filled selected states
use `--cg-action` + `--cg-action-ink`; text, links, icons and borders use `--cg-accent`. Reusing the
text accent as a fill without its own foreground fails contrast on cherry (and on any palette whose
accent is dark-in-light / bright-in-dark).

### Palette — Ink + lilac (LOCKED 2026-09-14)

The single palette, defined for light + dark. No `data-palette` attribute, no switcher — the values
live in `:root` / `html[data-theme="dark"]` in `styles.css`.

| | Light | Dark |
|---|---|---|
| bg / surface | `#f3f2f7` / `#ffffff` | `#191623` / `#252031` |
| text / muted | `#272338` / `#696276` | `#f4efff` / `#bcb2ce` |
| border | `#e0dce9` | `#42364f` |
| accent (text/link) | `#6243a8` | `#ceb2ff` |
| action / action-ink (button) | `#c9afff` / `#322046` | `#ceb2ff` / `#322046` |
| success / danger | `#246d55` / `#af3c68` | `#87d5b5` / `#ffa4c5` |
| danger-ink | `#ffffff` | `#42212f` |
| trim / petrol | `#c9afff` / `#403251` | `#ceb2ff` / `#c2b0d5` |

Exact per-token values live in `styles.css`.

### Color-meaning rules (must preserve)

- **Green = a positive/verified thing only** — price-up, real sold evidence, or (in sealed charts) Elite Trainer Boxes. **Never use green for a non-gain.**
- **Violet = primary action** and booster boxes in charts.
- **Grays = the descending remainder** of a breakdown, and "no usable baseline" (absence of data, deliberately gray; `GUARD_BAND_COLORS`).
- **Max two background surfaces per view** (`--cg-bg` + `--cg-surface`).
- **Chart colors bind to MEANING, never to rank.** `GUARD_BAND_COLORS` maps band semantics to `--gw-*` series tokens (`GUARD_BAND_COLORS` in `AdminPage.tsx`); two hues + a neutral, CVD-checked.
- **Dark chart hues sit ~2.71 contrast (a WARN):** every bar / column / legend row **must print its own value** and a table view must exist. Do not strip those labels.
- **Alerts indicator is intentionally muted purple, NOT red** — an alert is not an error.

### Light theme (LEGACY — do not extend)

The light `:root` block (`styles.css:40`–`46`, tokens above) uses **Inter** (body/mono) + **Nunito** (display), `--pk-*` violet ramps and slate neutrals. It is a legacy surface pending migration to the dark identity. **Do not treat it as a co-equal brand; do not invest new brand work here.** The dark block deliberately remaps the legacy `--pk-*` / `--neutral-*` aliases onto `--cg-*` values (`styles.css:1340`–`1378`) so shared components render on-brand in dark without per-component rewrites.

---

## 4. Typography

Self-hosted, OFL-licensed woff2 in `listing-admin/public/fonts/`, declared in `listing-admin/src/fonts.css`.

### Canonical (both themes, UI overhaul — base `:root` and re-asserted in the dark block)

| Token | Family | Use |
|---|---|---|
| `--font-body` | **Public Sans** | Body text |
| `--font-display` | **Bricolage Grotesque** | Headings, display, buttons, header chrome |
| `--font-mono` | **IBM Plex Mono** | Prices, tables, data, the kicker (keep `font-variant-numeric: tabular-nums`) |

**Weights bundled** (`fonts.css`, self-hosted woff2, latin + latin-ext, `font-display: swap`):
Bricolage Grotesque 400 / 500; Public Sans 400 / 500; IBM Plex Mono 400 / 500.

The old Space Grotesk / Space Mono (dark) and Inter / Nunito (light) `@font-face` blocks + woff2
files are **retained for now** (no token references them; cleanup is a later overhaul phase).

### ⚠ Retired: mechanical / condensed display face

`--font-mechanical` (**Big Shoulders Display**) was **removed 2026-07-25** — it read poorly at every size it shipped at (`styles.css:1384`–`1388`; CLAUDE.md invariant #10). The token, its `@font-face` blocks, and the woff2 files are gone. **Do not reintroduce a condensed display face.** Any surface that once used it now uses `--font-display`. The v1 brand HTML and the Card Detail handoff still reference Big Shoulders — those references are **STALE** (see §8).

---

## 5. Logo / wordmark

Built in `SiteHeader.tsx:530`–`536`; styled in `styles.css:10580`–`10608`.

- **CG glyph** (`.cg-sh-glyph`, `styles.css:10580`): a 34×34 squircle (`border-radius: 8px`), gradient fill `--sh-brand-grad` (`linear-gradient(150deg, oklch(56% 0.16 300), oklch(38% 0.1 340))` in dark, `styles.css:10559`), white-ish glyph text, letters "CG" in **Space Mono 700, 13px**. Mobile variant is 30×30 / 11px (`styles.css:10891`).
- **Wordmark** (`.cg-sh-brand-name`, `styles.css:10594`): "Card Garage" — Space Grotesk **700 / 15px**, letter-spacing `-0.01em`.
- **Kicker** (`.cg-sh-brand-kicker`, `styles.css:10595`): "COLLECTION TRACKER" — Space Mono **700 / 8px**, letter-spacing `.14em`, muted (`--sh-text-2`).
- **PRO badge** (`.cg-sh-pro`, `SiteHeader.tsx:252`, `styles.css:10597`): `◆ PRO` — Space Mono 700 / 9px, letter-spacing `.08em`, on the accent background (`--sh-accent-bg`, `oklch(72% 0.18 300)` in dark). Shown only for paid users. (Upgrade CTA elsewhere: `◆ UPGRADE TO PRO`, `SiteHeader.tsx:403`.)

### "Garage Certified" stamp (dormant)

`.garage-certified-stamp` (`styles.css:2581`): rotated `-4deg`, `1.5px` violet border, `border-radius: 3px`, Space Grotesk 700 uppercase, letter-spacing `.06em`, violet text. **Defined but not wired to any component** — reserved for a future verified/certified-condition indicator. **Use sparingly; never as a default badge on every card.**

---

## 6. Radii, buttons, surfaces

- **Radii** (both themes, `styles.css:40`–`42`): `--radius-sm 6px`, `--radius-md 10px`, `--radius-lg 14px`.
- **Dark buttons** (`styles.css:1399`–`1409`): `--btn-radius: 3px`, **flat violet fill** (`--btn-bg: --cg-accent`), **no gradient, no border**, `--font-display` (Space Grotesk) **weight 700**, white text (`#f8f8f6`). Hover swaps `--btn-bg` → `--cg-accent-hover` (`styles.css:1421`). Secondary button: transparent bg, `1.5px` border. (The glyph squircle at 8px and the PRO badge at 7px are the deliberate exceptions to the 3px button radius.)
- **Surfaces:** two per view max — `--cg-bg` page, `--cg-surface` panels, `--cg-surface-hi` for raised/hover only.

---

## 7. Do / Don't checklist

**Do**
- Use `--cg-*` tokens; never hardcode a hex that duplicates one.
- Route any future non-Pokémon TCG accent through `--cg-tcg-accent` only.
- Reserve green for gains / real sold evidence; reserve violet for primary action.
- Print a value on every chart mark and legend row (dark contrast is a WARN).
- Keep copy precise, plain, occasionally wry.
- Use `--font-mono` (Space Mono) for prices and tabular data.

**Don't**
- Reintroduce Big Shoulders / any condensed display face (invariant #10).
- Use green for anything that isn't a gain / verified sold.
- Show more than two background surfaces in one view.
- Call an asking price "sold".
- Add hype copy, mascots, or fintech jargon.
- Stamp `.garage-certified-stamp` on default content.
- Build new brand work on the legacy light theme.
- Bind chart colors to rank instead of meaning.

---

## 8. Known issues & migration notes

- **Name drift (unenforced).** `listing-admin/index.html:6` `<title>` still reads **"TCG Card Research — Price"** — a third name. Canonical is **"Card Garage"** (`SiteHeader.tsx:533`). Nothing in the codebase enforces the product name; fix the title and audit for other stragglers.
- **Two visual identities split by theme.** The app currently ships **legacy light (Inter/Nunito, `--pk-*` + slate)** and **canonical dark (`--cg-*`, Space Grotesk/Space Mono)**. Target state is one identity (dark's) across both `data-theme` values; the dark block's `--pk-*`/`--neutral-*` remap (`styles.css:1340`+) is the interim bridge, not the destination. Theme is chosen in `theme.ts` (localStorage key `listing-admin-theme`, falling back to `prefers-color-scheme`).
- **Stale Big Shoulders references.** The v1 brand HTML (`docs/brand-guidelines-extracted/design_handoff_card_detail/Card Garage Brand Guidelines.dc.html`) and the Card Detail handoff still cite a mechanical/condensed face. Those font references are **stale** — the retirement (§4) supersedes them. The v1 HTML's **voice/positioning §04 remains valid**; only its typography is out of date.
