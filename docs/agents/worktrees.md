# Worktrees and integration branches

## Worktrees on Windows

Create and remove them with `sh scripts/agent-worktree.sh add <name> <branch> [<base>]` and `sh scripts/agent-worktree.sh remove <name>`. The script puts the worktree under `%TEMP%\claude\worktrees\<name>` and points a short junction `C:\wt<name>` at it.

- Run commands, `npm test` above all, from `C:\wt<name>`. From the long path the VS Code integration host fails with `ERR_MODULE_NOT_FOUND @vscode/policy-watcher`.
- If your editor or agent cannot follow the junction, read and edit files through the long path. All agents share the same worktree location regardless of the `claude` directory name.
- Run `npm ci` in `vscode-extension` of a new worktree.
- `remove` deletes the junction, the files and the git record, and keeps the branch. `git worktree remove` alone fails there with "Filename too long".

## A spec with several tickets: one integration branch

The repo merges PRs by rebase and checks the DCO on every commit, so the history of a PR stays linear:

- One branch `feat/<spec>` and one PR, which closes the spec and each ticket (`Closes #n` per issue).
- Each ticket gets its own branch from the tip of `feat/<spec>`. When a ticket is done, it is rebased on that tip, never merged.
- `feat/<spec>` only ever moves by fast-forward: `git fetch . feat/<ticket>:feat/<spec>` (git refuses anything else without a `+`), then `git push origin feat/<spec>`.
