import type { ReactNode } from "react";
import { type Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import HeroFan from "./HeroFan";
import { Hero, Page } from "./ui";
import "./account.css";

/**
 * Sign-in and password pages: a branded block (they have no header) over the
 * form, side by side on wide screens.
 */
export default function AuthShell({
  theme,
  setTheme,
  title,
  sub,
  fan,
  children,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  title: string;
  sub?: ReactNode;
  /** Card art above or below the title. */
  fan?: "above" | "below";
  children: ReactNode;
}) {
  return (
    <Page
      narrow
      className="ac-auth"
      hero={
        <Hero brand narrow>
          <ThemeToggle theme={theme} setTheme={setTheme} />
          {fan === "above" && <HeroFan />}
          <h1 className="cx-h1">{title}</h1>
          {sub != null && <p className="cx-hero-sub">{sub}</p>}
          {fan === "below" && <HeroFan />}
        </Hero>
      }
    >
      {children}
    </Page>
  );
}
