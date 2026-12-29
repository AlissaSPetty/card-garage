import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { appPlatform, isNativeApp, publicAppOrigin } from "./nativePlatform";
import { primaryHasLightInk } from "./primaryColor";

/**
 * Native-shell wiring for the Capacitor iOS app (docs/IOS.md). A no-op on the
 * web — every branch below sits behind isNativeApp(), and main.tsx calls
 * initNativeShell() unconditionally.
 *
 * What it does inside the app:
 *  - tags <html> with `cg-native` (+ `cg-native-ios`) so styles.css can scope
 *    safe-area / overscroll rules to the app without touching the web layout;
 *  - switches the viewport to `viewport-fit=cover` (edge-to-edge under the
 *    notch) and pins the scale so focusing a <16px input doesn't zoom the page;
 *  - keeps the status-bar text colour in step with the user's colour block,
 *    which is what sits behind the status bar in both light and dark;
 *  - opens every external link (eBay listings, legal pages, methodology) in
 *    the in-app browser (SFSafariViewController), so the webview itself can
 *    never be navigated off the bundled app and stranded with no back button;
 *  - routes an incoming https link for this app's web origin into the SPA
 *    router (inert until Universal Links are configured — docs/IOS.md).
 */
export function initNativeShell(): void {
  if (!isNativeApp()) return;

  const root = document.documentElement;
  root.classList.add("cg-native", `cg-native-${appPlatform()}`);

  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  viewport?.setAttribute(
    "content",
    "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover",
  );

  syncStatusBar();
  new MutationObserver(syncStatusBar).observe(root, {
    attributes: true,
    attributeFilter: ["data-primary"],
  });

  document.addEventListener("click", interceptExternalLinkClick, true);
  const nativeOpen = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const external = url != null ? externalUrlFor(String(url), true) : null;
    if (external) {
      void Browser.open({ url: external });
      return null;
    }
    return nativeOpen(url, target, features);
  };

  void CapApp.addListener("appUrlOpen", ({ url }) => {
    const appOrigin = publicAppOrigin();
    if (!url.startsWith(`${appOrigin}/`)) return;
    const path = url.slice(appOrigin.length) || "/";
    // BrowserRouter listens for popstate; pushState alone would not re-render.
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

/** Hide the launch screen once React has painted its first frame. */
export function hideNativeSplashAfterFirstPaint(): void {
  if (!isNativeApp()) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => void SplashScreen.hide({ fadeOutDuration: 200 })),
  );
}

function syncStatusBar(): void {
  // Style.Dark = light text, for a dark background (Capacitor's naming).
  void StatusBar.setStyle({ style: primaryHasLightInk() ? Style.Dark : Style.Light }).catch(
    () => {},
  );
}

/**
 * The URL to hand to the in-app browser for a link, or null when the link
 * should navigate inside the app as normal.
 *
 * - http(s) on another origin → that URL.
 * - same-origin but opened in a new window (`target="_blank"`, e.g. the
 *   /legal/*.md dev fallback) → the same path on the public web app, since a
 *   capacitor://localhost URL means nothing outside this webview.
 * - everything else (in-app routes, mailto:, tel:) → null.
 */
export function externalUrlFor(href: string, newWindow: boolean): string | null {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return null;
  }
  if (url.origin === window.location.origin) {
    return newWindow ? `${publicAppOrigin()}${url.pathname}${url.search}${url.hash}` : null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

function interceptExternalLinkClick(ev: MouseEvent): void {
  if (ev.defaultPrevented || ev.button !== 0) return;
  const anchor = (ev.target as Element | null)?.closest?.("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const href = anchor.getAttribute("href");
  if (!href) return;
  const external = externalUrlFor(href, anchor.target === "_blank");
  if (!external) return;
  ev.preventDefault();
  void Browser.open({ url: external });
}
