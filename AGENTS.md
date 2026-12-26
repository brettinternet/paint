@AGENTS.local.md

# Agents

See [SPEC.md](./SPEC.md) for architecture, data model, rendering, tools, and milestones.

## Tooling & Fast Feedback

- Install pinned tools, dependencies, and Git hooks with `task init`.
- Use project `task` targets instead of reconstructing commands. Invoke managed tools via `mise exec <tool> -- <cmd>` (or `mise exec -- <cmd>`).
- Use the smallest verification loop that covers your change:

| Change                                        | Run                  |
| --------------------------------------------- | -------------------- |
| Before every commit (staged files only)       | `task check:staged`  |
| TypeScript, JS, JSON, or CSS                  | `task check:code`    |
| Shell scripts                                 | `task check:scripts` |
| YAML or Markdown docs                         | `task check:format`  |
| Input, layout, or sync (local only, not CI)   | `task device:check`  |
| Cross-cutting changes, release, or final gate | `task ci`            |

- Format with `task fix`. Never run Prettier from a subdirectory (it resolves `.prettierignore` relative to cwd).
- Use Conventional Commits (`type(scope): summary`); enforced by the `commit-msg` hook.

## Backlog

- `backlog/` is this repository's native `bl` task queue (configured in `backlog.yaml`). Read and change tasks only through `mise exec backlog -- bl` (CLI or MCP); never edit task Markdown directly.
- Run `mise exec backlog -- bl instructions workflow` once per session before changing items.
- Pick and claim work in one step with one stable session: `mise exec backlog -- bl next --claim --start --session SESSION --json`.
- Record each criterion's verification with `mise exec backlog -- bl ac ID check N`, then complete with `mise exec backlog -- bl done ID --session SESSION`.

## Git & Worktrees

- Implement features in a Worktrunk worktree under `.worktrees/`, then merge to `main` when done; do not implement features or create branches directly in the primary checkout.
- Create one with `mise exec worktrunk -- wt switch --create <branch> --base main --no-cd --format=json`, then work from the returned path. Review/approve `.config/wt.toml` before unattended use.
- Plain Git worktrees require running `mise exec -- task setup:worktree`.
- Use `gh` for GitHub operations.
- Standing instruction from the owner: deliver by local merge to `main`. After the merge, run `task ci` on `main` and, if it passes, `git push origin main`. Never force-push, never push another branch, and do not open a pull request without explicit instruction.

## Naming

- Do not use "retro" in UI copy, identifiers, or docs; prefer "classic" where possible.

## Scope

- Do not edit files outside the current task scope.
