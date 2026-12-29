import type { ReactNode } from "react";
import { Link, type To } from "react-router-dom";
import { cx } from "./cx";

/**
 * Full-bleed page. Pass the colour block as `hero`; `children` sit below it in a
 * centred column (max 1120px, 20px phone gutters) that clears the bottom nav.
 * Bare h1/h2/h3/section/label inside a Page get the new look on their own.
 */
export function Page({
  hero,
  narrow = false,
  className,
  children,
}: {
  hero?: ReactNode;
  /** 640px column, for forms and settings. */
  narrow?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <main className={cx("cx-page", className)}>
      {hero}
      <div className={cx("cx-body", narrow && "cx-body--narrow")}>{children}</div>
    </main>
  );
}

/**
 * The colour block at the top of a page. It continues straight on from the
 * header and ends in 28px bottom corners. Everything inside reads block colours
 * (`.cx-on-block`), so kit pieces, links and buttons need no extra props.
 *
 * `brand`: shows the Card Garage wordmark and clears the iPhone status bar. Only
 * for pages with no site header (/auth, /reset-password).
 */
export function Hero({
  trail,
  title,
  sub,
  center = false,
  brand = false,
  narrow = false,
  className,
  children,
}: {
  /** A <BackTrail>, above the title. */
  trail?: ReactNode;
  /** The page's h1. */
  title?: ReactNode;
  /** One muted line under the title. */
  sub?: ReactNode;
  center?: boolean;
  brand?: boolean;
  narrow?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx(
        "cx-hero cx-on-block",
        center && "cx-hero--center",
        brand && "cx-hero--brand",
        className,
      )}
    >
      <div className={cx("cx-hero-in", narrow && "cx-body--narrow")}>
        {brand && (
          <Link to="/" className="cx-wordmark">
            Card Garage
          </Link>
        )}
        {trail}
        {title != null && <h1 className="cx-h1">{title}</h1>}
        {sub != null && <p className="cx-hero-sub">{sub}</p>}
        {children}
      </div>
    </div>
  );
}

/** Section heading with an optional link on the right and a muted line under it. */
export function SectionHead({
  title,
  sub,
  link,
  right,
  id,
  as: Tag = "h2",
}: {
  title: ReactNode;
  sub?: ReactNode;
  /** "See all" style link. `srLabel` replaces the text for screen readers. */
  link?: { to: To; label: string; srLabel?: string };
  /** Anything else for the right side (a total, a button). Ignored when `link` is set. */
  right?: ReactNode;
  /** Put the same id in a section's aria-labelledby. */
  id?: string;
  as?: "h2" | "h3";
}) {
  return (
    <div className="cx-head">
      <div className="cx-head-row">
        <Tag id={id} className="cx-h2">
          {title}
        </Tag>
        {link ? (
          <Link to={link.to} className="cx-link cx-head-link" aria-label={link.srLabel}>
            {link.label}
          </Link>
        ) : (
          right != null && <span className="cx-head-right">{right}</span>
        )}
      </div>
      {sub != null && <p className="cx-sub">{sub}</p>}
    </div>
  );
}
