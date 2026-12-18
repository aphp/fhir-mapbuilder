# fhir-mapbuilder

FHIR MapBuilder combines a VS Code extension for FHIR Mapping Language with a local Java validation service.

Use the guides below directly if your assistant lacks the named skills. Each assistant uses its own permissions. Keep credentials private, preserve unrelated edits, and avoid force pushes, direct pushes to main and PR merges.

## Working in parallel

Check `git status --short` before editing. Assign each independent ticket a branch and worktree. Agree on ownership of shared files before editing them. When handing off, include the branch, affected files, checks run and any remaining dependencies.

## Checks

Follow [CONTRIBUTING.md](CONTRIBUTING.md) for prerequisites, formatting and commit sign-off.

- In `vscode-extension/`, install with `npm ci`, then run `npm run lint` and `npm test` (on Linux, `xvfb-run -a npm test`).
- In `fhir-mapbuilder-validation/`, run `mvn -B verify`.
- Run both suites when changing the contract between the extension and service.

## Shared skills

Use the [Matt Pocock skills](.agents/skills/) from this checkout. If your tool does not discover skills automatically, open `.agents/skills/<name>/SKILL.md` on request and resolve supporting files relative to that directory. Claude Code uses generated shortcuts in `.claude/skills/`. No global installation is required.

[skills.json](skills.json) selects the upstream plugin and branch. [skills-lock.json](skills-lock.json) pins the revision and hashes of managed files. See the [upstream license](.agents/LICENSE-mattpocock).

Run `python scripts/sync-skills.py` with Python 3.10+ and Git to restore missing files. Add `--update` to refresh from upstream. Local edits to managed files block replacement. The Sync skills workflow checks weekly or on manual dispatch. Review changes to instructions, scripts and licenses before merging. The repository must allow GitHub Actions to create pull requests.

## Project guides

### Issue tracker

Issues and specs are tracked in GitHub Issues on `aphp/fhir-mapbuilder` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Worktrees and integration branches

Before creating a worktree, or a branch shared by the tickets of one spec, read `docs/agents/worktrees.md`.
