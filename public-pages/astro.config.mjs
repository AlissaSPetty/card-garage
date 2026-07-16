import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import vercel from "@astrojs/vercel";
import { fileURLToPath } from "node:url";

// Server-rendered (not prerendered): pages read live catalog/sold-comp data
// per request and rely on CDN caching via the Cache-Control headers each
// route sets. Hosting decided 2026-07-15: Vercel (git-integration deploys on
// push to main — see docs/DEPLOYMENT.md). @astrojs/vercel is pinned to ^8,
// the Astro 5 line; bump it together with astro itself.
export default defineConfig({
  output: "server",
  adapter: vercel(),
  integrations: [react()],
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
