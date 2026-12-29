# Card Garage — Design Handoff

Paste this whole file into a fresh claude.ai conversation to start doing Artifact-based design mockup work on this product.

---

## What This App Is

A **Pokémon TCG market-intelligence platform** for card operators/sellers (and increasingly collectors). It unifies three pricing data sources on a single catalog of 250k+ cards and sealed products:

- **TCGplayer prices** — nightly-synced market data (market/low/high/direct)
- **eBay sold comps** — actual completed sales, per finish (Normal / Holo / Reverse Holo)
- **eBay active listings (BIN)** — what's currently for sale, shown on card detail pages

The product's core value prop: "don't just show TCGplayer's number — show what things actually sell for, with a trust signal on how good that number is."

**Audience:** two overlapping user types —
1. **Sellers/operators** — want fast scanning of price movement, sold comps, and bulk collection tools.
2. **Collectors** — want portfolio valuation, alerts, and set-completion tracking.

**Business model:** freemium. Free tier = full catalog browsing + sold/TCG prices always visible, **plus active-listing (BIN) comps** — BIN rows are the eBay Partner Network affiliate surface, so every visitor (including logged-out) must see them. Paid tier ("Seller Pro," $12/mo, 14-day trial) unlocks: **graded (PSA/CGC) price data**, price-history charts, and price alerts. This is a deliberate, currently-enforced gate — free users always see current prices, never a hard paywall on the catalog itself.

---

## Existing Surfaces (what's already built — mockups should generally evolve these, not replace wholesale unless asked)

| Page | Route | What's on it |
|------|-------|---------------|
| **Catalog dashboard** | `/` | Mode toggle: Singles vs Sealed Products. Singles: "Hot 24" movers widget, filter bar (name/series/set/card number/sort), card/compact/list grid views, sold-comp badges with trust meters, collection quantity steppers. Sealed: tabbed movers by category (booster box, ETB, bundle, tin, single pack), paginated browse, retail price row. |
| **Card detail** | `/card/:id` | Market Overview table (per-finish TCG + sold prices), BIN/active-listings section (free), Graded Prices table (PSA/CGC/etc. — paid-gated) + grading-ROI panel, price history chart with finish + graded toggles, "In my collection" steppers, purchase-lot cost-basis entry, Price Alerts panel, set-completion sidebar. |
| **Set completion** | `/set?series=&set=` | Owned/total progress bar, per-rarity breakdown, filterable All/Owned/Missing grid. |
| **Collection** | `/collection` | Full per-line portfolio valuation (owned cards + sealed + graded), unrealized P&L, 90-day portfolio value chart (paid-gated). |
| **Alerts** | `/alerts` | List of the user's sold-threshold, hot-mover-entry, and graded-price alert subscriptions. |
| **Billing** | `/billing` | Tier display, upgrade CTA, manage-subscription link. |
| **Auth** | `/` (unauthenticated) | Emailed 6-digit code (default) or email/password sign-up, ToS checkbox. `/reset-password` for password reset. |
| **Public SEO pages** | separate Astro site | Individual card price pages (server-rendered, no auth), `/terms`, `/privacy`, `/how-we-calculate-prices`. |

CSV bulk-import for collections exists as a modal off the dashboard.

---

## Current Visual Language (so mockups feel native, not like a different app)

Light/dark theme toggle, tokens on `:root` and overridden under `html[data-theme="dark"]`.

**Palette (light mode — violet retheme, 2026-07-18):**
- Brand/primary: violet ramp `oklch(32% 0.07 300)` → `oklch(96.5% 0.03 300)` (still named `--pk-blue-*`)
- Accent: violet `oklch(72% 0.18 300)` / hover `oklch(82% 0.14 300)` / tint `oklch(94% 0.05 300)` (still named `--pk-yellow-*`)
- Orange: `#ea580c` / `#ffedd5`
- Success green: `oklch(52% 0.14 160)` / `#dcfce7`
- Danger red: `#b91c1c` / `#fee2e2`
- Neutrals: slate ramp `#0f172a` (950) → `#f8fafc` (50)
- Surface: `#ffffff` · Page background: `#f0f4f8`

**Palette (dark mode — Card Garage brand refresh, 2026-07-17):** dark mode was
re-skinned to a standalone, TCG-agnostic gray + violet identity (see
`--pk-*`/`--neutral-*` remap in
`styles.css`'s `html[data-theme="dark"]` block for exactly what each old
token now resolves to). New tokens, all dark-mode only:
- `--cg-bg` `#38383e` (page bg) · `--cg-surface` `#48484f` (card/panel) ·
  `--cg-surface-hi` `#54545b` (elevated rows) · `--cg-border` `#5e5e66`
- `--cg-text` `#f8f8f6` · `--cg-text-muted` `#bdbdc2`
- `--cg-accent` `oklch(72% 0.18 300)` (hover `--cg-accent-hover`
  `oklch(82% 0.14 300)`) — primary accent + primary CTA buttons (white
  `#f8f8f6` text on the accent); also the swappable per-TCG accent
  (`--cg-tcg-accent`, Pokémon = violet today)
- `--cg-success` `oklch(74% 0.14 160)` — price-up delta, trust-meter high fill
- `--cg-danger` `#fb7185` — price-down delta
- Typography: Space Grotesk 700 (display/headings/buttons, `--font-display`/
  `--font-body`), Space Mono (`--font-mono`, prices/tables/badges). There is
  no third "mechanical" face — Big Shoulders Display / `--font-mechanical`
  was retired 2026-07-25 for legibility; use `--font-display` instead.
- Buttons are token-driven (`--btn-*` custom properties on the dark root,
  not a `button` element override) specifically so utility buttons that
  reset their own appearance with a class (toggle rows, accordion buttons)
  aren't clobbered by a higher-specificity dark rule — keep new button
  reskinning on the `--btn-*` tokens, not a `html[data-theme="dark"] button`
  selector.
- Taglines: hero "Skip the estimate. See the trade." (landing/headline
  placements — `AuthPage.tsx`, public-pages `index.astro`, and the app
  header on the main dashboard, `PokemonDashboard.tsx`, directly below the
  "Card Garage" title/BETA badge via `.app-header-hero-tagline`), positioning
  "Tuned for accuracy, not hype." (footer/about — public-pages
  `PublicLayout.astro` — and paired as a subheading under the hero line in
  the dashboard header via `.app-header-positioning-tagline`). The
  non-header hero placement (auth page) uses the larger `.app-hero-tagline`
  class; both share the same dark-mode violet accent color treatment.

**Small but distinctive UI patterns worth preserving in mockups:**
- **Trust meter** — a 3-bar signal-strength indicator (green/amber/red) next to every sold price, click-to-open "receipt" popover explaining the number's provenance (source, confidence, sample size, staleness, plausibility check). This is a differentiating UX element — treat it as a design anchor, not boilerplate.
- **Source badges** on sold prices: real sold / observed (inferred) / observed (est.) / PPT estimate / asking — visually distinct micro-tags.
- Price-up/down deltas get a subtle gradient wash (`#f0fdf4`→surface for up, `#fef2f2`→surface for down) plus colored arrow, on both Hot Mover tiles and grid rows.
- Card art renders in a `CardImage` component with a deterministic gradient+initial fallback when no image exists (never a broken-image icon).
- Locked/paid features render as visible-but-locked panels with an upgrade CTA inline, not hidden — free users should always see *that* something exists, just not the data.

**Stack for reference:** React 19 + Vite, plain CSS (one large `styles.css`, custom properties, no Tailwind/component library), Recharts for charts.

---

## Design Priorities / Known Friction (good starting points for new mockups)

- The dashboard filter bar and Hot 24 widget are information-dense; a first-time visitor may not immediately grasp sold vs. TCG vs. BIN price distinctions.
- The free→paid upgrade moment (graded prices, alerts, price history all gated) currently uses inline lock CTAs — there's room to make the upside clearer/more compelling.
- Mobile/responsive polish has not been a focus area historically — grid/table layouts are desktop-first.
- The "trust meter" concept is unique to this product but may be under-explained to new users — a first-run explainer or a bolder legend could help.

---

## How to Use This Handoff

This file is a snapshot for design context only — it is **not** a spec. When mocking up a new page or redesigning an existing one, ask for the current live markup/CSS of that specific component if pixel-fidelity to the existing app matters (this doc omits full component code intentionally to stay concise). Flag any assumption you're making about data availability (e.g., "does the API expose X") back to the user rather than inventing it.
