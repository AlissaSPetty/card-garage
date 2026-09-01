# Agent Issue Resolver

Hands-off pipeline: a labeled GitHub issue is auto-resolved by a headless Claude Code **lead** that
fans work out to IC subagents, producing **one PR per issue** on its own branch, then relabels the
issue `needs-review` for you. Complements the existing **Agent-Teams Watchdog** (which *opens*
`[agent-watchdog]` stall issues) — this pipeline *consumes* issues.

## The loop

```
you / an agent:  gh issue create ...  →  add label `agent-ready`
        │
        ▼  (GitHub Actions: issues → labeled)
   .github/workflows/agent-issue-resolver.yml
     branch agent/issue-<N>-<slug>  →  headless `claude -p` as LEAD
        → delegates to ci-generalist / ci-specialist SUBAGENTS  (the "team")
        → tsc + jest + vitest  →  commit  →  push  →  open PR (Closes #N)
        → relabel issue: needs-review
        ▼
   you review / merge the PR   (apply any migration yourself: supabase db push)
```

## One-time setup

1. **Add a Claude credential** as a repo secret (Settings → Secrets and variables → Actions).
   Pick ONE — the workflow uses whichever is present:
   - `CLAUDE_CODE_OAUTH_TOKEN` — runs against your Claude subscription. Generate locally with
     `claude setup-token`, paste the value.
   - `ANTHROPIC_API_KEY` — pay-per-token API billing.
   Until one exists, a labeled issue gets a comment telling you to add it (no run happens).
2. **Labels** (`agent-ready`, `agent-working`, `needs-review`, `agent-failed`) are created by the
   setup; if missing, run the `gh label create` block at the bottom.
3. **Enable PR creation by Actions:** Settings → Actions → General → *Workflow permissions* → check
   **"Allow GitHub Actions to create and approve pull requests"**. Without it, `gh pr create` 403s.
4. **The workflow must live on the default branch (`main`) to fire.** GitHub only triggers `issues`
   events from the workflow file on `main` — labeling `agent-ready` does nothing until this is merged.
5. *(Optional)* Set repo **variable** `CLAUDE_MODEL` (Settings → Variables) to override the default
   `opus`, e.g. `sonnet` to cut cost.

## Using it

- **Queue an issue:** open an issue, then add the `agent-ready` label. Agents queue work with
  `gh issue create --title "…" --body "…" --label agent-ready`.
- **Watch it:** the Actions run + the issue's label transitions
  (`agent-ready → agent-working → needs-review` / `agent-failed`).
- **Result:** a PR titled `[agent] <title> (#N)` on branch `agent/issue-<N>-<slug>`. Review it like
  any PR. **Migrations are written but never applied** — run `supabase db push` yourself after merge
  (the PR body flags this).
- **Retry:** re-add `agent-ready` to a `agent-failed` issue.
- **In-app user feedback is a separate, un-queued stream:** the "Send feedback" button
  (`listing-admin/src/FeedbackButton.tsx` → `report-issue` Edge Function) files issues labeled with
  a type (`bug`/`feature`/`enhancement`/`question`) plus `user-feedback`. It **never** applies
  `agent-ready` — that's enforced server-side by a frozen label allowlist the client can't touch, so
  these issues sit outside this pipeline until an operator reads one and manually decides whether to
  queue it (`gh label create` step already covers `user-feedback`; see CLAUDE.md's feedback-button row).

## What it will NOT do (by design)

- Never pushes to `main`; never force-pushes. Branch + PR only.
- Never runs `supabase db push` or touches prod — the runner has **no** Supabase/prod secrets.
- Never crosses a `CLAUDE.md` invariant; if resolving an issue would require it, the run stops and
  labels the issue `agent-failed` with the reason instead of shipping a wrong fix.
- Never edits `AGENT_STATUS.md` (that's for interactive leads).

## Tuning

| Want to… | Do this |
|---|---|
| Change the model | Set repo variable `CLAUDE_MODEL` (`opus` default). ICs use their own frontmatter model. |
| Change role behavior | Edit `.claude/agents/ci-generalist.md` / `ci-specialist.md`. |
| Change the lead's instructions | Edit `.github/agent-resolver-prompt.md`. |
| Change the trigger label | Edit the `if:` and label edits in the workflow. |
| Stop auto-close on merge | Change `Closes #N` → `Refs #N` in the workflow's PR body. |
| Cap cost/runtime | `timeout-minutes` and `--max-turns` in the workflow. |

## Labels (create if missing)

```bash
gh label create agent-ready   -c "#0e8a16" -d "Queue this issue for the Agent Issue Resolver"
gh label create agent-working -c "#fbca04" -d "The resolver is actively working this issue"
gh label create needs-review  -c "#5319e7" -d "Agent opened a PR; awaiting human review"
gh label create agent-failed  -c "#b60205" -d "Resolver could not open a PR (blocked or errored)"
```
