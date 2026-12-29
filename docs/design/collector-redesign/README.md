# Collector redesign: the approved design and build rules

Approved by the operator 2026-12-29. This is the source of truth for the look of `listing-admin/`
(web and iPhone app). It supersedes `docs/decisions/UI_OVERHAUL_PLAN.md` on look and layout.

- `screens.txt`: every word on all 101 approved screens, one per line, in order.
- `mockup.html`: the working mockup (CSS and markup reference). Card art is left out of this public
  repo, so images are missing when you open it here.

## Principles
- For collectors, not traders. Mobile first at 390px, then tablet and desktop.
- One big saturated colour block (the hero) at the top of each page, near-black page below it in dark,
  near-white tint in light. The user picks the colour: Cobalt (default), Bubblegum, Tangerine, Violet,
  Aqua, Raspberry.
- Headings Hepta Slab 700, everything else Figtree 400/500/700. Prices use tabular numerals.
- Full-size card art, no outline or frame, always in full colour, owned or not.
- Owned = primary-colour triangle with a check in the TOP LEFT corner, everywhere. Not owned = no tag,
  just the round + button. Never a "Need" tag.
- No Cards/Sealed switch. Everything is organised by set. Box tiles are the same height as card tiles in shelves.
- Set logos are centred everywhere, estimated value centred under them.
- Tap card art for full view. No separate expand icon.

## Colours
| Name | block | ink on block | muted on block | hero button | hero button ink | link, dark | link, light |
|---|---|---|---|---|---|---|---|
| Cobalt | #3339e0 | #ffffff | #dfe1ff | #ffffff | #1b1fa8 | #aab4ff | #3339e0 |
| Bubblegum | #ff85b8 | #2b0717 | #570f30 | #2b0717 | #ffffff | #ff9fc8 | #b3195f |
| Tangerine | #ff7f3b | #2a0e02 | #4f1c05 | #2a0e02 | #ffffff | #ffa273 | #a84300 |
| Violet | #6d28d9 | #ffffff | #eadcff | #ffffff | #4a1599 | #c6a5ff | #6d28d9 |
| Aqua | #54d3d6 | #04282b | #0b4347 | #04282b | #ffffff | #7be3e5 | #0a6c70 |
| Raspberry | #b0164f | #ffffff | #ffe0ea | #ffffff | #7d0b35 | #ff9dbd | #b0164f |

Dark page: bg #101014, ink #f5f5fa, muted #b2b2c0, raised #1b1b22, line #32323d, up #8fe6bd.
Light page: bg = block 6% in white, ink #17171c, muted #55555f, raised #fff, line = block 16% in #dcdce2, up #14704a.
Inset surface in the hero = block 78% mixed with black (white ink) or white (dark ink).
Hero corners 0 0 28px 28px. Buttons 50px tall, 10px radius. Card radius 4.6%/3.3%. Sheets 26px. Tap targets 44px.

## Copy rules
- Plain words. "Average", never "middle". An asking price is never called "sold".
- Green only means going up / saving. Down is muted text with a down arrow, never red.
- Signed-out title: "Skip the estimate. See the trade." / "Tuned for accuracy, not hype."
- Locked charts: "Unlock to see more", "Try it free for 14 days", "Then $12 a month."
- On iPhone (`purchasesAllowed()` false) no prices for the plan, no upgrade or trial wording, no Stripe.
- Settings says only "Your plan renews Jan 4". What would change shows only when switching to free.

## Left out on purpose
Grading profit calculator, collectors-who-own-this, filters on Deals, TCGplayer Direct price, page numbers and
list view, two-factor "coming soon", grid backgrounds, light/dark in Settings (it is in the header).

## Page order
- **Card**: art, price, "See 3 on eBay from $62" → About this card → Your copies → Price range, How fast it sells,
  Recent eBay sales → Price history (30/60/90 days, 1 year, All time, and the price-alert button) → On eBay now → Your set.
- **Box**: About this box → Your copies → Price history (30 days / Since release) → On eBay now → Boxes and packs
  from this set → What you could pull.
- **Every inner page**: Back pill then a tappable trail ("‹ Back  Sets / Legendary Collection"). Back returns to the page you came from.

## Code layout
- `listing-admin/src/ui/kit.css` + components in `src/ui/`: shared pieces. Class prefix `cx-`.
- One stylesheet per section, imported by that section's page. New rules do not go in `styles.css`.
- Colour choice lives in `src/primaryColor.ts`; it sets `html[data-primary]` before first paint.
