import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { openFeedback } from "./feedback";
import { isNativeApp } from "./nativePlatform";
import { PRICE_METHODOLOGY_URL, PRIVACY_URL, TERMS_URL } from "./settings/legal";
import "./footer.css";

const GROUPS: { title: string; links: { to: string; label: string }[] }[] = [
  {
    title: "Explore",
    links: [
      { to: "/sets", label: "Sets" },
      { to: "/sets/boxes", label: "Boxes and packs" },
      { to: "/movers", label: "Biggest card movers" },
      { to: "/deals", label: "Deals on eBay" },
    ],
  },
  {
    title: "Your cards",
    links: [
      { to: "/collection", label: "Collection" },
      { to: "/collection/wishlist", label: "Wishlist" },
      { to: "/alerts", label: "Price alerts" },
    ],
  },
];

const out = (href: string, label: string) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {label}
  </a>
);

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2>{title}</h2>
      <ul>{children}</ul>
    </div>
  );
}

/** Under every page but the sign-in ones. The iOS app has its tab bar for getting around, so it only gets the small print. */
export default function SiteFooter() {
  return (
    <footer className="sf">
      <div className="sf-in">
        {!isNativeApp() && (
          <nav className="sf-groups" aria-label="Footer">
            {GROUPS.map((g) => (
              <Group key={g.title} title={g.title}>
                {g.links.map((l) => (
                  <li key={l.to}>
                    <Link to={l.to}>{l.label}</Link>
                  </li>
                ))}
              </Group>
            ))}
            <Group title="Help">
              <li>{out(PRICE_METHODOLOGY_URL, "How we work out prices")}</li>
              <li>
                {/* The class keeps styles.css's `button:not([class])` hover outline off it. */}
                <button type="button" className="sf-btn" onClick={openFeedback}>
                  Send feedback
                </button>
              </li>
            </Group>
            <Group title="Legal">
              <li>{out(TERMS_URL, "Terms of Service")}</li>
              <li>{out(PRIVACY_URL, "Privacy Policy")}</li>
            </Group>
          </nav>
        )}
        <div className="sf-small">
          {isNativeApp() && <p>{out(PRICE_METHODOLOGY_URL, "How we work out prices")}</p>}
          <p>
            Card Garage isn’t affiliated with or endorsed by The Pokémon Company or TCGplayer. Pokémon names and card
            images belong to their owners.
          </p>
          <p className="sf-copy">
            <span>© {new Date().getFullYear()} Card Garage, Pettyfolk LLC. All rights reserved.</span>
            <span>v{__APP_VERSION__}</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
