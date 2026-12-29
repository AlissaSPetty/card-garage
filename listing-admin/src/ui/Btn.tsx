import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link, type To } from "react-router-dom";
import { cx } from "./cx";

export type BtnVariant = "hero" | "primary" | "outline" | "quiet" | "danger-quiet";

type Common = {
  /**
   * - `primary`: the main action. The user's colour on the page, the light or
   *   dark hero button inside a Hero.
   * - `hero`: always the hero button colours.
   * - `outline`: second action. `quiet`: a text button in the link colour.
   * - `danger-quiet`: muted text for "Delete account". Never red.
   */
  variant?: BtnVariant;
  /** `md` is 50px tall and full width on phones. `sm` is 44px and hugs its text. */
  size?: "md" | "sm";
  /** Full width at every screen size. */
  block?: boolean;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
};

type AsButton = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof Common> & {
    to?: undefined;
    href?: undefined;
    /** Disables the button and marks it busy. Change the label too ("Saving…"). */
    busy?: boolean;
  };
type AsLink = Common & {
  to: To;
  href?: undefined;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  "aria-label"?: string;
};
type AsAnchor = Common &
  Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, keyof Common | "href"> & {
    href: string;
    to?: undefined;
  };

export type BtnProps = AsButton | AsLink | AsAnchor;

/** The redesign's button. Renders a <button>, a router <Link> (`to`) or an <a> (`href`). */
export function Btn(props: BtnProps) {
  const { variant = "primary", size = "md", block = false, icon, className, children, ...rest } = props;
  const cls = cx(
    "cx-btn",
    `cx-btn--${variant}`,
    size === "sm" && "cx-btn--sm",
    block && "cx-btn--block",
    className,
  );
  const inner = (
    <>
      {icon}
      {children}
    </>
  );
  if ("to" in rest && rest.to != null) {
    return (
      <Link {...(rest as AsLink)} className={cls}>
        {inner}
      </Link>
    );
  }
  if ("href" in rest && rest.href != null) {
    return (
      <a {...(rest as AsAnchor)} className={cls}>
        {inner}
      </a>
    );
  }
  const { busy, disabled, type, ...btn } = rest as AsButton;
  return (
    <button
      {...btn}
      type={type ?? "button"}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cls}
    >
      {inner}
    </button>
  );
}
