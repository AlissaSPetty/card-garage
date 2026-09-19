import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * Helpers for the /auth sign-in redirect flow (public logged-out browsing,
 * 2026-07-16): personalized actions send logged-out visitors to
 * /auth?next=<path>, and App.tsx's /auth route Navigates back to `next` the
 * moment a session lands.
 */

/**
 * Only ever return an in-app absolute path. Anything else ("//evil.com",
 * "https://evil.com", empty, null) falls back to "/" so a crafted ?next=
 * can never redirect off-origin after sign-in.
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export function signInPath(next: string): string {
  const safe = sanitizeNextPath(next);
  return safe === "/" ? "/auth" : `/auth?next=${encodeURIComponent(safe)}`;
}

/**
 * Navigate to /auth, preserving the current location as the return path.
 * Carries the hash too (matching RequireSession's inline logic in App.tsx) so a
 * fragment target like /settings#set-sec-plan survives the sign-in round-trip.
 */
export function useSignInRedirect(): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    navigate(signInPath(location.pathname + location.search + location.hash));
  }, [navigate, location.pathname, location.search, location.hash]);
}
