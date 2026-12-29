# Design tokens

Source: `listing-admin/src/ui/tokens.css`. It loads after `styles.css` and also re-points every older
`--cg-*`, `--pk-*`, `--neutral-*` and `--cd-*` token, so screens not rebuilt yet follow the colours too.
Write new CSS with `--cx-*` only. The look and its rules: `docs/BRAND_GUIDE.md`.

## How a colour is resolved

1. `html[data-primary]` sets the **block**. Same in light and dark.
2. `html[data-theme]` with `data-primary` sets the **page**. `.cx-surface` gives the page colours back to
   something raised over a block.
3. `.cx-on-block` (header, `Hero`, `Unlock`) points the contextual tokens at the block.

Components read only the contextual tokens: `--cx-ink`, `--cx-muted`, `--cx-link`, `--cx-raised`,
`--cx-tint`, `--cx-line`, `--cx-track`, `--cx-fill` + `--cx-on-fill`, `--cx-up`, `--cx-danger`,
`--cx-focus`, `--cx-bg`.

`index.html` sets both attributes before the first paint. Its block values, `primaryColor.ts` and
`tokens.css` must agree; `primaryColor.test.ts` checks that and every text pair (4.5:1).

## Block

| | Cobalt | Bubblegum | Tangerine | Violet | Aqua | Raspberry |
|---|---|---|---|---|---|---|
| `--cx-block` | `#3339e0` | `#ff85b8` | `#ff7f3b` | `#6d28d9` | `#54d3d6` | `#b0164f` |
| `--cx-on-block` | `#ffffff` | `#2b0717` | `#2a0e02` | `#ffffff` | `#04282b` | `#ffffff` |
| `--cx-on-block-muted` | `#dfe1ff` | `#570f30` | `#4f1c05` | `#eadcff` | `#0b4347` | `#ffe0ea` |
| `--cx-block-inset` | `#282caf` | `#ffa0c8` | `#ff9b66` | `#551fa9` | `#7adddf` | `#89113e` |
| `--cx-block-pill` | `#5257e5` | `#df72a0` | `#df6e32` | `#8348df` | `#48b9bc` | `#bc3969` |
| `--cx-block-line` | `#6c70e9` | `#c4628b` | `#c35f2b` | `#9664e4` | `#3ea3a6` | `#c65780` |
| `--cx-btn` | `#ffffff` | `#2b0717` | `#2a0e02` | `#ffffff` | `#04282b` | `#ffffff` |
| `--cx-btn-ink` | `#1b1fa8` | `#ffffff` | `#ffffff` | `#4a1599` | `#ffffff` | `#7d0b35` |

## Page, light

| | Cobalt | Bubblegum | Tangerine | Violet | Aqua | Raspberry |
|---|---|---|---|---|---|---|
| `--cx-bg` | `#f3f3fd` | `#fff8fb` | `#fff7f3` | `#f6f2fd` | `#f5fcfd` | `#faf1f4` |
| `--cx-tint` | `#e7e7fb` | `#fff0f6` | `#fff0e7` | `#ede5fa` | `#eafafa` | `#f6e3ea` |
| `--cx-line` | `#c1c2e2` | `#e2cedb` | `#e2cdc7` | `#cabfe1` | `#c6dbe0` | `#d5bcca` |
| `--cx-link` | `#3339e0` | `#b3195f` | `#a84300` | `#6d28d9` | `#0a6c70` | `#b0164f` |

Shared: ink `#17171c`, muted `#55555f`, raised `#ffffff`, up `#14704a`, danger `#b3261e`.

## Page, dark

| | Cobalt | Bubblegum | Tangerine | Violet | Aqua | Raspberry |
|---|---|---|---|---|---|---|
| `--cx-tint` | `#181941` | `#452a38` | `#45281d` | `#24153f` | `#1f3b3f` | `#331121` |
| `--cx-link` | `#aab4ff` | `#ff9fc8` | `#ffa273` | `#c6a5ff` | `#7be3e5` | `#ff9dbd` |

Shared: page `#101014`, ink `#f5f5fa`, muted `#b2b2c0`, raised `#1b1b22`, line `#32323d`, up `#8fe6bd`,
danger `#ffb4ab`.

## Fonts

| Token | Face | Files (`public/fonts/`) |
|---|---|---|
| `--font-display` | Hepta Slab 700 | `hepta-slab-latin(-ext).woff2` |
| `--font-body` | Figtree 400 to 700, variable | `figtree-latin(-ext).woff2` |
| `--font-mono` | same as body | |

## Sizes

| Token | Value |
|---|---|
| `--cx-gutter` | 20px, or the safe area if larger |
| `--cx-max` | 1120px |
| `--cx-header-h` | 64px, 72px from 900px, plus the top safe area |
| `--cx-nav-h` | 68px plus the bottom safe area while the bottom nav shows, else the safe area |
| `--cx-radius-hero` / `-sheet` / `--cx-radius` / `-control` / `-card` | 28px / 26px / 14px / 10px / 4.6% / 3.3% |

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

These values predate the redesign and were not re-validated on the new page colours. Do that when the
admin page is rebuilt.
