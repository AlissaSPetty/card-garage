import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor shell for the native iOS app (docs/IOS.md).
 *
 * The app ships the built SPA (`dist/`) inside the bundle and serves it from
 * `capacitor://localhost` — there is deliberately NO `server.url`: pointing the
 * webview at the live site would make the binary a thin browser (App Store
 * Guideline 4.2) and let a web deploy change native behaviour without review.
 *
 * `appId` is the iOS bundle identifier. It is mirrored into the Xcode project
 * (`PRODUCT_BUNDLE_IDENTIFIER` in ios/App/App.xcodeproj/project.pbxproj) when
 * the platform is first added; after that, change it in BOTH places (or in
 * Xcode → Signing & Capabilities, then here). See docs/IOS.md "Bundle id".
 */
const config: CapacitorConfig = {
  appId: "com.pettyfolk.cardgarage",
  appName: "Card Garage",
  webDir: "dist",
  ios: {
    // Content runs edge-to-edge under the status bar / home indicator; the
    // CSS pads with env(safe-area-inset-*) (viewport-fit=cover in index.html).
    contentInset: "never",
    // Shown behind the page before first paint and during any overscroll —
    // the dark-theme page colour (--cx-bg in src/ui/tokens.css).
    backgroundColor: "#101014",
  },
  plugins: {
    SplashScreen: {
      // nativeShell.ts hides it as soon as React paints its first frame; the
      // auto-hide is only the backstop so a failed bundle load can never leave
      // the app stuck on the launch screen.
      launchAutoHide: true,
      launchShowDuration: 3000,
      backgroundColor: "#101014",
      showSpinner: false,
    },
    StatusBar: {
      overlaysWebView: true,
    },
  },
};

export default config;
