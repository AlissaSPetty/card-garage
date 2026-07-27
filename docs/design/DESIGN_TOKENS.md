# Design Tokens — Fonts & Colors

Extracted 2026-07-25 from `listing-admin/src/styles.css` and `listing-admin/src/fonts.css`.
**Those files are the source of truth** — this doc is a readable index of them. If they
disagree, the CSS wins; update this file in the same change.

The design system is **theme-split**: light and dark mode don't just swap colors, they swap
typefaces too. Light mode is the original Inter/Nunito "Pokémon dashboard" look; dark mode is
the Card Garage brand refresh (Space Grotesk / Space Mono, neutral-gray base, violet accent).

---

## Fonts

| Token | Light mode | Dark mode |
|---|---|---|
| `--font-body` | `"Inter", system-ui, -apple-system, sans-serif` | `"Space Grotesk", "Inter", system-ui, sans-serif` |
| `--font-display` | `"Nunito", "Inter", sans-serif` | `"Space Grotesk", "Nunito", "Inter", sans-serif` |
| `--font-mono` | `"Inter", system-ui, -apple-system, sans-serif` (not actually mono) | `"Space Mono", "Inter", system-ui, monospace` |

### Self-hosted files

All OFL-licensed, self-hosted as woff2 in `listing-admin/public/fonts/` (latin + latin-ext
subsets, `font-display: swap`). Downloaded 2026-07-19 from the css2 URL that was previously
render-blocking in `index.html`. Regenerate by re-running the css2 fetch with a modern-Chrome
User-Agent if families or weights change.

| Family | Weights |
|---|---|
| Inter | 400, 500, 600, 700 |
| Nunito | 700, 800 |
| Space Grotesk | 500, 600, 700 |
| Space Mono | 400, 700 |

### Retired: no mechanical/condensed display face

`--font-mechanical` (Big Shoulders Display) was **removed 2026-07-25** by operator decision —
the token, its three usages, its four `@font-face` blocks, and the
`public/fonts/big-shoulders-display-*.woff2` files. It read worse than its measured contrast
ratio suggested at every size it shipped at. Do not reintroduce a condensed display face.
See CLAUDE.md invariant #10.

---

## Colors — light mode (`:root`)

### Accents

The `--pk-*` names are **legacy**. The values were re-tuned to violet (oklch hue 300), so the
"blue" and "yellow" tokens are both violet ramps now; only orange / red / green still match
their names. Hex column is an approximate sRGB conversion for reference — the CSS ships oklch.

| Token | Value | ≈ hex |
|---|---|---|
| `--pk-blue-900` | `oklch(32% 0.07 300)` | `#392a51` |
| `--pk-blue-800` | `oklch(46% 0.19 300)` | `#6b30af` |
| `--pk-blue-700` | `oklch(54% 0.19 300)` | `#824aca` |
| `--pk-blue-600` | `oklch(62% 0.18 300)` | `#9867e1` |
| `--pk-blue-100` | `oklch(93% 0.05 300)` | `#ede1ff` |
| `--pk-blue-50` | `oklch(96.5% 0.03 300)` | `#f6efff` |
| `--pk-yellow-500` | `oklch(72% 0.18 300)` | `#b786ff` |
| `--pk-yellow-400` | `oklch(82% 0.14 300)` | `#d2aeff` |
| `--pk-yellow-100` | `oklch(94% 0.05 300)` | `#f0e4ff` |
| `--pk-orange-500` | `#ea580c` | — |
| `--pk-orange-100` | `#ffedd5` | — |
| `--pk-green-700` | `oklch(52% 0.14 160)` | `#00804c` |
| `--pk-green-100` | `#dcfce7` | — |
| `--pk-red-700` | `#b91c1c` | — |
| `--pk-red-100` | `#fee2e2` | — |

### Neutrals (Tailwind slate)

| Token | Value |
|---|---|
| `--neutral-950` | `#0f172a` |
| `--neutral-900` | `#1e293b` |
| `--neutral-800` | `#334155` |
| `--neutral-700` | `#334155` |
| `--neutral-600` | `#475569` |
| `--neutral-500` | `#64748b` |
| `--neutral-400` | `#94a3b8` |
| `--neutral-200` | `#e2e8f0` |
| `--neutral-100` | `#f1f5f9` |
| `--neutral-50` | `#f8fafc` |

### Surfaces

| Token | Value |
|---|---|
| `--surface` | `#ffffff` |
| `--bg-page` | `#f0f4f8` |
| `--border-subtle` | `rgba(30, 58, 95, 0.12)` |

The page background also carries two violet radial-gradient washes at
`oklch(72% 0.18 300 / 0.10)` (top-right) and `oklch(62% 0.18 300 / 0.06)` (bottom-left), with
`background-attachment: fixed`.

---

## Colors — dark mode (`html[data-theme="dark"]`)

The Card Garage brand set: neutral gray UI base + violet/light-gray accent pair, TCG-agnostic
(violet is specifically *today's* Pokémon accent).

| Token | Value | ≈ hex | Role |
|---|---|---|---|
| `--cg-bg` | `#38383e` | — | page background |
| `--cg-surface` | `#48484f` | — | cards |
| `--cg-surface-hi` | `#54545b` | — | raised surface |
| `--cg-border` | `#5e5e66` | — | borders |
| `--cg-text` | `#f8f8f6` | — | body text |
| `--cg-text-muted` | `#bdbdc2` | — | muted copy (~4.9–6.2:1) |
| `--cg-label` | `oklch(70% 0.1 240)` | `#60a7d6` | sky-blue section labels, stat headings |
| `--cg-meta` | `oklch(62% 0.08 240)` | `#578db2` | supporting metadata (timestamps, set info) |
| `--cg-accent` | `oklch(72% 0.18 300)` | `#b786ff` | violet primary |
| `--cg-accent-hover` | `oklch(82% 0.14 300)` | `#d2aeff` | hover state |
| `--cg-success` | `oklch(74% 0.14 160)` | `#47c58c` | success |
| `--cg-danger` | `#fb7185` | — | danger |
| `--cg-accent-gray` | `#b8b8b8` | — | light-gray secondary accent |
| `--cg-tcg-accent` | → `--cg-accent` | — | **the single swap point for a future non-Pokémon TCG** |

### Remapped neutrals

Dark mode re-points the shared `--neutral-*` scale at the brand grays so light-mode-authored
rules keep working:

| Token | Dark value |
|---|---|
| `--neutral-950` | `var(--cg-text)` |
| `--neutral-900` | `#ededee` |
| `--neutral-800` | `#d3d3d8` |
| `--neutral-700` | `var(--cg-text-muted)` |
| `--neutral-600` | `var(--cg-text-muted)` |
| `--neutral-500` | `var(--cg-text-muted)` |
| `--neutral-400` | `#7a7a80` |
| `--neutral-200` | `var(--cg-border)` |
| `--neutral-100` | `var(--cg-surface)` |
| `--neutral-50` | `var(--cg-bg)` |

`--neutral-600` / `--neutral-500` collapsing onto `--cg-text-muted` is a **deliberate
accessibility fix, not an alias of convenience**: both previously sat at ~3.2:1 against
`--cg-surface` (worse against `--cg-bg`), too dim for small muted copy such as the Hot 24
tile's set/rarity subtitle. They're kept as distinct tokens in case a future need re-splits
them. Small muted copy must use the *lightest / most legible* text-muted token, never a
dimmer one (CLAUDE.md invariant #10).

### Remapped accents

| Token | Dark value |
|---|---|
| `--pk-blue-900` | `var(--cg-text)` |
| `--pk-blue-800` | `#8f8f8f` |
| `--pk-blue-700` | `#b8b8b8` |
| `--pk-blue-600` | `#cfcfcf` |
| `--pk-blue-100` | `rgba(184, 184, 184, 0.22)` |
| `--pk-blue-50` | `rgba(184, 184, 184, 0.14)` |
| `--pk-yellow-500` | `var(--cg-tcg-accent)` |
| `--pk-yellow-400` | `var(--cg-accent-hover)` |
| `--pk-yellow-100` | `oklch(72% 0.18 300 / 0.14)` |
| `--pk-orange-500` | `#fbbf24` |
| `--pk-orange-100` | `rgba(251, 191, 36, 0.18)` |
| `--pk-green-700` | `var(--cg-success)` |
| `--pk-green-100` | `oklch(74% 0.14 160 / 0.2)` |
| `--pk-red-700` | `var(--cg-danger)` |
| `--pk-red-100` | `rgba(251, 113, 133, 0.18)` |

Plus `--surface` → `--cg-surface`, `--bg-page` → `--cg-bg`, `--border-subtle` → `--cg-border`.

### Button skin (dark only)

Brand guidelines §03 — flat violet accent, no gradient or border.

| Token | Value |
|---|---|
| `--btn-padding` | `11px 22px` |
| `--btn-radius` | `3px` |
| `--btn-border` | `none` |
| `--btn-bg` | `var(--cg-accent)` (hover swaps to `--cg-accent-hover`) |
| `--btn-text` | `#f8f8f6` |
| `--btn-font` | `var(--font-display)` |
| `--btn-font-weight` | `700` |
| `--btn-secondary-bg` | `transparent` |
| `--btn-secondary-text` | `var(--cg-text)` |
| `--btn-secondary-border` | `1.5px solid var(--cg-border)` |
| `--btn-secondary-bg-hover` | `rgba(255, 255, 255, 0.05)` |

Hover swaps the `--btn-bg` custom property rather than the `background` rule, so only buttons
whose background comes from `--btn-bg` are affected — buttons that reset their own appearance
with a more specific class (toggle rows, icon buttons) keep their own styling, same as light
mode.

---

## Chart palette (`--gw-*`)

Used by the guard-rejection widget on `/admin`. Two categorical hues + a neutral, bound to
**meaning** (via `GUARD_BAND_COLORS`) and never to rank; magnitude bars/columns use one
sequential hue with the leader in `--gw-series-1` and the rest in the de-emphasis step
`--gw-series-1-dim` (an ordinal pair: single hue, monotone lightness).

| Token | Light | Dark |
|---|---|---|
| `--gw-series-1` | `#824aca` | `#a473ee` |
| `--gw-series-1-dim` | `#ae96da` | `#846cad` |
| `--gw-series-2` | `#ea580c` | `#df6c32` |
| `--gw-neutral` | `var(--neutral-400)` | `#8f8f98` |
| `--gw-track` | `var(--neutral-200)` | `var(--cg-border)` |
| `--gw-surface` | `var(--surface)` | (inherits) |

Validated with the dataviz validator against this app's real surfaces (`#ffffff` and
`--cg-surface #48484f`). Light passes every gate; **dark passes separation and band but sits
at 2.71–2.73 contrast — a WARN that obligates visible labels**, which is why every bar,
segment and legend row prints its own value and a table view exists. Do not strip those
labels. Do not casually change these conventions.

---

## Other primitives

| Token | Light | Dark |
|---|---|---|
| `--radius-sm` | `6px` | (same; dark buttons override to 3px) |
| `--radius-md` | `10px` | (same) |
| `--radius-lg` | `14px` | (same) |
| `--shadow-sm` | `0 1px 2px rgba(15,23,42,.06)` | `0 1px 2px rgba(0,0,0,.35)` |
| `--shadow-md` | `0 4px 14px rgba(15,23,42,.08)` | `0 6px 20px rgba(0,0,0,.4)` |
| `--shadow-card` | `0 2px 8px rgba(30,58,95,.06), 0 1px 2px rgba(15,23,42,.04)` | `0 2px 10px rgba(0,0,0,.32)` |

Base layout: `line-height: 1.5`, body `max-width: 1180px` centered, padding
`1.25rem 1rem 2.5rem`.

---

## Open — take a deeper dive into the design rules

- [ ] **Settle the rules that apply across every surface.** This file indexes tokens, and the
      other docs below cover specific surfaces, but nothing states what must hold *everywhere*
      — so drift is only ever caught when someone happens to look at a page. Worth settling:

      - **The product name** and where it may appear.
      - **Page-chrome anatomy** (header / brand / nav), and whether it should be one shared
        component rather than copy-pasted into every page — today each route hand-rolls
        `<header className="app-header">`, which is exactly how the drift below survived.
      - **Browser-surfaced strings** — `<title>`, meta, favicon — which no design doc covers.
      - **Empty, loading, error and free-tier-lock treatments.** The `/collection` rebuild
        shipped four of these with invented treatments marked "Not yet designed"; see
        `docs/COLLECTION_DETAIL_TEST_PLAN.md`.
      - **Which decisions are brand-level** (needing sign-off) vs. component-level.

### The example this came from — brand-name drift, 2026-07-27

Found during the magic-link password browser pass. Five routes (`/settings`, `/billing`,
`/alerts`, `/deals`, set-completion) and both loading gates (`App.tsx`,
`PersistHydrationGate.tsx`) rendered the brand as **"Pokemon Cards"**, while the dashboard,
auth pages and `/collection` rendered **"Card Garage"** — from *identical* markup
(`<Link to="/" className="app-title-link">`), so it was a stale string rather than a styling
difference. A user saw one name on the dashboard and a different one after a single click.

All seven were changed to "Card Garage" the same day. **Nothing enforces it**, which is the
actual gap this pass should close. Two related strings were deliberately left alone as brand
decisions rather than bug fixes, and belong in the pass:

1. `listing-admin/index.html` `<title>` is still **"TCG Card Research — Price"**, so every
   browser tab and bookmark shows a third name.
2. **This file's own Fonts intro** calls light mode the *"original Inter/Nunito 'Pokémon
   dashboard' look"* and dark mode the *"Card Garage brand refresh"* — the two themes are
   documented as two different brands. That is either a deliberate theme-split or unfinished
   migration, and it should be resolved deliberately rather than by attrition. Whatever is
   decided, update the intro above in the same change.

---

## Related docs

- `docs/design/COLLECTION_DETAIL_HANDOFF.md` — collection/detail surface design handoff
- `docs/DESIGN_HANDOFF.md` — paste-into-a-fresh-chat context for Artifact design work
- `docs/FRONTEND.md` — component and route reference
- CLAUDE.md invariant #10 — the no-mechanical-face rule and the muted-token contrast rule
