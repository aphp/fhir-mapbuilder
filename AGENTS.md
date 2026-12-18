# fhir-mapbuilder

FHIR MapBuilder combines a VS Code extension for FHIR Mapping Language with a local Java validation service.

Keep credentials private and preserve unrelated edits. Push your work to a branch and open a pull request; a maintainer merges it. Never force-push, push to `main` or merge a pull request.

Edit this file, not `CLAUDE.md` or `GEMINI.md`: they only import it.

## Working in parallel

Check `git status --short` before editing. Assign each independent ticket a branch and worktree. Agree on ownership of shared files before editing them. When handing off, include the branch, affected files, checks run and any remaining dependencies.

## Checks

Run the checks in [CONTRIBUTING.md](CONTRIBUTING.md) for each module you change, and both suites when you change the contract between the extension and the service.

## Skills

The [Matt Pocock skills](.agents/skills/) are vendored in this checkout. If your tool does not discover them, open `.agents/skills/<name>/SKILL.md` when a skill is requested and resolve its supporting files from that folder. The skills are written for Claude Code; read them this way:

- "the Skill tool", or `/<name>`: open `.agents/skills/<name>/SKILL.md` and follow it.
- A sub-agent: if your tool has none, do its brief yourself, one sub-agent after another, and keep each report separate.
- `/clear` or a fresh session: drop what you no longer need, or start a new session.

Don't edit `.agents/`, `.claude/skills/` or `skills-lock.json` by hand: `scripts/sync-skills.py` manages them, and CI fails on any drift. See [docs/agents/skills.md](docs/agents/skills.md) to restore, update or exclude skills.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues on `aphp/fhir-mapbuilder` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Worktrees and integration branches

Before creating a worktree, or a branch shared by the tickets of one spec, read `docs/agents/worktrees.md`.
