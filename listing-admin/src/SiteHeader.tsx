import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { signInPath } from "./authRedirect";
import { useIsOperator } from "./useIsOperator";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { isPaidTier } from "./tierConfig";
import { purchasesAllowed } from "./nativePlatform";
import { useProfile } from "./settings/useAccountSettings";
import { avatarInitials } from "./settings/settingsModel";
import { useDealsBadgeCount, useAlertsBadgeCount } from "./useHeaderBadges";
import { writeCollectionScope, useCollectionScope, type CollectionScopePref } from "./collectionScope";
import { useDomain } from "./domainScope";
import { useActiveCollection } from "./activeCollection";
import { useDismiss, AnchoredPopover, useAnchoredPopover } from "./ui";
import BinderSwitcher from "./BinderSwitcher";
import {
  useNameSuggestions,
  formatNameSuggestion,
  nameSuggestionsEligible,
  sectionHasMore,
  EMPTY_NAME_SUGGESTIONS,
  type NameSuggestionRow,
  type NameSuggestionSection,
} from "./nameSuggestions";
import { SCROLL_TO_RESULTS_STATE, wantsScrollToResults } from "./searchScroll";

interface Props {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void | Promise<void>;
}

type ActivePage = "home" | "sets" | "catalog" | "collection" | "deals" | "alerts" | "settings" | null;

// Debounce for live header search — waits for a typing pause before routing.
const SEARCH_DEBOUNCE_MS = 300;

function activePageFor(pathname: string): ActivePage {
  if (pathname === "/") return "home";
  // "/sets" (the new directory) must win before the SetCompletionPage "/set"
  // check below, and must NOT swallow "/settings" ("/settings" does not start
  // with "/sets").
  if (pathname === "/sets" || pathname.startsWith("/sets/")) return "sets";
  if (pathname === "/catalog") return "catalog";
  // "/set" is the exact SetCompletionPage route; matching the bare path keeps
  // "/settings" out of the collection bucket (it lands in its own branch).
  if (pathname.startsWith("/collection") || pathname === "/set") return "collection";
  if (pathname.startsWith("/deals")) return "deals";
  if (pathname.startsWith("/alerts")) return "alerts";
  if (pathname.startsWith("/settings")) return "settings";
  return null;
}

function badgeText(n: number): string {
  return n > 99 ? "99+" : String(n);
}

/* ── Inline icons (replace the handoff's Unicode placeholders) ─────────────── */
const ic = {
  home: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
    </svg>
  ),
  sets: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="12" y="4" width="4" height="16" rx="1.2" />
      <path d="M18.5 5.2 21 5.9 18.4 19.4l-2.4-.6" />
    </svg>
  ),
  collection: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  binder: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 4h12a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4Z" />
      <path d="M5 8H3M5 12H3M5 16H3" /><path d="M12 4v16" />
    </svg>
  ),
  deals: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 2.8 12V4a1.2 1.2 0 0 1 1.2-1.2h8a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.8Z" />
      <circle cx="7.5" cy="7.5" r="1.4" />
    </svg>
  ),
  alerts: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" />
    </svg>
  ),
  billing: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
    </svg>
  ),
  catalog: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  ),
  search: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 12 15 18 9" />
    </svg>
  ),
  power: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v10" /><path d="M18.4 6.6a9 9 0 1 1-12.8 0" />
    </svg>
  ),
  theme: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
};

type NavItem = { key: ActivePage; to: string; label: string; icon: ReactNode; badge?: number; pill?: boolean };

/**
 * Cards / Sealed domain switch (D1). Drives the shared `domainScope` — only the
 * Home + Sets pages read it (later phases). Deliberately NOT the collection
 * Singles/Sealed scope (that lives in the binder popover below).
 */
function DomainSwitch() {
  const [domain, setDomain] = useDomain();
  return (
    <div className="cg-sh-domains" role="group" aria-label="Browse domain">
      <button
        type="button"
        className={`cg-sh-domain${domain === "cards" ? " is-active" : ""}`}
        aria-pressed={domain === "cards"}
        onClick={() => setDomain("cards")}
      >
        Cards
      </button>
      <button
        type="button"
        className={`cg-sh-domain${domain === "sealed" ? " is-active" : ""}`}
        aria-pressed={domain === "sealed"}
        onClick={() => setDomain("sealed")}
      >
        Sealed
      </button>
    </div>
  );
}

/**
 * Persistent binder control (D2) — visible on every app page. Shows the active
 * collection's name (never icon-only on desktop) and opens the BinderSwitcher
 * in an anchored popover; the Singles/Sealed collection-scope selector lives in
 * that same popover so no scope UI is lost. Signed-out visitors get a link to
 * sign in (collection is RequireSession-gated), keeping the control non-broken.
 */
function BinderControl({
  session,
  variant = "desktop",
}: {
  session: Session | null;
  variant?: "desktop" | "mobile";
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;
  const active = useActiveCollection(userId);
  const [scope] = useCollectionScope();
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({ width: 268, estHeight: 440 });

  const cls = `cg-sh-bindertrigger${variant === "mobile" ? " cg-sh-bindertrigger--mobile" : ""}`;

  if (!session) {
    return (
      <Link to={signInPath(location.pathname + location.search)} className={cls} aria-label="My Collection — sign in">
        <span className="cg-sh-binder-ic">{ic.binder}</span>
        <span className="cg-sh-binder-name">My Collection</span>
      </Link>
    );
  }

  const name = active.isPersonal ? "My Collection" : active.collection?.name ?? "My Collection";

  const pickScope = (next: CollectionScopePref) => {
    writeCollectionScope(next);
    close();
    navigate("/collection");
  };

  return (
    <>
      <button
        type="button"
        className={`${cls}${isOpen ? " is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label="Switch collection"
        onClick={(e) => (isOpen ? close() : open(e))}
      >
        <span className="cg-sh-binder-ic">{ic.binder}</span>
        <span className="cg-sh-binder-name">{name}</span>
        <span className="cg-sh-binder-caret">{ic.chevron}</span>
      </button>
      <AnchoredPopover pos={pos} popRef={ref} className="cg-sh-pop cg-sh-binderpop" role="dialog" ariaLabel="Switch collection">
        <BinderSwitcher session={session} onPicked={close} />
        <div className="cg-bs-sep" />
        <div className="cg-sh-pop-eyebrow">View</div>
        <div className="cg-sh-viewrows">
          <button
            type="button"
            className={`cg-sh-viewrow${scope === "all" ? " is-selected" : ""}`}
            onClick={() => pickScope("all")}
          >
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">All</span>
            {scope === "all" && <span className="cg-sh-check">{ic.check}</span>}
          </button>
          <button
            type="button"
            className={`cg-sh-viewrow${scope === "singles" ? " is-selected" : ""}`}
            onClick={() => pickScope("singles")}
          >
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Singles</span>
            {scope === "singles" && <span className="cg-sh-check">{ic.check}</span>}
          </button>
          <button
            type="button"
            className={`cg-sh-viewrow${scope === "sealed" ? " is-selected" : ""}`}
            onClick={() => pickScope("sealed")}
          >
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Sealed</span>
            {scope === "sealed" && <span className="cg-sh-check">{ic.check}</span>}
          </button>
        </div>
      </AnchoredPopover>
    </>
  );
}

/**
 * Header search field + autocomplete dropdown — one implementation shared by
 * the desktop and mobile search rows, since both need identical combobox
 * behaviour (and must never drift from each other the way the two inline
 * <form>s this replaced could have).
 *
 * The dropdown (nameSuggestions.ts) opens once the trimmed value has >=3
 * chars and shows up to two sections, in order: "Cards" then "Sealed
 * products", max 5 names each; an empty section is hidden. The RPC decides
 * each section's match stage (phrase / prefix / alias, or fuzzy only when
 * neither section matched literally); a fuzzy section carries its own
 * non-selectable "Did you mean" label — a loose match is never shown
 * unlabeled. A phrase/prefix/alias section with more than 5 matches
 * ends in a "View more" row (never a fuzzy one — see `sections` below).
 * Picking a name (click, or Enter on the highlighted row)
 * fills the field and hands off to `onPick(name, section)`; "View more" hands
 * off to `onViewMore(section)`. Navigation is the caller's job (SiteHeader's
 * `pickSuggestion` / `viewMoreSuggestions`).
 *
 * Combobox a11y: the input is `role="combobox"` with `aria-expanded` /
 * `aria-controls` / `aria-activedescendant`; the dropdown is `role="listbox"`
 * holding one `role="group"` per section (labelled by its heading) with
 * `role="option"` rows — "View more" rows are options too, so the keyboard
 * reaches them. Up/Down move ONE flattened highlight across every option of
 * both sections (wrapping); Enter activates the highlighted row, or — with
 * nothing highlighted — falls through to the form's own submit (unchanged);
 * Escape closes. Dismissed on outside-click/Escape via the shared useDismiss
 * (the trigger input lives INSIDE the dismissed ref, so no separate `ignore`
 * is needed).
 *
 * Rows are picked with onMouseDown→preventDefault rather than a blur-delay:
 * that stops the browser's default focus hand-off before the click fires, so
 * the dropdown never closes out from under the click on the way to onClick.
 * After a pick, SearchPage moves focus to its results region (dropping the
 * mobile keyboard, and keeping a keyboard user's place); the mobile field
 * also blurs itself immediately. The highlighted row is kept scrolled into
 * view inside the listbox.
 */
/** Scrolls ONLY the option's listbox (never the page) so the option is fully visible. */
function scrollOptionIntoList(option: HTMLElement): void {
  const list = option.closest<HTMLElement>('[role="listbox"]');
  if (!list) return;
  const o = option.getBoundingClientRect();
  const l = list.getBoundingClientRect();
  if (o.top < l.top) list.scrollTop -= l.top - o.top;
  else if (o.bottom > l.bottom) list.scrollTop += o.bottom - l.bottom;
}

type ComboItem =
  | { type: "option"; section: NameSuggestionSection; row: NameSuggestionRow }
  | { type: "more"; section: NameSuggestionSection };

const SUGGESTION_SECTIONS: ReadonlyArray<{ key: NameSuggestionSection; label: string; moreLabel: string }> = [
  { key: "cards", label: "Cards", moreLabel: "View more cards" },
  { key: "sealed", label: "Sealed products", moreLabel: "View more sealed products" },
];

function SearchCombobox({
  variant,
  inputRef,
  value,
  onChange,
  onPick,
  onViewMore,
  onFocus,
  onBlur,
  onSubmit,
  placeholder,
  expanded,
  showKbdHint,
}: {
  variant: "desktop" | "mobile";
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  onPick: (name: string, section: NameSuggestionSection) => void;
  onViewMore: (section: NameSuggestionSection) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onSubmit: () => void;
  placeholder: string;
  expanded?: boolean;
  showKbdHint?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const formRef = useRef<HTMLFormElement>(null);
  const suggestQuery = useNameSuggestions(value);
  const grouped = suggestQuery.data ?? EMPTY_NAME_SUGGESTIONS;

  // Non-empty sections, in display order, plus the ONE flattened item list
  // the keyboard highlight indexes into (options + "View more" rows).
  const sections = SUGGESTION_SECTIONS.map((sec) => {
    const rows = sec.key === "cards" ? grouped.cards : grouped.sealed;
    const total = sec.key === "cards" ? grouped.cardsTotal : grouped.sealedTotal;
    // The RPC never mixes match kinds within a section, so the first row
    // speaks for the whole section.
    const fuzzy = rows[0]?.match_kind === "fuzzy";
    // "View more" goes to /search for the TYPED term. For a phrase section
    // that page's ladder answers at tier 0 with exactly those names' rows;
    // for a prefix section its later tiers find (at least) those names; for
    // an alias section
    // its rescue stage applies the same card_search_alias row. For a FUZZY
    // section it cannot: the ladder runs the misspelling and at best corrects
    // it to one word, so it would never show "more of these N names". Hidden
    // there rather than promising results the page can't show.
    return { ...sec, rows, fuzzy, hasMore: !fuzzy && sectionHasMore(rows, total) };
  }).filter((sec) => sec.rows.length > 0);
  const items: ComboItem[] = [];
  for (const sec of sections) {
    for (const row of sec.rows) items.push({ type: "option", section: sec.key, row });
    if (sec.hasMore) items.push({ type: "more", section: sec.key });
  }

  const showList = open && nameSuggestionsEligible(value) && items.length > 0;

  useDismiss({ active: showList, ref: formRef, onDismiss: () => setOpen(false), closeOnScroll: false });

  // A fresh value invalidates any highlight the previous list had.
  useEffect(() => {
    setHighlight(-1);
  }, [value]);
  // The list can also change under a held value (the placeholder list from
  // the last term is replaced by this term's data): drop a highlight that no
  // longer points at a row, so aria-activedescendant never dangles.
  useEffect(() => {
    setHighlight((h) => (h >= items.length ? -1 : h));
  }, [items.length]);

  const listId = `cg-sh-suggest-list-${variant}`;
  const optionId = (i: number) => `cg-sh-suggest-opt-${variant}-${i}`;

  // Keep the KEYBOARD highlight visible inside the (scrollable) listbox.
  // Keyboard-driven changes only: a hover-driven one must not scroll the list
  // under a stationary cursor (which would land it on the next row and move
  // the highlight off the row the user pointed at). And the listbox's own
  // scrollTop is adjusted directly rather than via scrollIntoView, which
  // would also scroll the PAGE when the dropdown runs past the viewport.
  const keyboardHighlightRef = useRef(false);
  // A hover clears the keyboard flag: an arrow key that did not change the
  // index (a one-row list) leaves it set, and the next change — this hover —
  // must not inherit it.
  const hoverHighlight = (i: number) => {
    keyboardHighlightRef.current = false;
    setHighlight(i);
  };
  useEffect(() => {
    if (!keyboardHighlightRef.current) return;
    keyboardHighlightRef.current = false;
    if (highlight < 0) return;
    const el = document.getElementById(`cg-sh-suggest-opt-${variant}-${highlight}`);
    if (el) scrollOptionIntoList(el);
  }, [highlight, variant]);

  const activate = (item: ComboItem) => {
    setOpen(false);
    setHighlight(-1);
    // Focus is handed to the results region by SearchPage (which is what
    // drops the mobile keyboard and keeps a desktop keyboard user next to
    // the results rather than on <body>). The mobile field also blurs right
    // away so the keyboard starts closing before the route renders.
    if (variant === "mobile") inputRef.current?.blur();
    if (item.type === "option") onPick(item.row.display_name, item.section);
    else onViewMore(item.section);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!showList) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      keyboardHighlightRef.current = true;
      setHighlight((h) => (h + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      keyboardHighlightRef.current = true;
      setHighlight((h) => (h <= 0 ? items.length - 1 : h - 1));
    } else if (e.key === "Enter") {
      // Nothing highlighted → fall through to the form's own submit.
      if (highlight >= 0 && highlight < items.length) {
        e.preventDefault();
        activate(items[highlight]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  let flatIndex = 0;

  return (
    <form
      ref={formRef}
      className={`cg-sh-search cg-sh-search--${variant}${expanded ? " is-expanded" : ""}`}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(false);
        onSubmit();
      }}
    >
      <span className="cg-sh-search-ic">{ic.search}</span>
      <input
        ref={inputRef}
        type="search"
        className="cg-sh-search-input"
        role="combobox"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={showList && highlight >= 0 ? optionId(highlight) : undefined}
        aria-autocomplete="list"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          onFocus?.();
        }}
        onBlur={() => onBlur?.()}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label="Search cards and sealed products"
        autoComplete="off"
      />
      {showKbdHint && <span className="cg-sh-kbd" aria-hidden>/</span>}
      {showList && (
        <div className="cg-sh-suggest-list" role="listbox" id={listId} aria-label="Search suggestions">
          {sections.map((sec) => {
            const labelId = `cg-sh-suggest-${variant}-${sec.key}-label`;
            return (
              <div key={sec.key} role="group" aria-labelledby={labelId} className="cg-sh-suggest-section">
                <div id={labelId} className="cg-sh-suggest-section-label" role="presentation">
                  {sec.label}
                </div>
                {sec.fuzzy && (
                  <div className="cg-sh-suggest-group-label" role="presentation">
                    Did you mean
                  </div>
                )}
                {sec.rows.map((row) => {
                  const i = flatIndex++;
                  const item: ComboItem = { type: "option", section: sec.key, row };
                  return (
                    <div
                      key={`${sec.key}-${row.display_name}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={highlight === i}
                      aria-label={formatNameSuggestion(row.display_name, row.card_count)}
                      className={`cg-sh-suggest-option${highlight === i ? " is-active" : ""}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => activate(item)}
                      onMouseEnter={() => hoverHighlight(i)}
                    >
                      <span className="cg-sh-suggest-name">{row.display_name}</span>
                      <span className="cg-sh-suggest-count">({row.card_count})</span>
                    </div>
                  );
                })}
                {sec.hasMore &&
                  (() => {
                    const i = flatIndex++;
                    const item: ComboItem = { type: "more", section: sec.key };
                    return (
                      <div
                        id={optionId(i)}
                        role="option"
                        aria-selected={highlight === i}
                        aria-label={sec.moreLabel}
                        className={`cg-sh-suggest-option cg-sh-suggest-more${highlight === i ? " is-active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => activate(item)}
                        onMouseEnter={() => hoverHighlight(i)}
                      >
                        <span className="cg-sh-suggest-name">View more</span>
                        <span className="cg-sh-suggest-more-arrow" aria-hidden>→</span>
                      </div>
                    );
                  })()}
              </div>
            );
          })}
        </div>
      )}
    </form>
  );
}

export default function SiteHeader({ session, theme, setTheme, onSignOut }: Props) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  const active = activePageFor(location.pathname);
  const onSearchPage = location.pathname === "/search";
  // Drives the drawer's collection-view selector highlight (issue #65: the
  // drawer used to hardcode "Singles" as selected and offered no "All").
  const [scope] = useCollectionScope();
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const { data: profile } = useProfile(userId);
  const dealsCount = useDealsBadgeCount();
  const alertsCount = useAlertsBadgeCount(userId);

  const paid = isPaidTier(tier);
  // iOS app: no upgrade CTAs anywhere (App Store 3.1.1/3.1.3 — nativePlatform.ts).
  const canPurchase = purchasesAllowed();
  const email = session?.user?.email ?? "";
  const displayName = profile?.display_name?.trim() || "";
  const chipName = (displayName || email.split("@")[0] || "Account").split(" ")[0];
  const fullName = displayName || email.split("@")[0] || "Account";
  const initials = avatarInitials(displayName || null, email || null);
  const avatarUrl = profile?.avatar_url || null;

  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  // The search field starts compact and widens on focus / while it holds a
  // term. On /search it's the page's single search bar, so it stays expanded.
  const [searchFocused, setSearchFocused] = useState(false);
  const searchExpanded = searchFocused || searchTerm.trim() !== "" || onSearchPage;

  const accountRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  // Last term the live-search effect saw, so it can tell a real keystroke apart
  // from a bare route change (see the effect below).
  const lastSearchTermRef = useRef(searchTerm);
  // The history entry the page loaded at. React Router stamps every entry with a
  // stable key ("default" for the initial one), so this is how we tell the hard
  // load apart from in-app navigation — and unlike a flag flipped inside an
  // effect, it survives StrictMode's double effect invocation in dev.
  const initialLocationKeyRef = useRef(location.key);
  // Was this page a genuine reload (F5 / Cmd-R), as opposed to a fresh open
  // (pasted link, bookmark, new tab)? Only a reload clears a /search?q= URL; a
  // fresh open keeps it so those URLs stay shareable. Captured once at first
  // render (stable across StrictMode); defaults to false when the timing entry
  // is unavailable, i.e. treat-as-fresh so we never clear a real shared link.
  const isReloadRef = useRef(
    typeof performance !== "undefined" &&
      typeof performance.getEntriesByType === "function" &&
      (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type ===
        "reload",
  );

  // Sticky-header scroll shadow (design: scrollTop > 4).
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Close every menu on route change.
  useEffect(() => {
    setAccountOpen(false);
    setDrawerOpen(false);
  }, [location.pathname]);

  // Dismiss the account menu and the mobile drawer on outside-pointerdown +
  // Escape (+ resize). Neither closed on scroll before, so closeOnScroll:false
  // preserves that. The drawer already has a scrim for outside clicks; useDismiss
  // adds the Escape/resize close. (The binder popover has its own dismiss via
  // useAnchoredPopover.)
  useDismiss({ active: accountOpen, ref: accountRef, onDismiss: () => setAccountOpen(false), closeOnScroll: false });
  useDismiss({ active: drawerOpen, ref: drawerRef, onDismiss: () => setDrawerOpen(false), closeOnScroll: false });

  // "/" and Cmd/Ctrl+K focus the header search field (design shortcuts, D12),
  // unless the user is already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isSlash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      const isCmdK = (e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K");
      if (!isSlash && !isCmdK) return;
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      (searchInputRef.current ?? mobileSearchInputRef.current)?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Build the /search target for a term. When ALREADY on /search we preserve the
  // page's other query params (tab + per-group filters + page — SearchPage keeps
  // them in the URL, Phase 4) and only swap ?q=, so refining a search in place
  // doesn't blow away the active tab/filters. From any other route there are no
  // such params to keep, so it's the bare /search?q=. An empty term exits to home
  // (on /search) or the bare results page (elsewhere).
  const buildSearchTarget = (term: string): string => {
    const onSearch = location.pathname === "/search";
    if (!term) return onSearch ? "/" : "/search";
    if (onSearch) {
      const params = new URLSearchParams(location.search);
      params.set("q", term);
      // A real keystroke exits exact-name mode — only picking a suggestion
      // (pickSuggestion, below) ever sets `exact`, and it navigates directly
      // rather than through this builder.
      params.delete("exact");
      return `/search?${params.toString()}`;
    }
    return `/search?q=${encodeURIComponent(term)}`;
  };

  // Live search: as the user types, route to the dedicated /search results page
  // (debounced). Once already on /search, keystrokes replace the entry so they
  // don't flood browser history. The header persists across routes, so the
  // input keeps focus while results update. Clearing the field while ON /search
  // exits to the homepage — an empty results page is nothing to look at.
  useEffect(() => {
    // This effect also re-runs on every route change (location is in its deps).
    // Only a genuine keystroke should auto-route — otherwise clicking a card
    // while a term is still in the box re-fires the debounce and navigates back
    // to /search, clobbering the card detail page the user just opened.
    const termChanged = searchTerm !== lastSearchTermRef.current;
    lastSearchTermRef.current = searchTerm;
    if (!termChanged) return;
    const q = searchTerm.trim();
    const onSearch = location.pathname === "/search";
    const currentQ = onSearch ? new URLSearchParams(location.search).get("q") ?? "" : null;
    // Nothing to do if we're not searching and there's no term, or the results
    // page already reflects the current term.
    if (!onSearch && !q) return;
    if (onSearch && currentQ === q) return;
    const id = window.setTimeout(() => {
      // Reaching here with no term means we're on /search and it had a query
      // (the guards above cover every other empty case) → go home.
      navigate(buildSearchTarget(q), { replace: onSearch });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [searchTerm, location.pathname, location.search, navigate]);

  // On /search the header field IS the page's search bar, so mirror the ?q=
  // term into it (back/forward, a shared link, live-search commits). Skipped
  // while focused so a URL commit landing mid-typing can't stomp the caret.
  useEffect(() => {
    if (!onSearchPage || searchFocused) return;
    // On a reload the redirect effect below is clearing this ?q= off the initial
    // entry, so don't repopulate the box from it. A fresh open (shared link) is
    // NOT reloaded, so it falls through and the box mirrors the URL as normal.
    if (location.key === initialLocationKeyRef.current && isReloadRef.current) return;
    setSearchTerm(new URLSearchParams(location.search).get("q") ?? "");
  }, [onSearchPage, location.search, location.key, searchFocused]);

  // A genuine reload (F5 / Cmd-R) of /search?q= drops the query and returns to
  // the catalog — a refresh starts fresh, not mid-search. A fresh open of the
  // same URL (pasted link, bookmark, new tab) is left intact so /search?q= URLs
  // stay shareable. Runs on the header's one mount; navigate + clear are
  // idempotent, so StrictMode's double invoke in dev is harmless.
  useEffect(() => {
    if (isReloadRef.current && location.pathname === "/search") {
      setSearchTerm("");
      navigate("/", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Navigating to any non-catalog route (card detail, deals, alerts, collection,
  // settings, …) empties the box so a stale term doesn't linger in the global
  // chrome. "/" and "/search" are the browse surfaces and are left alone —
  // clearing "/" would wipe a term the user is mid-typing before the debounce
  // routes it to /search, and /search owns the box directly.
  useEffect(() => {
    if (location.pathname !== "/" && location.pathname !== "/search") {
      setSearchTerm("");
    }
  }, [location.pathname]);

  // Landing on /search focuses the field (it replaced the page's own
  // autofocused search box). The desktop input is display:none on mobile, so
  // this is a no-op there — no surprise keyboard pop.
  // Skipped when the landing IS a dropdown pick / "View more" (PUSH or
  // REPLACE carrying the scroll state): SearchPage moves focus to its results
  // region (the mobile field also blurs itself), and refocusing here would
  // reopen the dropdown over the results. Back/Forward onto such an entry
  // (POP) is an ordinary landing — SearchPage ignores the state then too —
  // so the field is focused as usual.
  useEffect(() => {
    const isPickLanding = navigationType !== "POP" && wantsScrollToResults(location.state);
    if (onSearchPage && !isPickLanding) searchInputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSearchPage]);

  // Submitting the header search routes to the dedicated /search results page,
  // carrying the typed term as ?q=. This is deliberately separate from the
  // dashboard's own browse omnibox — the header no longer seeds it. Live search
  // usually gets there first; Enter just short-circuits the debounce.
  const submitSearch = () => {
    const q = searchTerm.trim();
    setDrawerOpen(false);
    // Submitting an empty field from /search exits home (matches the live-clear
    // behavior); from anywhere else it lands on the bare results page.
    navigate(buildSearchTarget(q), { replace: onSearchPage });
  };

  // Both dropdown navigations carry the scroll-to-results state. When the
  // target IS the current URL (View more again, re-picking the name already
  // shown) the entry is REPLACED rather than pushed: a replace still gets a
  // fresh location.key, so SearchPage still scrolls, but Back is not left
  // with a duplicate entry that visibly does nothing.
  const navigateToResults = (url: string) => {
    navigate(url, {
      state: SCROLL_TO_RESULTS_STATE,
      replace: location.pathname + location.search === url,
    });
  };

  // Picking a name suggestion: fill the field with the exact name and jump
  // straight to an exact-name search of the picked SECTION
  // (`/search?q=<name>&exact=1&tab=cards|sealed` — pokemonDashboardGridFetch.ts
  // `exactName`) — not a typed query, so it bypasses the debounced
  // live-search effect above entirely rather than racing it.
  // `lastSearchTermRef` is updated in the SAME tick as `setSearchTerm`,
  // before that effect's next run sees either value, so it reads "no real
  // keystroke happened" and does not re-navigate and strip `exact` out from
  // under this pick. The router state asks SearchPage to scroll its results
  // into view (searchScroll.ts) — also when already on /search, where the
  // page does not remount and keys the scroll off `location.key`.
  const pickSuggestion = (name: string, section: NameSuggestionSection) => {
    lastSearchTermRef.current = name;
    setSearchTerm(name);
    setDrawerOpen(false);
    const params = new URLSearchParams();
    params.set("q", name);
    params.set("exact", "1");
    params.set("tab", section);
    navigateToResults(`/search?${params.toString()}`);
  };

  // "View more" under a section: the FULL (non-exact) results for the typed
  // term, on that section's tab, scrolled to the results. The box keeps the
  // typed term, so the live-search effect sees no keystroke; any debounce
  // still pending from the last keystroke is cancelled by this navigation
  // (the effect's cleanup runs on the location change).
  const viewMoreSuggestions = (section: NameSuggestionSection) => {
    const q = searchTerm.trim();
    if (!q) return;
    lastSearchTermRef.current = searchTerm;
    setDrawerOpen(false);
    const params = new URLSearchParams();
    params.set("q", q);
    params.set("tab", section);
    navigateToResults(`/search?${params.toString()}`);
  };

  const pickScope = (scope: CollectionScopePref) => {
    writeCollectionScope(scope);
    setDrawerOpen(false);
    navigate("/collection");
  };

  function Avatar({ size, cls }: { size: number; cls: string }) {
    if (avatarUrl) {
      return <img className={cls} src={avatarUrl} alt="" width={size} height={size} />;
    }
    return <span className={cls}>{initials}</span>;
  }

  const proBadge = paid ? <span className="cg-sh-pro">◆ PRO</span> : null;

  const navItems: NavItem[] = [
    { key: "home", to: "/", label: "Home", icon: ic.home },
    { key: "sets", to: "/sets", label: "Sets", icon: ic.sets },
    { key: "catalog", to: "/catalog", label: "Catalog", icon: ic.catalog },
    { key: "collection", to: "/collection", label: "My Collection", icon: ic.collection },
    { key: "deals", to: "/deals", label: "Deals", icon: ic.deals, badge: dealsCount },
    { key: "alerts", to: "/alerts", label: "Price alerts", icon: ic.alerts, badge: alertsCount, pill: true },
  ];

  const desktopNav = (
    <nav className="cg-sh-nav">
      {navItems.map((item) => (
        <Link key={item.to} to={item.to} className={`cg-sh-navitem${active === item.key ? " is-active" : ""}`}>
          <span className="cg-sh-navitem-label">{item.label}</span>
          {item.badge != null && item.badge > 0 && (
            <span className={`cg-sh-badge${item.pill ? " cg-sh-badge--pill" : ""}`}>{badgeText(item.badge)}</span>
          )}
        </Link>
      ))}
    </nav>
  );

  const searchField = (
    <SearchCombobox
      variant="desktop"
      inputRef={searchInputRef}
      value={searchTerm}
      onChange={setSearchTerm}
      onPick={pickSuggestion}
      onViewMore={viewMoreSuggestions}
      onFocus={() => setSearchFocused(true)}
      onBlur={() => setSearchFocused(false)}
      onSubmit={submitSearch}
      placeholder="Search cards, sets, sealed…"
      expanded={searchExpanded}
      showKbdHint
    />
  );

  const accountMenu = (
    <div className="cg-sh-pop cg-sh-accountpop" role="menu">
      <div className="cg-sh-accounthead">
        <Avatar size={44} cls="cg-sh-avatar cg-sh-avatar--lg" />
        <div className="cg-sh-accounthead-id">
          <div className="cg-sh-accounthead-name">{fullName}</div>
          {email && <div className="cg-sh-accounthead-email">{email}</div>}
        </div>
        <span className={`cg-sh-planpill${paid ? " is-pro" : ""}`}>{paid ? "PRO" : "FREE"}</span>
      </div>

      {!paid && canPurchase && (
        <Link to="/settings#set-sec-plan" className="cg-sh-upgraderow" onClick={() => setAccountOpen(false)}>
          <div className="cg-sh-upgraderow-copy">
            <div className="cg-sh-upgraderow-title">Upgrade to Seller Pro</div>
            <div className="cg-sh-upgraderow-sub">Live comps, alerts &amp; graded prices</div>
          </div>
          <span className="cg-sh-upgraderow-btn">UPGRADE</span>
        </Link>
      )}

      <div className="cg-sh-menu">
        <Link to="/settings" className="cg-sh-menuitem" onClick={() => setAccountOpen(false)}>
          <span className="cg-sh-menuitem-ic">{ic.settings}</span>
          <span className="cg-sh-menuitem-label">Settings</span>
        </Link>
        <Link to="/settings#set-sec-plan" className="cg-sh-menuitem" onClick={() => setAccountOpen(false)}>
          <span className="cg-sh-menuitem-ic">{ic.billing}</span>
          <span className="cg-sh-menuitem-label">{canPurchase ? "Plan & billing" : "Plan"}</span>
          <span className={`cg-sh-menutag${paid ? " is-pro" : ""}`}>{paid ? "PRO" : "FREE"}</span>
        </Link>
        {isOperator && (
          <Link to="/admin" className="cg-sh-menuitem" onClick={() => setAccountOpen(false)}>
            <span className="cg-sh-menuitem-ic">{ic.deals}</span>
            <span className="cg-sh-menuitem-label">Ingest Health</span>
          </Link>
        )}
        <button
          type="button"
          className="cg-sh-menuitem"
          onClick={() => setTheme(theme === "light" ? "dark" : "light")}
        >
          <span className="cg-sh-menuitem-ic">{ic.theme}</span>
          <span className="cg-sh-menuitem-label">{theme === "light" ? "Dark mode" : "Light mode"}</span>
        </button>
      </div>

      <div className="cg-sh-menu cg-sh-menu--foot">
        <button type="button" className="cg-sh-menuitem cg-sh-menuitem--danger" onClick={() => void onSignOut()}>
          <span className="cg-sh-menuitem-ic">{ic.power}</span>
          <span className="cg-sh-menuitem-label">Sign out</span>
        </button>
      </div>
    </div>
  );

  // Logged-out visitors have no account menu to carry the theme toggle (it
  // otherwise only lives inside accountMenu/the drawer, both gated on
  // `userId`), so public browsing — a first-class supported mode — had no way
  // to switch themes at all. This standalone button is that toggle's only
  // home for a signed-out visitor.
  const themeToggleButton = (
    <button
      type="button"
      className="cg-sh-themebtn"
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
    >
      {ic.theme}
    </button>
  );

  const accountArea = !userId ? (
    <div className="cg-sh-loggedout-actions">
      {themeToggleButton}
      <Link to={signInPath(location.pathname + location.search)} className="cg-sh-signin">
        Sign in
      </Link>
    </div>
  ) : paid ? (
    <div className="cg-sh-account" ref={accountRef}>
      <button
        type="button"
        className={`cg-sh-chip${accountOpen ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={accountOpen}
        onClick={() => setAccountOpen((v) => !v)}
      >
        <Avatar size={30} cls="cg-sh-avatar" />
        <span className="cg-sh-chip-name">{chipName}</span>
        <span className="cg-sh-chip-caret">{ic.chevron}</span>
      </button>
      {accountOpen && accountMenu}
    </div>
  ) : (
    <div className="cg-sh-account" ref={accountRef}>
      {canPurchase && (
        <Link to="/settings#set-sec-plan" className="cg-sh-upgradebtn">◆ UPGRADE TO PRO</Link>
      )}
      <button
        type="button"
        className="cg-sh-avatarbtn"
        aria-haspopup="menu"
        aria-expanded={accountOpen}
        onClick={() => setAccountOpen((v) => !v)}
      >
        <Avatar size={36} cls="cg-sh-avatar cg-sh-avatar--bare" />
      </button>
      {accountOpen && accountMenu}
    </div>
  );

  /* ── Mobile drawer (account / overflow) ────────────────────────────────── */
  const drawer = drawerOpen && (
    <div className="cg-sh-drawer-root">
      <div className="cg-sh-scrim" onClick={() => setDrawerOpen(false)} />
      <div className="cg-sh-drawer" role="dialog" aria-label="Menu" ref={drawerRef}>
        <div className="cg-sh-drawer-head">
          {userId ? (
            <>
              <Avatar size={44} cls="cg-sh-avatar cg-sh-avatar--lg" />
              <div className="cg-sh-accounthead-id">
                <div className="cg-sh-accounthead-name">{fullName}</div>
                {email && <div className="cg-sh-accounthead-email">{email}</div>}
              </div>
            </>
          ) : (
            <div className="cg-sh-accounthead-id">
              <div className="cg-sh-accounthead-name">Card Garage</div>
              <div className="cg-sh-accounthead-email">Not signed in</div>
            </div>
          )}
          <button type="button" className="cg-sh-drawer-close" aria-label="Close menu" onClick={() => setDrawerOpen(false)}>
            {ic.close}
          </button>
        </div>

        <div className="cg-sh-drawer-body">
          <Link to="/" className={`cg-sh-drawer-item${active === "home" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.home}</span>
            <span className="cg-sh-drawer-label">Home</span>
          </Link>
          <Link to="/sets" className={`cg-sh-drawer-item${active === "sets" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.sets}</span>
            <span className="cg-sh-drawer-label">Sets</span>
          </Link>
          <Link to="/catalog" className={`cg-sh-drawer-item${active === "catalog" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.catalog}</span>
            <span className="cg-sh-drawer-label">Catalog</span>
          </Link>

          <div className="cg-sh-drawer-divider" />

          <div className={`cg-sh-drawer-item${active === "collection" ? " is-active" : ""}`}>
            <Link to="/collection" className="cg-sh-drawer-item-main" onClick={() => setDrawerOpen(false)}>
              <span className="cg-sh-drawer-ic">{ic.collection}</span>
              <span className="cg-sh-drawer-label">My Collection</span>
            </Link>
          </div>
          {/* Same switcher as the persistent binder control — a phone user must be
              able to see and change which binder they're writing into. */}
          {session && <BinderSwitcher session={session} onPicked={() => setDrawerOpen(false)} />}
          <button type="button" className={`cg-sh-drawer-sub${scope === "all" ? " is-selected" : ""}`} onClick={() => pickScope("all")}>
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">All</span>
            {scope === "all" && <span className="cg-sh-check">{ic.check}</span>}
          </button>
          <button type="button" className={`cg-sh-drawer-sub${scope === "singles" ? " is-selected" : ""}`} onClick={() => pickScope("singles")}>
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Singles</span>
            {scope === "singles" && <span className="cg-sh-check">{ic.check}</span>}
          </button>
          <button type="button" className={`cg-sh-drawer-sub${scope === "sealed" ? " is-selected" : ""}`} onClick={() => pickScope("sealed")}>
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Sealed</span>
            {scope === "sealed" && <span className="cg-sh-check">{ic.check}</span>}
          </button>

          <div className="cg-sh-drawer-divider" />

          <Link to="/deals" className={`cg-sh-drawer-item${active === "deals" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.deals}</span>
            <span className="cg-sh-drawer-label">Deals</span>
            {dealsCount > 0 && <span className="cg-sh-badge">{badgeText(dealsCount)} new</span>}
          </Link>
          <Link to="/alerts" className={`cg-sh-drawer-item${active === "alerts" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.alerts}</span>
            <span className="cg-sh-drawer-label">Price alerts</span>
            {alertsCount > 0 && <span className="cg-sh-badge cg-sh-badge--pill">{badgeText(alertsCount)}</span>}
          </Link>

          <div className="cg-sh-drawer-divider" />

          <Link to="/settings" className={`cg-sh-drawer-item${active === "settings" ? " is-active" : ""}`} onClick={() => setDrawerOpen(false)}>
            <span className="cg-sh-drawer-ic">{ic.settings}</span>
            <span className="cg-sh-drawer-label">Settings</span>
          </Link>
          {isOperator && (
            <Link to="/admin" className="cg-sh-drawer-item" onClick={() => setDrawerOpen(false)}>
              <span className="cg-sh-drawer-ic">{ic.deals}</span>
              <span className="cg-sh-drawer-label">Ingest Health</span>
            </Link>
          )}
          <button type="button" className="cg-sh-drawer-item" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>
            <span className="cg-sh-drawer-ic">{ic.theme}</span>
            <span className="cg-sh-drawer-label">{theme === "light" ? "Dark mode" : "Light mode"}</span>
          </button>
        </div>

        {userId && !paid && canPurchase && (
          <Link to="/settings#set-sec-plan" className="cg-sh-drawer-upgrade" onClick={() => setDrawerOpen(false)}>
            <div className="cg-sh-upgraderow-copy">
              <div className="cg-sh-upgraderow-title">Seller Pro</div>
              <div className="cg-sh-upgraderow-sub">Unlimited cards &amp; alerts</div>
            </div>
            <span className="cg-sh-upgraderow-btn">UPGRADE</span>
          </Link>
        )}

        <div className="cg-sh-drawer-foot">
          {userId ? (
            <button type="button" className="cg-sh-drawer-signout" onClick={() => void onSignOut()}>
              <span className="cg-sh-drawer-ic">{ic.power}</span> Sign out
            </button>
          ) : (
            <Link to={signInPath(location.pathname + location.search)} className="cg-sh-drawer-signout cg-sh-drawer-signout--in" onClick={() => setDrawerOpen(false)}>
              Sign in
            </Link>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="cg-sh-root">
      <header className={`cg-sh${scrolled ? " is-scrolled" : ""}`}>
        <div className="cg-sh-inner">
          {/* Desktop bar — two rows: brand + domain + search + account on top,
              subnav + persistent binder control below. */}
          <div className="cg-sh-desktop">
            <div className="cg-sh-deskrow cg-sh-deskrow--main">
              <Link to="/" className="cg-sh-brand" onClick={() => setSearchTerm("")}>
                <span className="cg-sh-glyph">CG</span>
                <span className="cg-sh-brand-text">
                  <span className="cg-sh-brand-name">Card Garage</span>
                  <span className="cg-sh-brand-kicker">COLLECTION TRACKER</span>
                </span>
              </Link>
              {proBadge}
              <DomainSwitch />
              {searchField}
              {accountArea}
            </div>
            <div className="cg-sh-deskrow cg-sh-deskrow--sub">
              {desktopNav}
              <div className="cg-sh-spacer" />
              <BinderControl session={session} />
            </div>
          </div>

          {/* Mobile top bar — brand + menu, then a full-width search row, then an
              adaptive icon subnav with the binder control (replaces the removed
              bottom tab bar, D3). */}
          <div className="cg-sh-mobile">
            <div className="cg-sh-mobile-row1">
              <Link to="/" className="cg-sh-brand cg-sh-brand--sm" onClick={() => setSearchTerm("")}>
                <span className="cg-sh-glyph">CG</span>
                <span className="cg-sh-brand-name">Card Garage</span>
              </Link>
              {proBadge}
              {userId ? (
                <button type="button" className="cg-sh-avatarbtn" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
                  <Avatar size={34} cls="cg-sh-avatar cg-sh-avatar--bare" />
                </button>
              ) : (
                <div className="cg-sh-loggedout-actions">
                  {themeToggleButton}
                  <Link to={signInPath(location.pathname + location.search)} className="cg-sh-signin cg-sh-signin--sm">
                    Sign in
                  </Link>
                </div>
              )}
            </div>
            <div className="cg-sh-mobile-searchrow">
              <SearchCombobox
                variant="mobile"
                inputRef={mobileSearchInputRef}
                value={searchTerm}
                onChange={setSearchTerm}
                onPick={pickSuggestion}
                onViewMore={viewMoreSuggestions}
                onSubmit={submitSearch}
                placeholder="Search cards, sets, sealed…"
              />
              {/* Cards/Sealed domain switch (D1): mobile had no way to reach
                  it at all -- desktop only renders <DomainSwitch> in its top
                  brand row, which has no mobile equivalent. Placed beside the
                  search field rather than in the brand row (tried first) or
                  the icon subnav below: the brand row had no width to spare
                  without hiding "Card Garage" on nearly every phone, and this
                  spot needs no such compromise -- the search field is the one
                  element in this header built to flex, so it simply gives up
                  width to its new neighbor. Search leads (operator call) so
                  the search field -- the thing every visitor uses -- lands in
                  the same left-aligned spot every row does, rather than
                  jogging right on this one row alone. */}
              <DomainSwitch />
            </div>
            <div className="cg-sh-mobile-nav">
              {/* Drop the "My Collection" icon on mobile (issue #55): the
                  persistent binder control at the end of this row already
                  represents the collection (shows the active collection name,
                  opens the switcher, and its scope buttons navigate to
                  /collection), and the drawer keeps a direct "My Collection"
                  link. Six icons + the binder overflowed the ~350px row into a
                  horizontal scroll that crowded the binder button; dropping the
                  redundant one lets everything fit. */}
              {navItems
                .filter((item) => item.key !== "collection")
                .map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`cg-sh-mnav${active === item.key ? " is-active" : ""}`}
                    aria-label={item.label}
                  >
                    <span className="cg-sh-mnav-ic">
                      {item.icon}
                      {item.badge != null && item.badge > 0 && <span className="cg-sh-mnav-dot" />}
                    </span>
                    <span className="cg-sh-mnav-label">{item.label}</span>
                  </Link>
                ))}
              <BinderControl session={session} variant="mobile" />
            </div>
          </div>
        </div>
      </header>

      {drawer}
    </div>
  );
}
