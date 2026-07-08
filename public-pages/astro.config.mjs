import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import node from "@astrojs/node";
import { fileURLToPath } from "node:url";

// Server-rendered (not prerendered): pages read live catalog/sold-comp data
// per request and rely on CDN caching via the Cache-Control headers each
// route sets. The node standalone adapter keeps hosting options open — the
// frontend has no production deployment target yet.
export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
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
