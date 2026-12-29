import type { ReactNode } from "react";
import { BoxArt, CardArt, IconCheck } from "../ui";
import { avatarInitials } from "../settings/settingsModel";
import type { BinderCover } from "./useBinderSummaries";

/** The binder's best card, or its first letter while there is none. */
export function CoverThumb({ name, cover }: { name: string; cover?: BinderCover }) {
  if (!cover) {
    return (
      <span className="bn-cover bn-cover--letter" aria-hidden="true">
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  const Art = cover.isBox ? BoxArt : CardArt;
  return (
    <span className="bn-cover" aria-hidden="true">
      <Art name={cover.name} imageUrl={cover.imageUrl} loading="eager" />
    </span>
  );
}

/** One person (or email address) with their buttons on the right. */
export function PersonRow({
  name,
  email,
  avatarUrl,
  title,
  sub,
  children,
}: {
  /** Used for the initials. */
  name: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  title: ReactNode;
  sub: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="cx-row">
      {avatarUrl ? (
        <img className="bn-avatar" src={avatarUrl} alt="" width={44} height={44} />
      ) : (
        <span className="bn-avatar" aria-hidden="true">
          {avatarInitials(name, email ?? null)}
        </span>
      )}
      <span className="cx-row-main">
        <span className="cx-row-title">{title}</span>
        <span className="cx-row-sub">{sub}</span>
      </span>
      {children != null && <span className="bn-actions">{children}</span>}
    </div>
  );
}

/** A text button with a 44px target. `label` names who it is about. */
export function TextAction({
  children,
  label,
  plain = false,
  disabled,
  onClick,
}: {
  children: ReactNode;
  label?: string;
  /** Text colour instead of the link colour, for the second choice. */
  plain?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={plain ? "cx-link bn-act bn-act--plain" : "cx-link bn-act"}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** One choice out of several, inside a <fieldset>. */
export function RadioRow({
  group,
  checked,
  title,
  sub,
  media,
  onChange,
}: {
  group: string;
  checked: boolean;
  title: ReactNode;
  sub?: ReactNode;
  media?: ReactNode;
  onChange: () => void;
}) {
  return (
    <label className="cx-check bn-radio">
      <input type="radio" className="cx-check-input" name={group} checked={checked} onChange={onChange} />
      <span className="cx-check-box" aria-hidden="true">
        <IconCheck size={16} strokeWidth={3.4} />
      </span>
      {media}
      <span className="cx-row-main">
        <span className="cx-row-title">{title}</span>
        {sub != null && <span className="cx-row-sub">{sub}</span>}
      </span>
    </label>
  );
}

/** "5 of 5 used", level with the title of the sheet it is in. */
export function SheetCount({ children }: { children: ReactNode }) {
  return <span className="bn-used">{children}</span>;
}
