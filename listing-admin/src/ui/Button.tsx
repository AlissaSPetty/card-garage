import { forwardRef, type ReactNode } from "react";
import { Link, type LinkProps } from "react-router-dom";

/**
 * The app's shared button/CTA element.
 *
 * The stylesheet grew two parallel brand button families — `cg-cd-btn--*`
 * (the Ledger surfaces) and `cg-set-btn--*` (Settings) — plus a scatter of
 * light-legacy one-offs (`.secondary`, `.link-button`). This component owns the
 * two brand families behind one `(family, variant)` API so a caller never
 * re-types the class strings, the element defaults to `type="button"` (the bug
 * every hand-rolled `<button>` in a form eventually hits), and a CTA that needs
 * to navigate renders a real `<Link>`/`<a>` instead of a button with an onClick
 * router push.
 *
 * Visuals are unchanged: each variant maps to the class the surface already
 * shipped. Migrating the legacy light-only buttons is deliberately out of scope
 * until the brand-unification pass — see docs/BRAND_GUIDE.md.
 */

export type ButtonFamily = "cd" | "set";
export type ButtonVariant = "primary" | "ghost" | "quiet" | "danger";

const CLASS: Record<ButtonFamily, { base: string; variant: Record<ButtonVariant, string> }> = {
  cd: {
    base: "cg-cd-btn",
    variant: {
      primary: "cg-cd-btn--primary",
      ghost: "cg-cd-btn--ghost",
      quiet: "cg-cd-btn--ghost", // no distinct quiet in the cd family
      danger: "cg-cd-btn--danger",
    },
  },
  set: {
    base: "cg-set-btn",
    variant: {
      primary: "cg-set-btn--accent",
      ghost: "cg-set-btn--ghost",
      quiet: "cg-set-btn--quiet",
      danger: "cg-set-btn--danger",
    },
  },
};

function classesFor(family: ButtonFamily, variant: ButtonVariant, className?: string): string {
  const map = CLASS[family];
  return `${map.base} ${map.variant[variant]}${className ? ` ${className}` : ""}`;
}

type CommonProps = {
  family?: ButtonFamily;
  variant?: ButtonVariant;
  className?: string;
  children: ReactNode;
};

type NativeButtonProps = CommonProps &
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & {
    to?: undefined;
    href?: undefined;
  };

type RouterLinkProps = CommonProps &
  Omit<LinkProps, "className" | "children"> & { to: LinkProps["to"] };

type AnchorProps = CommonProps &
  Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> & {
    href: string;
  };

export type ButtonProps = NativeButtonProps | RouterLinkProps | AnchorProps;

/**
 * Renders a `<button>`, a react-router `<Link>` (when `to` is set), or an
 * `<a>` (when `href` is set), sharing one visual API.
 */
export const Button = forwardRef<HTMLElement, ButtonProps>(function Button(
  { family = "cd", variant = "primary", className, children, ...rest },
  ref,
) {
  const cls = classesFor(family, variant, className);

  if ("to" in rest && rest.to != null) {
    const { to, ...linkRest } = rest as RouterLinkProps;
    return (
      <Link
        ref={ref as React.Ref<HTMLAnchorElement>}
        to={to}
        className={cls}
        {...linkRest}
      >
        {children}
      </Link>
    );
  }

  if ("href" in rest && rest.href != null) {
    const anchorRest = rest as AnchorProps;
    return (
      <a ref={ref as React.Ref<HTMLAnchorElement>} className={cls} {...anchorRest}>
        {children}
      </a>
    );
  }

  const { type, ...buttonRest } = rest as NativeButtonProps;
  return (
    <button
      ref={ref as React.Ref<HTMLButtonElement>}
      type={type ?? "button"}
      className={cls}
      {...buttonRest}
    >
      {children}
    </button>
  );
});
