# AGENTS.md — tcgcard-research-price-app

This repository is a Pokémon TCG catalog + market-pricing research app. It contains:

- `supabase/` — Postgres migrations, Edge Functions (eBay Finding / Browse / OAuth, tcgcsv catalog), local config.
- `listing-admin/` — React (Vite + React Router + TanStack Query) operator UI.
- `listing-pipeline/` — Node `tsx` CLIs that drive the Edge functions for ingest and refresh.
- `__tests__/` — Jest tests for shared pipeline logic.
- `market-research/` — Business plan, competitor analyses, user stories, platform overview.
- `.github/workflows/` — CI/CD only (not scheduling).

**Start here:** [`market-research/PLATFORM_OVERVIEW.md`](market-research/PLATFORM_OVERVIEW.md) — product, market position, built vs roadmap, tech brief, agent checklist.

Detailed, agent-facing subsystem documentation lives under `.cursor/rules/`. Those rules are loaded automatically when their `alwaysApply` is true (or their glob matches); they are the source of truth for non-obvious behavior, env contracts, and invariants.

## Subsystem references

- **Platform onboarding** (read order, invariants, doc index): `.cursor/rules/platform-agent-onboarding.mdc` — always on.
- **Market Research docs** (user stories, competitor doc conventions): `.cursor/rules/market-research-docs.mdc` — when editing `market-research/**`.
- **eBay sold comps** (Finding API → `market_sold_comps`, queue worker, pg_cron, dashboard wiring): `.cursor/rules/ebay-sold-comps.mdc`.

(Add new bullets here as subsystem rules are created.)

## Maintenance policy

When you build a new feature or modify an existing subsystem, add or update a corresponding `.cursor/rules/<subsystem>.mdc` in the same change. Keep entries dense and factual — file paths, function names, env vars, exact behavior. Avoid prose that narrates obvious code.

New agents should read this file (`AGENTS.md`), [`market-research/PLATFORM_OVERVIEW.md`](market-research/PLATFORM_OVERVIEW.md), and any always-on rules at session start before touching the subsystem they describe.

**Do not add `.github/workflows/*.yml` for scheduling.** All scheduled work lives in pg_cron via migrations (`supabase/migrations/*_pg_cron_setup.sql`). Schedules call `private.cron_post(path)` which reads cron secret and edge function base URL from Vault. The `.github/` directory is for non-scheduling CI/CD only.
