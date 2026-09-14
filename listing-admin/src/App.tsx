import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Routes,
  Route,
  Navigate,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { applyThemeToDocument, type Theme } from "./theme";
import { sanitizeNextPath, signInPath } from "./authRedirect";
import { fetchListingCatalogStatus, LISTING_CATALOG_STATUS_QUERY_KEY } from "./listingCatalogStatus";
import { queryClient } from "./queryClient";
import { supabase } from "./supabaseClient";
import { useIsOperator } from "./useIsOperator";
import PokemonDashboard from "./PokemonDashboard";
import AuthPage from "./AuthPage";
import ThemeToggle from "./ThemeToggle";
import SiteHeader from "./SiteHeader";
import FeedbackButton from "./FeedbackButton";

/**
 * Dev-only palette + theme compare control (UI_OVERHAUL_PLAN.md §1e). The lazy
 * import is gated on `import.meta.env.DEV`, which Vite statically replaces with
 * `false` in a production build — so the dynamic import is unreachable and the
 * whole `dev/DesignControls` chunk is dropped from the prod bundle. Never ships.
 */
const DesignControls = import.meta.env.DEV
  ? lazy(() => import("./dev/DesignControls"))
  : null;

/**
 * The global site header (SiteHeader) is chrome above every route EXCEPT the
 * auth surfaces, which carry their own minimal theme toolbar and must not show
 * app nav to a logged-out visitor mid-auth.
 */
function HeaderGate({
  session,
  theme,
  setTheme,
  onSignOut,
}: {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void | Promise<void>;
}) {
  const location = useLocation();
  if (location.pathname === "/auth" || location.pathname === "/reset-password") {
    return null;
  }
  return (
    <SiteHeader session={session} theme={theme} setTheme={setTheme} onSignOut={onSignOut} />
  );
}

/**
 * The feedback FAB is chrome above every route, same rule as HeaderGate: hide
 * it on the auth surfaces, which shouldn't carry app chrome mid-auth.
 */
function FeedbackGate({ session }: { session: Session | null }) {
  const location = useLocation();
  if (location.pathname === "/auth" || location.pathname === "/reset-password") {
    return null;
  }
  return <FeedbackButton session={session} />;
}

const HomePage = lazy(() => import("./HomePage"));
const CardDetailPage = lazy(() => import("./CardDetailPage"));
const AdminPage = lazy(() => import("./AdminPage"));
const AlertsPage = lazy(() => import("./AlertsPage"));
const CollectionPage = lazy(() => import("./CollectionPage"));
const SetCompletionPage = lazy(() => import("./SetCompletionPage"));
const DealsPage = lazy(() => import("./DealsPage"));
const SearchPage = lazy(() => import("./SearchPage"));
const ResetPasswordPage = lazy(() => import("./ResetPasswordPage"));
const SettingsPage = lazy(() => import("./SettingsPage"));
const AcceptInvitePage = lazy(() => import("./AcceptInvitePage"));
const PublicBinderPage = lazy(() => import("./PublicBinderPage"));

const url = import.meta.env.VITE_SUPABASE_URL ?? "";
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

/** Redirects logged-out visitors to /auth, preserving the target as ?next=. */
function RequireSession({
  session,
  children,
}: {
  session: Session | null;
  children: ReactNode;
}) {
  const location = useLocation();
  if (!session) {
    return (
      <Navigate
        to={signInPath(location.pathname + location.search)}
        replace
      />
    );
  }
  return <>{children}</>;
}

/**
 * /auth route element: shows AuthPage while logged out; the moment a session
 * lands (password sign-in via onAuthStateChange, or a magic-link /
 * confirmation email via detectSessionInUrl) it Navigates back to ?next=.
 */
function AuthRoute({
  session,
  theme,
  setTheme,
}: {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
}) {
  const [searchParams] = useSearchParams();
  if (session) {
    return <Navigate to={sanitizeNextPath(searchParams.get("next"))} replace />;
  }
  return <AuthPage theme={theme} setTheme={setTheme} />;
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const d = document.documentElement.dataset.theme;
    return d === "dark" ? "dark" : "light";
  });
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data: { session: s } }) => setSession(s))
      .finally(() => setAuthReady(true));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    // listing_catalog_status() is anon-readable (explicit grant in
    // 20260507234500 + anon catalog-meta RLS since 20260810000000), so the
    // prefetch runs for logged-out visitors too.
    void queryClient.prefetchQuery({
      queryKey: LISTING_CATALOG_STATUS_QUERY_KEY,
      queryFn: fetchListingCatalogStatus,
    });
  }, []);

  // Server-side enforcement lives in migration 20260702120000 (operator
  // policies + view predicates); this only decides what the UI renders.
  const { isOperator, isOperatorReady } = useIsOperator(session?.user?.id);

  async function signOut() {
    await supabase.auth.signOut();
  }

  if (!url || !anon) {
    return (
      <p className="error">
        Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for this app.
      </p>
    );
  }

  if (!authReady) {
    return (
      <div className="app-loading-shell" aria-busy="true" aria-live="polite">
        <div className="auth-toolbar app-loading-toolbar">
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </div>
        <div className="app-loading-inner">
          <div className="app-loading-spinner" aria-hidden />
          <p className="app-loading-title">Card Garage</p>
          <p className="app-loading-sub">Loading…</p>
        </div>
      </div>
    );
  }

  // Public routing shell (2026-07-16): no whole-app login gate. Browse routes
  // render for everyone; /collection /alerts /settings require a session via
  // RequireSession; /auth hosts AuthPage and returns to ?next= on sign-in.
  return (
    <>
      <HeaderGate
        session={session}
        theme={theme}
        setTheme={setTheme}
        onSignOut={signOut}
      />
      <FeedbackGate session={session} />
      {DesignControls && (
        <Suspense fallback={null}>
          <DesignControls theme={theme} setTheme={setTheme} />
        </Suspense>
      )}
      <Suspense fallback={<p className="text-muted text-sm">Loading page…</p>}>
        <Routes>
        {/* Home dashboard (Phase 3). The browsable grid relocated to /sets;
            this is the domain-aware landing page. Public, like the catalog. */}
        <Route path="/" element={<HomePage session={session} />} />
        <Route
          path="/auth"
          element={
            <AuthRoute session={session} theme={theme} setTheme={setTheme} />
          }
        />
        <Route
          path="/card/:cardId"
          element={
            <CardDetailPage
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        <Route
          path="/admin"
          element={
            !session ? (
              <Navigate to={signInPath("/admin")} replace />
            ) : !isOperatorReady ? null : isOperator ? (
              <AdminPage
                session={session}
                theme={theme}
                setTheme={setTheme}
                onSignOut={signOut}
              />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        {/* /billing was removed 2026-08-08 — Plan & billing now lives in the
            /settings page (#set-sec-plan). Any legacy /billing link redirects. */}
        <Route path="/billing" element={<Navigate to="/settings#set-sec-plan" replace />} />
        <Route
          path="/alerts"
          element={
            <RequireSession session={session}>
              <AlertsPage
                session={session!}
                theme={theme}
                setTheme={setTheme}
                onSignOut={signOut}
              />
            </RequireSession>
          }
        />
        <Route
          path="/collection"
          element={
            <RequireSession session={session}>
              <CollectionPage
                session={session!}
                theme={theme}
                setTheme={setTheme}
                onSignOut={signOut}
              />
            </RequireSession>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireSession session={session}>
              <SettingsPage
                session={session!}
                theme={theme}
                setTheme={setTheme}
                onSignOut={signOut}
              />
            </RequireSession>
          }
        />
        <Route
          path="/set"
          element={
            <SetCompletionPage
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        {/* Public like the BIN data it reads (20260811000000) — the eBay
            links on this page are the affiliate surface. */}
        <Route
          path="/deals"
          element={
            <DealsPage
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        {/* Public results page for the global header search — decoupled from
            the dashboard's own browse omnibox. */}
        <Route
          path="/search"
          element={
            <SearchPage
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        {/* Public by necessity: an invitee usually arrives logged out, often on
            a device that has never seen this app. The page renders its own
            signed-out state and links to /auth?next= with the token intact, so
            RequireSession would only lose the token. */}
        <Route
          path="/accept-invite"
          element={<AcceptInvitePage session={session} />}
        />
        {/* Public binder view: /b/:token — visible to anyone (anon or signed-in)
            for public binders; private binders return not-found. */}
        <Route
          path="/b/:token"
          element={<PublicBinderPage session={session} />}
        />
        {/* Public: the recovery-link redirect establishes a session via
            detectSessionInUrl — never wrap this in RequireSession. */}
        <Route
          path="/reset-password"
          element={<ResetPasswordPage theme={theme} setTheme={setTheme} />}
        />
        {/* TODO(Phase 4): replace with the real SetsDirectoryPage. For now the
            /sets route renders PokemonDashboard so the new header nav link
            resolves to a working page. Public, like the catalog. */}
        <Route
          path="/sets"
          element={
            <PokemonDashboard
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        <Route
          path="*"
          element={
            <PokemonDashboard
              session={session}
              theme={theme}
              setTheme={setTheme}
              onSignOut={signOut}
            />
          }
        />
        </Routes>
      </Suspense>
    </>
  );
}
