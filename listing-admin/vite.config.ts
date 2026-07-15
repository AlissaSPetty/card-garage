import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: { port: 5174 },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // supabaseClient.ts calls createClient(import.meta.env.VITE_SUPABASE_URL)
    // at module load, which throws when the var is absent — tests only passed
    // on machines with a populated .env and failed on CI runners (found via
    // the first real deploy-functions run, 2026-07-15). Tests mock the client;
    // these dummies exist purely to satisfy createClient's URL validation and
    // deliberately take precedence over any real .env so tests can never
    // touch a live project.
    env: {
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_ANON_KEY: "test-anon-key",
    },
  },
});
