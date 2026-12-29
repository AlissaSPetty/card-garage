import type { ReactNode } from "react";
import { purchasesAllowed } from "../nativePlatform";
import { Btn } from "./Btn";
import { IconLock } from "./icons";

const BARS = [38, 52, 46, 66, 60, 78, 72, 90];

/**
 * A paid feature shown locked: blurred bars, a lock, and the free trial.
 *
 * In the iPhone app (App Store 3.1.1) there is no price, trial, link or lock
 * art: only "This is part of a paid plan." Do not add upgrade copy around it.
 */
export function Unlock({
  title = "Unlock to see more",
  children,
  trialAvailable = true,
  to = "/settings#set-sec-plan",
}: {
  title?: string;
  /** What they would see: "See your collection over 30, 60, 90 days or a year." */
  children?: ReactNode;
  /** False for someone who already used the trial. */
  trialAvailable?: boolean;
  to?: string;
}) {
  if (!purchasesAllowed()) {
    return (
      <div className="cx-note">
        <p className="cx-note-body">This is part of a paid plan.</p>
      </div>
    );
  }
  return (
    <div className="cx-unlock cx-on-block">
      <div className="cx-unlock-art" aria-hidden="true">
        <div className="cx-unlock-bars">
          {BARS.map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
        <span className="cx-unlock-lock">
          <IconLock size={26} />
        </span>
      </div>
      <h3 className="cx-unlock-title">{title}</h3>
      {children != null && <p className="cx-sub">{children}</p>}
      {trialAvailable ? (
        <>
          <Btn variant="hero" block to={to}>
            Try it free for 14 days
          </Btn>
          <p className="cx-unlock-fine">Then $12 a month.</p>
        </>
      ) : (
        <Btn variant="hero" block to={to}>
          Unlock for $12 a month
        </Btn>
      )}
    </div>
  );
}
