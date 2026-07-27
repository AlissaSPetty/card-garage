import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import AccountPasswordSection from "./AccountPasswordSection";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/**
 * `/settings` — the landing spot every "manage your account" link points to.
 * Carries the password section (2026-07-27); login email and notification
 * preferences are still to come.
 */
export default function SettingsPage({ session, theme, setTheme, onSignOut }: Props) {
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Pokemon Cards
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link">
            Collection
          </Link>
          <Link to="/alerts" className="header-nav-link">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link">
            Billing
          </Link>
          <button className="sign-out-button" onClick={onSignOut}>
            Sign out
          </button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        <h1 className="billing-page-title">Settings</h1>
        <p className="text-muted">{session.user.email}</p>
        <AccountPasswordSection />

        <div className="billing-card">
          <p className="text-muted">
            More account settings — login email, notification preferences — are coming
            soon.
          </p>
        </div>
      </main>
    </div>
  );
}
