import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/**
 * `/settings` — placeholder. Account-level settings (login email, password,
 * notification email, etc.) don't exist yet as a dedicated panel; this page
 * is the landing spot every "manage your account" link points to so those
 * links don't need to change again once the real panel ships.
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
        <div className="billing-card">
          <p>Account settings — login email, password, notification preferences — are coming soon.</p>
        </div>
      </main>
    </div>
  );
}
