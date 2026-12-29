import { useEffect, useRef, useState, type ComponentType } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { signInPath } from "./authRedirect";
import { useIsOperator } from "./useIsOperator";
import { useProfile } from "./settings/useAccountSettings";
import { avatarInitials } from "./settings/settingsModel";
import { useDealsBadgeCount, useAlertsBadgeCount } from "./useHeaderBadges";
import { useActiveCollection } from "./activeCollection";
import {
  useDismiss,
  Sheet,
  IconBell,
  IconChevronDown,
  IconCollection,
  IconDeals,
  IconHome,
  IconMoon,
  IconSearch,
  IconSets,
  IconSun,
} from "./ui";
import BinderSwitcher from "./BinderSwitcher";
import { SearchCombobox, useLiveSearch } from "./SearchCombobox";

interface Props {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void | Promise<void>;
}

/** Set on <html> while the bottom nav is mounted; tokens.css sizes --cx-nav-h from it. */
const HAS_NAV_CLASS = "cx-has-nav";

type NavKey = "home" | "sets" | "search" | "collection" | "deals";

/** Which of the five places a route belongs to. Cards and sets live under Sets. */
export function activeNavFor(pathname: string): NavKey | null {
  if (pathname === "/") return "home";
  const root = pathname.split("/")[1];
  if (root === "sets" || root === "set" || root === "catalog" || root === "card") return "sets";
  if (root === "search") return "search";
  if (root === "collection") return "collection";
  if (root === "deals") return "deals";
  return null;
}

const NAV: { key: NavKey; to: string; label: string; icon: ComponentType }[] = [
  { key: "home", to: "/", label: "Home", icon: IconHome },
  { key: "sets", to: "/sets", label: "Sets", icon: IconSets },
  { key: "search", to: "/search", label: "Search", icon: IconSearch },
  { key: "collection", to: "/collection", label: "Collection", icon: IconCollection },
  { key: "deals", to: "/deals", label: "Deals", icon: IconDeals },
];

function badgeText(n: number): string {
  return n > 99 ? "99+" : String(n);
}

/**
 * The five links. Rendered twice: in the header (shown from 900px) and as the
 * fixed bar at the bottom (shown below 900px). CSS hides one of them, so only
 * one is ever in the accessibility tree.
 */
function NavLinks({ active, dealsCount }: { active: NavKey | null; dealsCount: number }) {
  return NAV.map(({ key, to, label, icon: Icon }) => {
    const count = key === "deals" ? dealsCount : 0;
    return (
      <Link
        key={key}
        to={to}
        className="cx-nav-link"
        aria-current={active === key ? "page" : undefined}
        aria-label={count > 0 ? `${label}, ${badgeText(count)}` : label}
      >
        <span className="cx-nav-ic">
          <Icon />
          {count > 0 && (
            <span className="cx-badge" aria-hidden="true">
              {badgeText(count)}
            </span>
          )}
        </span>
        <span className="cx-nav-label">{label}</span>
      </Link>
    );
  });
}

/** The binder's name. Opens the binder list in a sheet. */
function BinderPill({ session }: { session: Session }) {
  const active = useActiveCollection(session.user.id);
  const [open, setOpen] = useState(false);
  const name = active.isPersonal ? "My Collection" : (active.collection?.name ?? "My Collection");
  return (
    <>
      <button
        type="button"
        className="cx-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${name}, switch binder`}
        onClick={() => setOpen(true)}
      >
        <span className="cx-pill-name">{name}</span>
        <IconChevronDown size={18} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your binders">
        <BinderSwitcher session={session} onPicked={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function ThemeButton({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  return (
    <button
      type="button"
      className="cx-iconbtn"
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
    >
      {theme === "light" ? <IconMoon /> : <IconSun />}
    </button>
  );
}

function AlertsBell({ userId }: { userId: string }) {
  const count = useAlertsBadgeCount(userId);
  return (
    <Link
      to="/alerts"
      className="cx-iconbtn"
      aria-label={count > 0 ? `Price alerts, ${badgeText(count)}` : "Price alerts"}
    >
      <IconBell />
      {count > 0 && (
        <span className="cx-badge" aria-hidden="true">
          {badgeText(count)}
        </span>
      )}
    </Link>
  );
}

function ProfileMenu({
  session,
  onSignOut,
}: {
  session: Session;
  onSignOut: () => void | Promise<void>;
}) {
  const location = useLocation();
  const userId = session.user.id;
  const { isOperator } = useIsOperator(userId);
  const { data: profile } = useProfile(userId);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss({ active: open, ref, onDismiss: () => setOpen(false), closeOnScroll: false });
  useEffect(() => setOpen(false), [location.pathname]);

  const email = session.user.email ?? "";
  const displayName = profile?.display_name?.trim() || "";
  const close = () => setOpen(false);

  return (
    <div className="cx-profile" ref={ref}>
      <button
        type="button"
        className="cx-iconbtn"
        aria-expanded={open}
        aria-label="Your account"
        onClick={() => setOpen((v) => !v)}
      >
        {profile?.avatar_url ? (
          <img className="cx-avatar" src={profile.avatar_url} alt="" width={30} height={30} />
        ) : (
          <span className="cx-avatar">{avatarInitials(displayName || null, email || null)}</span>
        )}
      </button>
      {open && (
        <div className="cx-menu cx-surface">
          <div className="cx-menu-who">
            <span className="cx-row-title">{displayName || email.split("@")[0] || "Account"}</span>
            {email && <span className="cx-row-sub">{email}</span>}
          </div>
          <Link to="/settings" className="cx-menu-item" onClick={close}>
            Settings
          </Link>
          {isOperator && (
            <Link to="/admin" className="cx-menu-item" onClick={close}>
              Admin
            </Link>
          )}
          <button
            type="button"
            className="cx-menu-item"
            onClick={() => {
              close();
              void onSignOut();
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The one header above every route except /auth and /reset-password (App.tsx
 * `HeaderGate`), plus the bottom nav on phones. Its background is the colour
 * block, so a page's <Hero> continues straight on from it.
 */
export default function SiteHeader({ session, theme, setTheme, onSignOut }: Props) {
  const location = useLocation();
  const active = activeNavFor(location.pathname);
  const dealsCount = useDealsBadgeCount();
  const search = useLiveSearch({ isHeader: true });

  useEffect(() => {
    document.documentElement.classList.add(HAS_NAV_CLASS);
    return () => document.documentElement.classList.remove(HAS_NAV_CLASS);
  }, []);

  return (
    <>
      <header className="cx-header cx-on-block">
        <div className="cx-header-in">
          <Link
            to="/"
            className={`cx-wordmark${session ? " cx-wordmark--wide" : ""}`}
            onClick={search.clear}
          >
            Card Garage
          </Link>
          {session && <BinderPill session={session} />}
          <nav className="cx-topnav" aria-label="Main">
            <NavLinks active={active} dealsCount={dealsCount} />
          </nav>
          <SearchCombobox
            variant="desktop"
            placeholder="Search cards and boxes"
            showKbdHint
            {...search.fieldProps}
          />
          <div className="cx-header-acts">
            {session && <AlertsBell userId={session.user.id} />}
            <ThemeButton theme={theme} setTheme={setTheme} />
            {session ? (
              <ProfileMenu session={session} onSignOut={onSignOut} />
            ) : (
              <Link to={signInPath(location.pathname + location.search)} className="cx-signin">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      <nav className="cx-bottomnav" aria-label="Main">
        <NavLinks active={active} dealsCount={dealsCount} />
      </nav>
    </>
  );
}
