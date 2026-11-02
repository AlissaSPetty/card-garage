/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_PUBLIC_SITE_URL?: string;
  /** Production origin of THIS app (e.g. https://app.cardgarage.io) — used by the native iOS build for auth redirects + share links (nativePlatform.ts). */
  readonly VITE_PUBLIC_APP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Build-time commit sha injected via vite.config.ts's `define` — see FeedbackButton.tsx. */
declare const __APP_COMMIT__: string;
declare const __APP_VERSION__: string;
