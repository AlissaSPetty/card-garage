# Card Garage brand guide

The look approved in `docs/design/collector-redesign/README.md` (decisions, screens, mock-up). Update this
file in the same change as any token, font or wordmark change.

- Tokens: `listing-admin/src/ui/tokens.css`, listed in `docs/design/DESIGN_TOKENS.md`
- Components: `docs/design/collector-redesign/KIT.md`

## Who it is for

Pokémon card collectors, kids included. The app shows what they have, what it is worth and what is
missing. The name is **Card Garage**, everywhere.

## Voice

Short, plain, friendly. Say what happened and what to do next.

- No abbreviations or trade words: no "comps", "BIN", "NM", "trust meter".
- No hype ("skyrocketing"), no emoji, no dashes used as punctuation.
- Never call an asking price a sold price. Say when a price is a guess, and why.
- Buttons say what they do: "Keep it", not "No".

## Colour

One **colour block** at the top of every page (header + hero), then a quiet page. People pick the block
from six colours: Cobalt (default), Bubblegum, Tangerine, Violet, Aqua, Raspberry
(`listing-admin/src/primaryColor.ts`). It is separate from light and dark.

- The block is the same in light and dark. The page around it changes.
- Text on the block is white on Cobalt, Violet and Raspberry, near-black on the other three. Use
  `--cx-on-block` / `--cx-on-fill`, never a fixed white.
- Every text pair reaches 4.5:1 in all 12 combinations. `primaryColor.test.ts` checks it.
- **Green only means going up or saving money.** A fall is muted, never red. Red text is for form
  errors only.
- Charts bind colour to meaning, never to rank, and print their values.

## Type

- **Hepta Slab 700** (`--font-display`): the wordmark, page titles, section titles. Nothing small.
- **Figtree 400/500/700** (`--font-body`): everything else. Prices use `tabular-nums`.
- `--font-mono` points at Figtree. There is no mono, condensed or mechanical face: do not add one.
- Sentence case. No small capitals labels.

Fonts are self-hosted: `listing-admin/public/fonts/`, declared in `src/fonts.css`.

## Card art

Art is the decoration. Full colour, real corner radius, no frame, badge or tint on top. The only marks
allowed are the owned triangle (top left) and the + button (bottom right). Boxes sit on white.

## Shape and motion

Hero bottom corners 28px, sheets 26px, panels 14px, buttons 10px, chips round. No borders around
sections, no shadows except on things that float. Touch targets are 44px or more. Motion is short and
off when the device asks for less.

## iPhone app

No prices, trials or upgrade links (App Store 3.1.1), only "Part of a paid plan" and what the feature does. Status bar text
follows the block's text colour.
