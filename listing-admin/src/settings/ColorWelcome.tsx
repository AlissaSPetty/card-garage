import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { getStoredPrimaryColor } from "../primaryColor";
import HeroFan from "../HeroFan";
import { Btn, ColorPicker, useModalLayer } from "../ui";
import "../account.css";

const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;
const offeredKey = (userId: string) => `cg:color-offered:${userId}`;

function shouldOffer(userId: string, createdAt: string | undefined): boolean {
  const age = createdAt ? Date.now() - Date.parse(createdAt) : NaN;
  if (!(age < NEW_ACCOUNT_MS)) return false;
  try {
    return !localStorage.getItem(offeredKey(userId)) && !getStoredPrimaryColor();
  } catch {
    return false;
  }
}

/** "Pick your color", offered once after a new account first signs in. */
export default function ColorWelcome({ session }: { session: Session | null }) {
  const { pathname } = useLocation();
  const user = session?.user;
  const onAuthPage = pathname === "/auth" || pathname === "/reset-password";
  const [openFor, setOpenFor] = useState<string | null>(null);

  useEffect(() => {
    if (!user || onAuthPage || !shouldOffer(user.id, user.created_at)) return;
    setOpenFor(user.id);
    try {
      localStorage.setItem(offeredKey(user.id), "1");
    } catch {
      // Private mode: it may be offered again.
    }
  }, [user, onAuthPage]);

  if (!user || openFor !== user.id) return null;
  return <Welcome onClose={() => setOpenFor(null)} />;
}

function Welcome({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, onClose);
  return (
    <div
      ref={ref}
      className="ac-welcome cx-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ac-welcome-title"
      tabIndex={-1}
    >
      <div className="cx-hero cx-on-block cx-hero--brand">
        <div className="cx-hero-in cx-body--narrow">
          <span className="cx-wordmark">Card Garage</span>
          <h2 id="ac-welcome-title" className="cx-h1">
            Pick your color
          </h2>
          <p className="cx-hero-sub">It’s your collection. Make it look like yours.</p>
          <HeroFan />
        </div>
      </div>
      <div className="cx-body cx-body--narrow">
        <ColorPicker size="lg" />
        <Btn block onClick={onClose}>
          Start collecting
        </Btn>
        <p className="cx-hint ac-center">You can change this in Settings anytime.</p>
      </div>
    </div>
  );
}
