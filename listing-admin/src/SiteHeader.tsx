import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { signInPath } from "./authRedirect";
import { useIsOperator } from "./useIsOperator";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { isPaidTier } from "./tierConfig";
import { useProfile } from "./settings/useAccountSettings";
import { avatarInitials } from "./settings/settingsModel";
import { useDealsBadgeCount, useAlertsBadgeCount } from "./useHeaderBadges";
import { writeCollectionScope, type CollectionScopePref } from "./collectionScope";
import { useDismiss } from "./ui";
import BinderSwitcher from "./BinderSwitcher";

interface Props {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void | Promise<void>;
}

type ActivePage = "collection" | "deals" | "alerts" | "settings" | null;

// Debounce for live header search — waits for a typing pause before routing.
const SEARCH_DEBOUNCE_MS = 300;

function activePageFor(pathname: string): ActivePage {
  if (pathname.startsWith("/collection") || pathname.startsWith("/set")) return "collection";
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
  collection: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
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

export default function SiteHeader({ session, theme, setTheme, onSignOut }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  const active = activePageFor(location.pathname);
  const onSearchPage = location.pathname === "/search";
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const { data: profile } = useProfile(userId);
  const dealsCount = useDealsBadgeCount();
  const alertsCount = useAlertsBadgeCount(userId);

  const paid = isPaidTier(tier);
  const email = session?.user?.email ?? "";
  const displayName = profile?.display_name?.trim() || "";
  const chipName = (displayName || email.split("@")[0] || "Account").split(" ")[0];
  const fullName = displayName || email.split("@")[0] || "Account";
  const initials = avatarInitials(displayName || null, email || null);
  const avatarUrl = profile?.avatar_url || null;

  const [accountOpen, setAccountOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  // The search field starts compact and widens on focus / while it holds a
  // term. On /search it's the page's single search bar, so it stays expanded.
  const [searchFocused, setSearchFocused] = useState(false);
  const searchExpanded = searchFocused || searchTerm.trim() !== "" || onSearchPage;

  const accountRef = useRef<HTMLDivElement>(null);
  const collectionRef = useRef<HTMLDivElement>(null);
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
    setCollectionOpen(false);
    setDrawerOpen(false);
  }, [location.pathname]);

  // Dismiss the account menu, the My Collection caret dropdown and the mobile
  // drawer on outside-pointerdown + Escape (+ resize). None of these closed on
  // scroll before, so closeOnScroll:false preserves that. The drawer already
  // has a scrim for outside clicks; useDismiss adds the Escape/resize close it
  // shared with the popovers in the old hand-rolled effect.
  useDismiss({ active: accountOpen, ref: accountRef, onDismiss: () => setAccountOpen(false), closeOnScroll: false });
  useDismiss({ active: collectionOpen, ref: collectionRef, onDismiss: () => setCollectionOpen(false), closeOnScroll: false });
  useDismiss({ active: drawerOpen, ref: drawerRef, onDismiss: () => setDrawerOpen(false), closeOnScroll: false });

  // "/" focuses the header search field (design shortcut), unless the user is
  // already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      (searchInputRef.current ?? mobileSearchInputRef.current)?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
      navigate(q ? `/search?q=${encodeURIComponent(q)}` : "/", { replace: onSearch });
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
  useEffect(() => {
    if (onSearchPage) searchInputRef.current?.focus();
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
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : onSearchPage ? "/" : "/search", {
      replace: onSearchPage,
    });
  };

  const pickScope = (scope: CollectionScopePref) => {
    writeCollectionScope(scope);
    setCollectionOpen(false);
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

  const collectionNav = (
    <div className="cg-sh-navitem-wrap" ref={collectionRef}>
      <div className={`cg-sh-navitem${active === "collection" ? " is-active" : ""}`}>
        <Link to="/collection" className="cg-sh-navitem-label">My Collection</Link>
        <button
          type="button"
          className={`cg-sh-caret${collectionOpen ? " is-open" : ""}`}
          aria-label="Switch collection view"
          aria-expanded={collectionOpen}
          onClick={() => setCollectionOpen((v) => !v)}
        >
          {ic.chevron}
        </button>
      </div>
      {collectionOpen && (
        <div className="cg-sh-pop cg-sh-viewpop" role="menu">
          {/* Which collection (personal or a shared binder) sits above which
              VIEW of it — the binder is the context, singles/sealed the lens.
              Only mounted for a signed-in user: BinderSwitcher runs a
              per-user query and this header also renders for anon visitors. */}
          {session && (
            <>
              <BinderSwitcher session={session} onPicked={() => setCollectionOpen(false)} />
              <div className="cg-bs-sep" />
            </>
          )}
          <div className="cg-sh-pop-eyebrow">View</div>
          <div className="cg-sh-viewrows">
            <button type="button" className="cg-sh-viewrow is-selected" onClick={() => pickScope("singles")}>
              <span className="cg-sh-dot" />
              <span className="cg-sh-viewrow-label">Singles</span>
              <span className="cg-sh-check">{ic.check}</span>
            </button>
            <button type="button" className="cg-sh-viewrow" onClick={() => pickScope("sealed")}>
              <span className="cg-sh-dot" />
              <span className="cg-sh-viewrow-label">Sealed</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const desktopNav = (
    <nav className="cg-sh-nav">
      {collectionNav}
      <Link to="/deals" className={`cg-sh-navitem${active === "deals" ? " is-active" : ""}`}>
        <span className="cg-sh-navitem-label">Deals</span>
        {dealsCount > 0 && <span className="cg-sh-badge">{badgeText(dealsCount)}</span>}
      </Link>
      <Link to="/alerts" className={`cg-sh-navitem${active === "alerts" ? " is-active" : ""}`}>
        <span className="cg-sh-navitem-label">Price alerts</span>
        {alertsCount > 0 && <span className="cg-sh-badge cg-sh-badge--pill">{badgeText(alertsCount)}</span>}
      </Link>
    </nav>
  );

  const searchField = (
    <form
      className={`cg-sh-search cg-sh-search--desktop${searchExpanded ? " is-expanded" : ""}`}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submitSearch();
      }}
    >
      <span className="cg-sh-search-ic">{ic.search}</span>
      <input
        ref={searchInputRef}
        type="search"
        className="cg-sh-search-input"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        placeholder="Search cards, sets, sealed…"
        aria-label="Search cards"
        autoComplete="off"
      />
    </form>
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

      {!paid && (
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
          <span className="cg-sh-menuitem-label">Plan &amp; billing</span>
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

  const accountArea = !userId ? (
    <Link to={signInPath(location.pathname + location.search)} className="cg-sh-signin">
      Sign in
    </Link>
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
      <Link to="/settings#set-sec-plan" className="cg-sh-upgradebtn">◆ UPGRADE TO PRO</Link>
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

  /* ── Mobile bottom tab bar ─────────────────────────────────────────────── */
  const tabs: { key: ActivePage; to: string; label: string; icon: ReactNode; dot?: boolean }[] = [
    { key: "collection", to: "/collection", label: "Collection", icon: ic.collection },
    { key: "deals", to: "/deals", label: "Deals", icon: ic.deals },
    { key: "alerts", to: "/alerts", label: "Alerts", icon: ic.alerts, dot: alertsCount > 0 },
    { key: "settings", to: "/settings", label: "Settings", icon: ic.settings },
  ];

  /* ── Mobile drawer ─────────────────────────────────────────────────────── */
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
          <div className={`cg-sh-drawer-item${active === "collection" ? " is-active" : ""}`}>
            <Link to="/collection" className="cg-sh-drawer-item-main" onClick={() => setDrawerOpen(false)}>
              <span className="cg-sh-drawer-ic">{ic.collection}</span>
              <span className="cg-sh-drawer-label">My Collection</span>
            </Link>
          </div>
          {/* Same switcher as the desktop caret dropdown — a phone user must be
              able to see and change which binder they're writing into. */}
          {session && (
            <BinderSwitcher session={session} onPicked={() => setDrawerOpen(false)} />
          )}
          <button type="button" className="cg-sh-drawer-sub is-selected" onClick={() => pickScope("singles")}>
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Singles</span>
            <span className="cg-sh-check">{ic.check}</span>
          </button>
          <button type="button" className="cg-sh-drawer-sub" onClick={() => pickScope("sealed")}>
            <span className="cg-sh-dot" />
            <span className="cg-sh-viewrow-label">Sealed</span>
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

        {userId && !paid && (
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
          {/* Desktop bar — two rows: nav on top, search on its own row below. */}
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
              {desktopNav}
              <div className="cg-sh-spacer" />
              {accountArea}
            </div>
            <div className="cg-sh-deskrow cg-sh-deskrow--search">
              {searchField}
            </div>
          </div>

          {/* Mobile top bar (two rows) */}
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
                <Link to={signInPath(location.pathname + location.search)} className="cg-sh-signin cg-sh-signin--sm">
                  Sign in
                </Link>
              )}
            </div>
            <form
              className="cg-sh-search cg-sh-search--mobile"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                submitSearch();
              }}
            >
              <span className="cg-sh-search-ic">{ic.search}</span>
              <input
                ref={mobileSearchInputRef}
                type="search"
                className="cg-sh-search-input"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search cards, sets, sealed…"
                aria-label="Search cards"
                autoComplete="off"
              />
            </form>
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav className="cg-sh-tabbar">
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} className={`cg-sh-tab${active === t.key ? " is-active" : ""}`}>
            <span className="cg-sh-tab-ic">
              {t.icon}
              {t.dot && <span className="cg-sh-tab-dot" />}
            </span>
            <span className="cg-sh-tab-label">{t.label}</span>
          </Link>
        ))}
      </nav>

      {drawer}
    </div>
  );
}
