import { Capacitor } from "@capacitor/core";

/**
 * Native-shell detection for the Capacitor iOS build (docs/IOS.md).
 *
 * The same `dist/` bundle runs on the web and inside the iOS app, so anything
 * that must differ between them branches on these helpers at RUNTIME — never
 * on a build flag, which would let a web build and an app build drift apart.
 *
 * On the web `Capacitor.getPlatform()` returns "web" (the core package ships a
 * web stub), so importing this module never breaks the browser build.
 */

export type AppPlatform = "ios" | "android" | "web";

export function appPlatform(): AppPlatform {
  const p = Capacitor.getPlatform();
  return p === "ios" || p === "android" ? p : "web";
}

/** True inside any Capacitor native shell (iOS today). */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** True inside the iOS app (WKWebView served from capacitor://localhost). */
export function isNativeIOS(): boolean {
  return isNativeApp() && appPlatform() === "ios";
}

/**
 * Whether this surface may show ANY purchase / subscription-management UI
 * (Stripe Checkout, the Stripe billing portal, upgrade CTAs, prices).
 *
 * App Store Guideline 3.1.1 forbids unlocking paid features through a payment
 * mechanism other than In-App Purchase, and 3.1.3 forbids steering — buttons,
 * links or copy pointing at purchasing elsewhere. The app has no IAP, so on
 * iOS every such surface is hidden outright and replaced with neutral copy
 * that mentions neither a price nor a place to buy. Tier READS stay intact:
 * someone who subscribed on the web still gets their paid features in-app
 * (permitted under 3.1.3(b) multiplatform services).
 */
export function purchasesAllowed(): boolean {
  return !isNativeIOS();
}

/**
 * Production web origin of this app. Fallback when VITE_PUBLIC_APP_URL is
 * unset at build time — see docs/IOS.md and docs/DEPLOYMENT.md.
 */
export const DEFAULT_PUBLIC_APP_URL = "https://app.cardgarage.io";

/**
 * The origin to put in anything that leaves the device: auth email redirect
 * URLs (magic link, sign-up confirmation, password reset), share links, copied
 * public-binder URLs.
 *
 * On the web that is simply the current origin (so localhost dev and Vercel
 * previews keep working). In the native app `window.location.origin` is
 * `capacitor://localhost`, which must NEVER be sent anywhere: Supabase would
 * reject it as a redirect (or fall back to site_url) and a shared link would
 * open nothing. Native therefore uses the production web app URL, so an
 * emailed link at least completes in a browser. (Universal Links that open
 * the app instead are a documented follow-up.)
 */
export function publicAppOrigin(): string {
  if (!isNativeApp()) return window.location.origin;
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\//.test(configured) ? configured : DEFAULT_PUBLIC_APP_URL;
}
