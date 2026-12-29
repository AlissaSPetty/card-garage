# The kit

One example per piece. Everything comes from `./ui` (`listing-admin/src/ui/`), has strict props and
doc comments, and is styled in `ui/kit.css` (prefix `cx-`). Colours are in `ui/tokens.css`.

```tsx
import { Page, Hero, Btn /* … */ } from "./ui";
```

## Rules

- **Colours:** use the contextual tokens only: `--cx-ink`, `--cx-muted`, `--cx-link`, `--cx-line`,
  `--cx-tint`, `--cx-raised`, `--cx-fill` + `--cx-on-fill`, `--cx-up`, `--cx-danger`, `--cx-bg`.
  They change by themselves inside a `Hero`, so the same component works on the page and on the block.
- **Text on `--cx-fill` is `--cx-on-fill`**, never white: three of the six blocks take dark text.
- **Page colours inside a block** (a menu over the hero): add the class `cx-surface`.
- **CSS for one screen** goes in its own file, imported by the screen (`home.css`), not in
  `styles.css` or `kit.css`. Pick a prefix that does not start with `cx-`.
- **Sticky things** sit at `top: var(--cx-header-h)`. **Fixed things** at the bottom sit above
  `var(--cx-nav-h)`. Both include the iPhone safe areas.
- **Full bleed inside a page:** `margin-inline: calc(-1 * var(--cx-gutter))`.
- **Breakpoints:** 700px (sheets become dialogs, more columns) and 900px (bottom nav moves to the header).
- Purchase words, prices and links stay behind `purchasesAllowed()`. `Unlock` and `PaidLock` do it for you.
- Tests that `vi.mock("./ui", …)` with a short list break when a screen uses the kit. Drop the mock:
  the kit needs only a router.

## Page

```tsx
<Page
  hero={
    <Hero
      trail={<BackTrail crumbs={[{ label: "Sets", to: "/sets" }]} />}
      title="Legendary Collection"
      sub="110 cards, out 24 May 2002"
    >
      <Meter value={67} max={110} label="Set progress" left="67 of 110" right="61%" />
      <Btn variant="hero" onClick={add}>Add a card</Btn>
    </Hero>
  }
>
  …sections…
</Page>
```

`Page` is the `<main>`: no `app-shell`, no `<main>` around it. `narrow` (on `Page` and `Hero`) caps
the text column at 640px for forms and settings. `Hero` takes `center`, and `brand` for pages with
no header (/auth, /reset-password): it shows the wordmark and clears the iPhone status bar.

`BackTrail` crumbs are the parents only. Back returns to the last page seen, or to the last crumb.

```tsx
<SectionHead title="Top cards" sub="By price" link={{ to: "/search", label: "See all" }} />
<SectionHead title="Recent sales" right="12" />
```

## Cards and boxes

```tsx
<Shelf title="Moving this week" seeAll={{ to: "/search" }}>
  {cards.map((c) => (
    <CardTile
      key={c.id}
      name={c.name}
      imageUrl={c.image}
      seed={c.id}
      to={cardPath(c)}
      price="$8.84"
      extra={<Delta cents={120} percent={4} />}
      owned={c.qty > 0}
      quantity={c.qty}
      onAdd={() => add(c)}
    />
  ))}
</Shelf>

<TileGrid>{/* 3 columns on phones; phoneCols={2} for big tiles */}</TileGrid>

<CardTile {...card} owned action={<Stepper label={card.name} value={qty} onChange={setQty} />} />
<BoxTile {...box} />          {/* card height, for a mixed shelf */}
<BoxTile {...box} square />   {/* a page of boxes only */}
```

The tile is one link; the + button sits above it. `onAdd` is hidden once `owned`. Use `onOpen`
instead of `to` for a tile that opens a sheet. `linkProps` passes prefetch handlers to the link.
`CardArt`, `BoxArt` and `OwnedCheck` are the art alone, for a layout of your own.

```tsx
<ArtViewer imageUrl={card.image} name={card.name} owned />   {/* tap for full screen */}
<SetLogo cardSet={set.name} logoUrl={set.logo} size="lg" />  {/* lg | md | tile; name when no logo */}
```

## Choosing

```tsx
<Segmented
  label="Show"
  value={tab}
  onChange={setTab}
  options={[{ value: "cards", label: "Cards" }, { value: "sealed", label: "Sealed" }]}
/>

<ChipRow label="Filters">
  <FilterButton count={2} onClick={openFilters} />
  <Chip onRemove={clearHolo}>Holo</Chip>                     {/* applied filter with an x */}
  <Chip pressed={rare} onClick={toggleRare}>Rare</Chip>      {/* on/off */}
</ChipRow>

<SortBar options={SORTS} value={sort} dir={dir} onChange={(v, d) => setSort(v, d)} />

<Stepper label="Charizard" value={qty} min={0} onChange={setQty} />
<Toggle label="Price alerts" sub="By email" checked={on} onChange={setOn} />
<Checkbox checked={agreed} onChange={setAgreed}>I agree to the <a href={tos}>terms</a></Checkbox>
<ColorPicker />               {/* settings; size="lg" with names for the first-run picker */}
```

`SortBar` sticks below the header by default, and picking the current option again flips the direction.
Read or set the colour in code with `usePrimaryColor()` from `./primaryColor`.

## Buttons and fields

```tsx
<Btn onClick={save}>Save</Btn>                              {/* primary */}
<Btn variant="hero" to="/search">Find a card</Btn>          {/* the main action inside a Hero */}
<Btn variant="outline" href={ebayUrl}>See it on eBay</Btn>  {/* href opens a new tab */}
<Btn variant="quiet" onClick={close}>Cancel</Btn>
<Btn variant="danger-quiet" onClick={ask}>Delete binder</Btn>
<Btn size="sm">Turn on</Btn>
<Btn type="submit" busy={saving}>{saving ? "Saving…" : "Save"}</Btn>

<Field label="What you paid" optional prefix="$" inputMode="decimal"
  value={paid} onChange={(e) => setPaid(e.target.value)} hint="For each card" error={paidError} />
<Field multiline label="Tell us more" value={text} onChange={onText} />
```

Buttons fill the width on phones. `block` keeps that on wide screens. One `primary` or `hero` button per view.

## Sheets

```tsx
<Sheet open={open} onClose={close} title="Filters" right={<button className="cx-link">Clear all</button>}>
  …
  <Btn block onClick={close}>Show 24 cards</Btn>
</Sheet>

<ConfirmSheet
  open={asking}
  title="Delete Eevee & friends?"
  body="The cards in it are removed too."
  confirmLabel="Delete binder"
  cancelLabel="Keep it"
  danger
  typedWord="DELETE"          // only for what can't be undone
  busy={deleting}
  error={deleteError}
  onConfirm={remove}
  onClose={close}
/>
```

Focus, Esc, scroll lock, the keyboard and the safe area are handled. Focus starts on the sheet so no
keyboard pops up; put `data-autofocus` on a control to start there. Hand-made popovers use `useDismiss`.

## Rows and numbers

```tsx
<ListRow title="Near mint" sub="Sold 3 days ago" right="$410" rightSub="eBay" />
<ListRow title="Delta Reign" sub="Out 3 Jan" to="/set?…" media={<SetLogo cardSet="Delta Reign" size="tile" />} />
<Meter value={5} max={5} label="Binders used" left="5 of 5 used" />
<Delta cents={24800} percent={47} after="in 30 days" />     {/* percent is 47, not 0.47 */}
<ConfidenceBars level={2} onClick={showWhy} />
```

`Delta` is green with ▲ or muted with ▼, never red, and renders nothing for `null`. `formatMoney`
rounds from $100 up, for changes and totals. A card's own price keeps its cents (`fmtCents`).

## Messages, loading, locked

```tsx
<Note title="New set" actions={<Btn size="sm">Tell me</Btn>}>Prices are still settling.</Note>
<EmptyState title="No cards yet" action={<Btn to="/search">Find a card</Btn>}>Tap + on any card.</EmptyState>
<ErrorState title="Prices didn’t load" onRetry={refetch}>Try again in a minute.</ErrorState>
<SkeletonTiles count={6} />  <SkeletonList count={4} />  <Skeleton height={180} />

<Unlock title="Unlock to see more" trialAvailable={!usedTrial}>
  See your collection over 30, 60, 90 days or a year.
</Unlock>
```

`Unlock` shows only "Part of a paid plan" and `nativeNote` in the iPhone app; add no other upgrade copy next to it.
`ErrorState` ends with a link to the feedback sheet. Open that sheet from anywhere with
`openFeedback()` from `./feedback`.

## Search field

```tsx
<div className="cx-phone-only"><SearchField /></div>   {/* from "./SearchCombobox" */}
```

The header has the field from 900px up; phones get it on /search only. `cx-phone-only` and
`cx-wide-only` split at the same 900px. In a `Hero` the field takes the hero colours.
