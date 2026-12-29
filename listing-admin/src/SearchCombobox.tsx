import { useEffect, useRef, useState, type RefObject } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useDismiss, IconSearch, IconClose, CardArt, BoxArt } from "./ui";
import {
  useNameSuggestions,
  formatNameSuggestion,
  nameSuggestionsEligible,
  sectionHasMore,
  EMPTY_NAME_SUGGESTIONS,
  useSuggestionArt,
  suggestionArtKey,
  type NameSuggestionRow,
  type NameSuggestionSection,
} from "./nameSuggestions";
import { SCROLL_TO_RESULTS_STATE, wantsScrollToResults } from "./searchScroll";
import "./search.css";

// Debounce for live search: waits for a typing pause before routing.
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Header search field + autocomplete dropdown — one implementation shared by
 * the header (`desktop`) and the /search page on phones (`mobile`), since both
 * need identical combobox behaviour.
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
 * off to `onViewMore(section)`. Navigation is the caller's job (useLiveSearch's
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
  { key: "cards", label: "Cards", moreLabel: "See all cards" },
  { key: "sealed", label: "Boxes and packs", moreLabel: "See all boxes and packs" },
];

export function SearchCombobox({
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
  showKbdHint?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const formRef = useRef<HTMLFormElement>(null);
  const suggestQuery = useNameSuggestions(value);
  const grouped = suggestQuery.data ?? EMPTY_NAME_SUGGESTIONS;
  const art = useSuggestionArt(grouped).data;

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
    if (!showList) {
      if (e.key === "ArrowDown" && !open) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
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
      className={`cx-search cx-search--${variant}`}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(false);
        onSubmit();
      }}
    >
      <IconSearch size={22} className="cx-search-ic" />
      <input
        ref={inputRef}
        type="search"
        className="cx-search-input"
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
        // Focus alone never opens the list: landing on /search focuses this
        // field, and the suggestions would cover the results. Typing, clicking
        // or the down arrow opens it.
        onFocus={() => onFocus?.()}
        onClick={() => setOpen(true)}
        onBlur={() => onBlur?.()}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label="Search cards and sealed products"
        autoComplete="off"
      />
      {showKbdHint && <span className="cx-search-kbd" aria-hidden>/</span>}
      {variant === "mobile" && value !== "" && (
        <button
          type="button"
          className="sd-search-clear"
          aria-label="Clear"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
        >
          <IconClose size={20} />
        </button>
      )}
      {showList && (
        <div className="cx-suggest cx-surface" role="listbox" id={listId} aria-label="Search suggestions">
          {sections.map((sec) => {
            const labelId = `cg-sh-suggest-${variant}-${sec.key}-label`;
            return (
              <div key={sec.key} role="group" aria-labelledby={labelId} className="cx-suggest-section">
                <div id={labelId} className="cx-suggest-section-label" role="presentation">
                  {sec.label}
                </div>
                {sec.fuzzy && (
                  <div className="cx-suggest-group-label" role="presentation">
                    Did you mean
                  </div>
                )}
                {sec.rows.map((row) => {
                  const i = flatIndex++;
                  const item: ComboItem = { type: "option", section: sec.key, row };
                  const found = art?.get(suggestionArtKey(sec.key, row.display_name));
                  const Art = sec.key === "cards" ? CardArt : BoxArt;
                  return (
                    <div
                      key={`${sec.key}-${row.display_name}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={highlight === i}
                      aria-label={formatNameSuggestion(row.display_name, row.card_count)}
                      className={`cx-suggest-option${highlight === i ? " is-active" : ""}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => activate(item)}
                      onMouseEnter={() => hoverHighlight(i)}
                    >
                      <span className="sd-suggest-art" aria-hidden="true">
                        <Art imageUrl={found?.imageUrl} name={row.display_name} />
                      </span>
                      <span className="sd-suggest-text">
                        <span className="cx-suggest-name">{row.display_name}</span>
                        <span className="cx-suggest-count">
                          {found?.sub || (sec.key === "cards" ? `${row.card_count} ${row.card_count === 1 ? "card" : "cards"}` : "")}
                        </span>
                      </span>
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
                        className={`cx-suggest-option cx-suggest-more${highlight === i ? " is-active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => activate(item)}
                        onMouseEnter={() => hoverHighlight(i)}
                      >
                        <span className="cx-suggest-name">See all</span>
                        <span className="cx-suggest-more-arrow" aria-hidden>→</span>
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

/**
 * The live-search behaviour behind the search field: typing routes to /search
 * (debounced), the field mirrors ?q=, a pick does an exact-name search.
 *
 * Two fields can be mounted at once, the header's and the /search page's own on
 * phones. They stay in step through the URL. Only the header one (`isHeader`)
 * does the things that must happen once per app: the "/" and Cmd+K shortcuts,
 * dropping ?q= on a reload, and taking focus when /search opens.
 */
export function useLiveSearch({ isHeader }: { isHeader: boolean }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const onSearchPage = location.pathname === "/search";
  const [searchTerm, setSearchTerm] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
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

  // "/" and Cmd/Ctrl+K focus the header search field (design shortcuts, D12),
  // unless the user is already typing somewhere.
  useEffect(() => {
    if (!isHeader) return;
    const onKey = (e: KeyboardEvent) => {
      const isSlash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      const isCmdK = (e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K");
      if (!isSlash && !isCmdK) return;
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isHeader]);

  // Build the /search target for a term. When ALREADY on /search we preserve the
  // page's other query params (tab + per-group filters + page — SearchPage keeps
  // them in the URL, Phase 4) and only swap ?q=, so refining a search in place
  // doesn't blow away the active tab/filters. From any other route there are no
  // such params to keep, so it's the bare /search?q=. An empty term exits to home
  // (on /search) or the bare results page (elsewhere).
  const buildSearchTarget = (term: string): string => {
    const onSearch = location.pathname === "/search";
    // The page's own field (phones) stays on /search when cleared.
    if (!term) return onSearch && isHeader ? "/" : "/search";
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
  // input keeps focus while results update. Clearing the header field on /search
  // goes home; clearing the page's own field (phones) stays on /search.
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
      // (the guards above cover every other empty case).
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
    if (isHeader && location.key === initialLocationKeyRef.current && isReloadRef.current) return;
    setSearchTerm(new URLSearchParams(location.search).get("q") ?? "");
  }, [isHeader, onSearchPage, location.search, location.key, searchFocused]);

  // A genuine reload (F5 / Cmd-R) of /search?q= drops the query and returns to
  // the catalog — a refresh starts fresh, not mid-search. A fresh open of the
  // same URL (pasted link, bookmark, new tab) is left intact so /search?q= URLs
  // stay shareable. Runs on the header's one mount; navigate + clear are
  // idempotent, so StrictMode's double invoke in dev is harmless.
  useEffect(() => {
    if (isHeader && isReloadRef.current && location.pathname === "/search") {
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
  // this is a no-op there, and the page's own field never does it: no surprise
  // keyboard pop.
  // Skipped when the landing IS a dropdown pick / "View more" (PUSH or
  // REPLACE carrying the scroll state): SearchPage moves focus to its results
  // region (the mobile field also blurs itself), and refocusing here would
  // reopen the dropdown over the results. Back/Forward onto such an entry
  // (POP) is an ordinary landing — SearchPage ignores the state then too —
  // so the field is focused as usual.
  useEffect(() => {
    const isPickLanding = navigationType !== "POP" && wantsScrollToResults(location.state);
    if (isHeader && onSearchPage && !isPickLanding) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSearchPage]);

  // Submitting the header search routes to the dedicated /search results page,
  // carrying the typed term as ?q=. This is deliberately separate from the
  // dashboard's own browse omnibox — the header no longer seeds it. Live search
  // usually gets there first; Enter just short-circuits the debounce.
  const submitSearch = () => {
    const q = searchTerm.trim();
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
    const params = new URLSearchParams();
    params.set("q", q);
    params.set("tab", section);
    navigateToResults(`/search?${params.toString()}`);
  };

  return {
    clear: () => setSearchTerm(""),
    inputRef,
    fieldProps: {
      inputRef,
      value: searchTerm,
      onChange: setSearchTerm,
      onPick: pickSuggestion,
      onViewMore: viewMoreSuggestions,
      onFocus: () => setSearchFocused(true),
      onBlur: () => setSearchFocused(false),
      onSubmit: submitSearch,
    },
  };
}

/** The /search page's own field, for phones, where the header has none. */
export function SearchField({ placeholder = "Search cards and boxes" }: { placeholder?: string }) {
  const { fieldProps } = useLiveSearch({ isHeader: false });
  return <SearchCombobox variant="mobile" placeholder={placeholder} {...fieldProps} />;
}
