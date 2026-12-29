import { Fragment } from "react";
import { Link, useNavigate } from "react-router-dom";
import { hasAppHistory } from "../navBack";
import { IconChevronLeft } from "./icons";

export type Crumb = { label: string; to: string };

/**
 * "‹ Back  Sets / Legendary Collection", the first thing in an inner page's Hero.
 * Back returns to the page the user came from; opened from outside the app it
 * goes to `fallback` (default: the last crumb). `crumbs` are the parents only,
 * never the page itself.
 */
export function BackTrail({ crumbs, fallback }: { crumbs: Crumb[]; fallback?: string }) {
  const navigate = useNavigate();
  const target = fallback ?? crumbs[crumbs.length - 1]?.to ?? "/";
  return (
    <div className="cx-trail">
      <button
        type="button"
        className="cx-back"
        onClick={() => (hasAppHistory() ? navigate(-1) : navigate(target))}
      >
        <IconChevronLeft size={20} strokeWidth={2} />
        Back
      </button>
      {crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="cx-crumbs">
          {crumbs.map((c, i) => (
            <Fragment key={c.to + c.label}>
              {i > 0 && (
                <span aria-hidden="true" className="cx-crumb-sep">
                  /
                </span>
              )}
              <Link to={c.to} className="cx-crumb">
                {c.label}
              </Link>
            </Fragment>
          ))}
        </nav>
      )}
    </div>
  );
}
