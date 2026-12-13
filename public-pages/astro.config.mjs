import { defineConfig, envField } from "astro/config";
import react from "@astrojs/react";
import cloudflare from "@astrojs/cloudflare";
import { fileURLToPath } from "node:url";

// Server-rendered (not prerendered): pages read live catalog/sold-comp data
// per request. Hosted on Cloudflare Workers since 2026-12-13 (moved from
// Vercel; Workers Builds deploys on push to main — see docs/DEPLOYMENT.md and
// wrangler.jsonc). Worker responses bypass Cloudflare's CDN cache, so
// src/middleware.ts caches each route's s-maxage response via the Cache API.
// @astrojs/cloudflare is pinned to ^12, the Astro 5 line; bump it together
// with astro itself.
export default defineConfig({
  output: "server",
  adapter: cloudflare(),
  integrations: [react()],
  // Read through astro:env (src/lib/supabaseServer.ts), not process.env —
  // Workers has no process.env. Values come from the Worker's variables and
  // secrets at runtime, or .env / the shell locally.
  env: {
    schema: {
      SUPABASE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_SERVICE_ROLE_KEY: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),
      PUBLIC_SITE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      PUBLIC_APP_URL: envField.string({ context: "server", access: "secret", optional: true }),
    },
  },
  vite: {
    resolve: {
      alias: {
        // Reuse listing-admin's presentational pricing panel + pure helpers.
        // Only import auth-free, Supabase-free modules through this alias
        // (CardPricingPanel and its imports are kept pure for exactly this).
        "@listing-admin": fileURLToPath(new URL("../listing-admin/src", import.meta.url)),
      },
    },
    server: {
      fs: { allow: [".."] },
    },
  },
});
