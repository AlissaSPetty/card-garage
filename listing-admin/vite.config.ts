import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// App version — single source of truth is package.json, surfaced to the client
// as __APP_VERSION__ (rendered on the Home page).
const appVersion = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
).version as string;

// Best-effort build-time commit sha, surfaced to the client as __APP_COMMIT__
// (see FeedbackButton.tsx's diagnostics) — purely informational for whoever
// triages a filed issue, so a missing git binary/detached CI checkout must
// never fail the build; it just falls back to "dev".
let appCommit = "dev";
try {
  appCommit = execSync("git rev-parse --short HEAD").toString().trim();
} catch {
  // no git / not a repo checkout (e.g. some CI artifact builds) — keep "dev"
}

export default defineConfig({
  plugins: [react()],
  // host:true binds all interfaces (IPv4 0.0.0.0 + IPv6) rather than the default
  // "localhost", which on recent Node can resolve to ::1 ONLY — leaving
  // 127.0.0.1:5174 refused and the app "not loading" for browsers that reach
  // localhost over IPv4. Config changes need a dev-server restart to apply.
  server: { host: true, port: 5174 },
  define: {
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_VERSION__: JSON.stringify(appVersion),
  },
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
